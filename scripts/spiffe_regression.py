#!/usr/bin/env python3
"""Runtime regression for KC-SPIFFE (Keycloak SPIFFE client authentication).

Starts a disposable official SPIRE server container (ghcr.io/spiffe/spire-server:1.11.2),
extracts its SPIFFE trust bundle (`spire-server bundle show -format spiffe`), serves a live
HTTPS bundle endpoint as well, mints real JWT-SVIDs with `spire-server jwt mint`, and tests
positive and negative SPIFFE JWT-SVID client authentication against identity-api.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import http.server
import json
import os
import pathlib
import secrets
import socket
import ssl
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

import jwt as pyjwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec

ROOT = pathlib.Path(__file__).resolve().parent.parent
API = os.environ.get("API_URL", "http://127.0.0.1:8080").rstrip("/")
FED_DIR = ROOT / "target" / "fed-test"
SPIRE_IMAGE = "ghcr.io/spiffe/spire-server:1.11.2"
TRUST_DOMAIN = "acme.spiffe.local"
SOCKET_PATH = "/tmp/spire-server/private/api.sock"
RESULTS = []


def admin_token():
    if os.environ.get("ADMIN_API_TOKEN"):
        return os.environ["ADMIN_API_TOKEN"]
    for line in (ROOT / ".env").read_text().splitlines():
        if line.startswith("ADMIN_API_TOKEN="):
            return line.split("=", 1)[1].strip().strip('"')
    raise SystemExit("ADMIN_API_TOKEN is not configured")


ADMIN = {"Authorization": f"Bearer {admin_token()}"}


def b64u(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def req(method, path, body=None, headers=None, form=False):
    hdrs = dict(headers or {})
    data = None
    if body is not None:
        if form:
            data = urllib.parse.urlencode(body).encode()
            hdrs["Content-Type"] = "application/x-www-form-urlencoded"
        else:
            data = json.dumps(body).encode()
            hdrs["Content-Type"] = "application/json"
    r = urllib.request.Request(f"{API}{path}", data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(r, timeout=15) as resp:
            raw = resp.read().decode()
            return resp.status, (json.loads(raw) if raw.startswith(("{", "[")) else raw)
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        return e.code, (json.loads(raw) if raw.startswith(("{", "[")) else raw)


def check(name, actual, expected):
    ok = actual == expected
    RESULTS.append({"check": name, "expected": expected, "received": actual, "pass": ok})
    print(("PASS" if ok else "FAIL"), name, actual)
    if not ok:
        raise SystemExit(f"{name}: expected {expected!r}, received {actual!r}")


def start_spire_server(tmp_dir: pathlib.Path) -> str:
    conf = tmp_dir / "server.conf"
    conf.write_text(
        f"""
server {{
    bind_address = "127.0.0.1"
    bind_port = "8081"
    socket_path = "{SOCKET_PATH}"
    trust_domain = "{TRUST_DOMAIN}"
    data_dir = "/tmp/spire-data"
    log_level = "WARN"
    ca_key_type = "ec-p256"
    jwt_key_type = "ec-p256"
}}
plugins {{
    DataStore "sql" {{
        plugin_data {{
            database_type = "sqlite3"
            connection_string = "/tmp/spire-data/datastore.sqlite3"
        }}
    }}
    KeyManager "memory" {{
        plugin_data {{}}
    }}
    NodeAttestor "join_token" {{
        plugin_data {{}}
    }}
}}
"""
    )
    name = f"identity-spire-{uuid.uuid4().hex[:10]}"
    subprocess.run(
        [
            "docker",
            "run",
            "-d",
            "--name",
            name,
            "-v",
            f"{conf}:/tmp/server.conf:ro",
            SPIRE_IMAGE,
            "-config",
            "/tmp/server.conf",
        ],
        check=True,
        capture_output=True,
        text=True,
    )
    deadline = time.time() + 30
    while time.time() < deadline:
        r = subprocess.run(
            [
                "docker",
                "exec",
                name,
                "/opt/spire/bin/spire-server",
                "healthcheck",
                "-socketPath",
                SOCKET_PATH,
            ],
            capture_output=True,
            text=True,
        )
        if r.returncode == 0:
            return name
        time.sleep(0.4)
    logs = subprocess.run(["docker", "logs", name], capture_output=True, text=True).stdout
    subprocess.run(["docker", "rm", "-f", name], capture_output=True)
    raise RuntimeError(f"disposable SPIRE server failed healthcheck:\n{logs}")


def spire_bundle(container: str) -> dict:
    out = subprocess.run(
        [
            "docker",
            "exec",
            container,
            "/opt/spire/bin/spire-server",
            "bundle",
            "show",
            "-format",
            "spiffe",
            "-socketPath",
            SOCKET_PATH,
        ],
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    return json.loads(out)


def spire_mint_jwt(container: str, spiffe_id: str, audiences: list[str], ttl: str = "60s") -> str:
    cmd = [
        "docker",
        "exec",
        container,
        "/opt/spire/bin/spire-server",
        "jwt",
        "mint",
        "-spiffeID",
        spiffe_id,
        "-ttl",
        ttl,
        "-output",
        "json",
        "-socketPath",
        SOCKET_PATH,
    ]
    for aud in audiences:
        cmd.extend(["-audience", aud])
    raw = subprocess.run(cmd, check=True, capture_output=True, text=True).stdout
    doc = json.loads(raw)

    def find_jws(node):
        if isinstance(node, str) and node.count(".") == 2 and node.startswith("ey"):
            return node
        if isinstance(node, dict):
            for v in node.values():
                found = find_jws(v)
                if found:
                    return found
        if isinstance(node, list):
            for item in node:
                found = find_jws(item)
                if found:
                    return found
        return None

    jws = find_jws(doc)
    if jws:
        return jws
    raise RuntimeError(f"unexpected spire-server jwt mint output shape: {list(doc.keys())}")


tmp_dir = pathlib.Path(tempfile.mkdtemp(prefix="spire-test-"))
container = start_spire_server(tmp_dir)
bundle_server = None

try:
    bundle = spire_bundle(container)
    has_jwt_key = any(k.get("use") == "jwt-svid" for k in bundle.get("keys", []))
    has_x509_key = any(k.get("use") == "x509-svid" for k in bundle.get("keys", []))
    check("SPIRE bundle contains jwt-svid and x509-svid keys", has_jwt_key and has_x509_key, True)

    served_bundle = {"body": bundle, "status": 200}

    class BundleHandler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            payload = json.dumps(served_bundle["body"]).encode()
            self.send_response(served_bundle["status"])
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, *_args):
            pass

    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        bundle_port = s.getsockname()[1]
    bundle_server = http.server.ThreadingHTTPServer(("127.0.0.1", bundle_port), BundleHandler)
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(FED_DIR / "tls.pem", FED_DIR / "tls.key")
    bundle_server.socket = tls.wrap_socket(bundle_server.socket, server_side=True)
    threading.Thread(target=bundle_server.serve_forever, daemon=True).start()
    bundle_endpoint = f"https://localhost:{bundle_port}/bundle"

    slug = f"spiffe-{uuid.uuid4().hex[:10]}"
    st, tenant = req("POST", "/v1/tenants", {"slug": slug}, ADMIN)
    check("create tenant", st, 201)
    st, realm = req("POST", "/v1/realms", {"tenant_id": tenant["id"], "name": "spiffe-realm"}, ADMIN)
    check("create realm", st, 201)
    realm_id = realm["id"]
    base = f"/realms/{realm_id}/protocol/openid-connect"

    st, disc = req("GET", f"/realms/{realm_id}/.well-known/openid-configuration")
    check("discovery lists spiffe_jwt", st == 200 and "spiffe_jwt" in disc["token_endpoint_auth_methods_supported"], True)
    local_issuer = disc["issuer"]
    token_endpoint = disc["token_endpoint"]

    # Trust domain registration negatives
    check("trust domain requires operator token", req("POST", f"/v1/realms/{realm_id}/spiffe-trust-domains", {"trust_domain": TRUST_DOMAIN, "bundle": bundle})[0], 401)
    check("reject uppercase trust domain", req("POST", f"/v1/realms/{realm_id}/spiffe-trust-domains", {"trust_domain": "Bad.Domain", "bundle": bundle}, ADMIN)[0], 400)
    check("reject both inline bundle and endpoint", req("POST", f"/v1/realms/{realm_id}/spiffe-trust-domains", {"trust_domain": TRUST_DOMAIN, "bundle": bundle, "bundle_endpoint": bundle_endpoint}, ADMIN)[0], 400)
    check("reject bundle_endpoint over HTTP", req("POST", f"/v1/realms/{realm_id}/spiffe-trust-domains", {"trust_domain": TRUST_DOMAIN, "bundle_endpoint": f"http://localhost:{bundle_port}/bundle"}, ADMIN)[0], 400)
    check("reject bundle_endpoint on private IP literal", req("POST", f"/v1/realms/{realm_id}/spiffe-trust-domains", {"trust_domain": TRUST_DOMAIN, "bundle_endpoint": f"https://127.0.0.1:{bundle_port}/bundle"}, ADMIN)[0], 400)
    check("reject bundle with private key material", req("POST", f"/v1/realms/{realm_id}/spiffe-trust-domains", {"trust_domain": TRUST_DOMAIN, "bundle": {"keys": [{**bundle["keys"][-1], "d": "secret"}]}}, ADMIN)[0], 400)

    # Register trust domain via HTTPS bundle_endpoint + second inline trust domain
    st, td = req("POST", f"/v1/realms/{realm_id}/spiffe-trust-domains", {
        "trust_domain": TRUST_DOMAIN,
        "bundle_endpoint": bundle_endpoint,
    }, ADMIN)
    check("register SPIFFE trust domain from HTTPS bundle endpoint", st == 201 and td["jwt_signing_keys"] >= 1, True)
    check("duplicate trust domain rejected with 409", req("POST", f"/v1/realms/{realm_id}/spiffe-trust-domains", {"trust_domain": TRUST_DOMAIN, "bundle": bundle}, ADMIN)[0], 409)

    st, td_list = req("GET", f"/v1/realms/{realm_id}/spiffe-trust-domains", headers=ADMIN)
    check("list trust domains returns registered domain", st == 200 and len(td_list) == 1 and td_list[0]["trust_domain"] == TRUST_DOMAIN, True)

    def reg(cid, **extra):
        return req("POST", "/v1/clients", {
            "realm_id": realm_id,
            "client_id": cid,
            "redirect_uris": ["https://spiffe-app.example/cb"],
            "confidential": True,
            "client_credentials_enabled": True,
            **extra,
        }, ADMIN)

    # Client registration negatives
    wl_alpha = f"spiffe://{TRUST_DOMAIN}/ns/payments/sa/billing"
    wl_beta = f"spiffe://{TRUST_DOMAIN}/ns/payments/sa/ledger"
    check("reject spiffe_id on public client", reg("bad-pub", confidential=False, client_credentials_enabled=False, spiffe_id=wl_alpha)[0], 400)
    check("reject non-spiffe URI", reg("bad-uri", spiffe_id="https://acme.spiffe.local/ns/payments/sa/billing")[0], 400)
    check("reject path traversal in spiffe_id", reg("bad-path", spiffe_id=f"spiffe://{TRUST_DOMAIN}/ns/../sa/billing")[0], 400)
    check("reject trailing slash in spiffe_id", reg("bad-slash", spiffe_id=f"spiffe://{TRUST_DOMAIN}/ns/payments/")[0], 400)
    check("reject unregistered trust domain", reg("bad-td", spiffe_id="spiffe://unknown.spiffe.local/ns/payments/sa/billing")[0], 400)

    # Positive client registrations
    st, alpha = reg("spiffe-billing", spiffe_id=wl_alpha)
    check("register spiffe_jwt client", st == 201 and alpha.get("client_secret") is None and alpha.get("spiffe_id") == wl_alpha, True)
    check("duplicate spiffe_id in realm rejected with 409", reg("spiffe-billing-dup", spiffe_id=wl_alpha)[0], 409)
    st, beta = reg("spiffe-ledger", token_endpoint_auth_method="spiffe_jwt", spiffe_id=wl_beta)
    check("register second spiffe_jwt client", st, 201)
    check("cannot delete referenced trust domain (409)", req("DELETE", f"/v1/realms/{realm_id}/spiffe-trust-domains/{TRUST_DOMAIN}", headers=ADMIN)[0], 409)

    def sform(cid, svid, atype="urn:ietf:params:oauth:client-assertion-type:jwt-spiffe", **extra):
        return {
            "client_id": cid,
            "client_assertion_type": atype,
            "client_assertion": svid,
            **extra,
        }

    # Positive authentication with real SPIRE-minted JWT-SVIDs!
    svid_issuer_aud = spire_mint_jwt(container, wl_alpha, [local_issuer], "60s")
    st, tok1 = req("POST", f"{base}/token", sform("spiffe-billing", svid_issuer_aud, grant_type="client_credentials"), form=True)
    check("real SPIRE JWT-SVID authenticates via jwt-spiffe assertion type (issuer aud)", st, 200)

    svid_token_aud = spire_mint_jwt(container, wl_alpha, [token_endpoint], "60s")
    st, tok2 = req(
        "POST",
        f"{base}/token",
        sform("spiffe-billing", svid_token_aud, atype="urn:ietf:params:oauth:client-assertion-type:jwt-bearer", grant_type="client_credentials"),
        form=True,
    )
    check("real SPIRE JWT-SVID authenticates via jwt-bearer assertion type (token URL aud)", st, 200)

    # Introspection & PAR with real SPIRE JWT-SVID
    st, intro = req(
        "POST",
        f"{base}/token/introspect",
        sform("spiffe-billing", spire_mint_jwt(container, wl_alpha, [local_issuer], "60s"), token=tok1["access_token"]),
        form=True,
    )
    check("SPIRE JWT-SVID authenticates at introspection", st == 200 and intro.get("active") is True, True)

    # Non-SPIFFE client cannot use jwt-spiffe assertion type
    st, sec_client = reg("plain-secret-client")
    check("register secret client", st, 201)
    check("secret client rejected with jwt-spiffe assertion type", req("POST", f"{base}/token", sform("plain-secret-client", svid_issuer_aud, grant_type="client_credentials"), form=True)[0], 401)

    # Security negatives with real SPIRE-minted and forged JWT-SVIDs
    svid_wrong_aud = spire_mint_jwt(container, wl_alpha, ["https://other-service.example"], "60s")
    check("SPIRE JWT-SVID with wrong audience rejected", req("POST", f"{base}/token", sform("spiffe-billing", svid_wrong_aud, grant_type="client_credentials"), form=True)[0], 401)

    svid_sibling = spire_mint_jwt(container, wl_beta, [local_issuer], "60s")
    check("SPIRE JWT-SVID for sibling workload rejected on spiffe-billing", req("POST", f"{base}/token", sform("spiffe-billing", svid_sibling, grant_type="client_credentials"), form=True)[0], 401)
    check("same sibling JWT-SVID succeeds on spiffe-ledger", req("POST", f"{base}/token", sform("spiffe-ledger", svid_sibling, grant_type="client_credentials"), form=True)[0], 200)

    svid_long_ttl = spire_mint_jwt(container, wl_alpha, [local_issuer], "600s")
    check("SPIRE JWT-SVID exceeding 300s max lifetime rejected", req("POST", f"{base}/token", sform("spiffe-billing", svid_long_ttl, grant_type="client_credentials"), form=True)[0], 401)

    # Forged signature & expired SVID & jti replay when jti is present
    rogue_key = ec.generate_private_key(ec.SECP256R1())
    jwt_kid = next(k["kid"] for k in bundle["keys"] if k.get("use") == "jwt-svid")
    rogue_pem = rogue_key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
    forged_svid = pyjwt.encode(
        {"sub": wl_alpha, "aud": [local_issuer], "exp": int(time.time()) + 60},
        rogue_pem,
        algorithm="ES256",
        headers={"kid": jwt_kid, "typ": "JWT"},
    )
    check("forged JWT-SVID with matching kid rejected", req("POST", f"{base}/token", sform("spiffe-billing", forged_svid, grant_type="client_credentials"), form=True)[0], 401)

    # Rotate trust domain inline bundle to a fresh key, test jti replay and expired check, then restore SPIRE bundle
    rot_priv = ec.generate_private_key(ec.SECP256R1())
    rot_nums = rot_priv.public_key().public_numbers()
    rot_jwk = {
        "kty": "EC",
        "crv": "P-256",
        "x": b64u(rot_nums.x.to_bytes(32, "big")),
        "y": b64u(rot_nums.y.to_bytes(32, "big")),
        "use": "jwt-svid",
        "kid": "rot-1",
    }
    check("rotate trust domain to new bundle", req("PATCH", f"/v1/realms/{realm_id}/spiffe-trust-domains/{TRUST_DOMAIN}", {"bundle": {"keys": [rot_jwk]}}, ADMIN)[0], 200)
    check("old SPIRE key rejected after bundle rotation", req("POST", f"{base}/token", sform("spiffe-billing", spire_mint_jwt(container, wl_alpha, [local_issuer], "60s"), grant_type="client_credentials"), form=True)[0], 401)

    rot_pem = rot_priv.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
    expired_svid = pyjwt.encode({"sub": wl_alpha, "aud": [local_issuer], "exp": int(time.time()) - 120}, rot_pem, algorithm="ES256", headers={"kid": "rot-1"})
    check("expired JWT-SVID rejected", req("POST", f"{base}/token", sform("spiffe-billing", expired_svid, grant_type="client_credentials"), form=True)[0], 401)

    jti_svid = pyjwt.encode({"sub": wl_alpha, "aud": [local_issuer], "exp": int(time.time()) + 60, "jti": "once-jti-1"}, rot_pem, algorithm="ES256", headers={"kid": "rot-1"})
    check("JWT-SVID with jti succeeds first time", req("POST", f"{base}/token", sform("spiffe-billing", jti_svid, grant_type="client_credentials"), form=True)[0], 200)
    check("JWT-SVID with replayed jti rejected", req("POST", f"{base}/token", sform("spiffe-billing", jti_svid, grant_type="client_credentials"), form=True)[0], 401)

    # Restore SPIRE bundle and test trust-domain disable/re-enable + client policy
    check("restore SPIRE bundle and disable trust domain", req("PATCH", f"/v1/realms/{realm_id}/spiffe-trust-domains/{TRUST_DOMAIN}", {"bundle": bundle, "enabled": False}, ADMIN)[0], 200)
    check("disabled trust domain rejects real SPIRE JWT-SVID", req("POST", f"{base}/token", sform("spiffe-billing", spire_mint_jwt(container, wl_alpha, [local_issuer], "60s"), grant_type="client_credentials"), form=True)[0], 401)
    check("re-enable trust domain", req("PATCH", f"/v1/realms/{realm_id}/spiffe-trust-domains/{TRUST_DOMAIN}", {"enabled": True}, ADMIN)[0], 200)
    check("re-enabled trust domain accepts real SPIRE JWT-SVID", req("POST", f"{base}/token", sform("spiffe-billing", spire_mint_jwt(container, wl_alpha, [local_issuer], "60s"), grant_type="client_credentials"), form=True)[0], 200)

    # Client policy enforcement
    st, pol = req("PUT", f"/v1/realms/{realm_id}/client-policies", {
        "require_confidential": False,
        "client_auth_methods": ["none", "client_secret"],
        "require_par": False,
        "require_dpop": False,
    }, ADMIN)
    check("client policy excluding spiffe_jwt flags SPIFFE clients", st == 200 and pol["noncompliant_clients"] == ["spiffe-billing", "spiffe-ledger"], True)
    check("client policy excluding spiffe_jwt blocks SPIFFE auth", req("POST", f"{base}/token", sform("spiffe-billing", spire_mint_jwt(container, wl_alpha, [local_issuer], "60s"), grant_type="client_credentials"), form=True)[0], 401)

    out = ROOT / "evidence" / "KC-SPIFFE"
    out.mkdir(parents=True, exist_ok=True)
    (out / "summary.json").write_text(json.dumps({
        "task": "KC-SPIFFE",
        "keycloak_feature": "SPIFFE",
        "spire_image": SPIRE_IMAGE,
        "trust_domain": TRUST_DOMAIN,
        "command": "python3 scripts/runtime_regression.py --spiffe",
        "checks_total": len(RESULTS),
        "passed": all(r["pass"] for r in RESULTS),
        "checks": RESULTS,
    }, indent=2) + "\n")
    print(f"PASS: KC-SPIFFE {len(RESULTS)}/{len(RESULTS)} checks against disposable SPIRE server")
finally:
    if bundle_server is not None:
        bundle_server.shutdown()
    subprocess.run(["docker", "rm", "-f", container], capture_output=True)
