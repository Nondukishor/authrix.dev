#!/usr/bin/env python3
"""Runtime regression for KC-CLIENT-AUTH-FEDERATED (Keycloak CLIENT_AUTH_FEDERATED).

Verifies confidential OAuth client authentication using JWT assertions issued by a trusted
external OIDC identity provider in the same realm, including issuer/subject mapping, JWKS
verification, audience/lifetime/replay enforcement, provider lifecycle, and client policies.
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
from cryptography.hazmat.primitives.asymmetric import ec, rsa

ROOT = pathlib.Path(__file__).resolve().parent.parent
API = os.environ.get("API_URL", "http://127.0.0.1:8080").rstrip("/")
FED_DIR = ROOT / "target" / "fed-test"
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


def make_ec_jwk(kid: str, use: str = "sig"):
    priv = ec.generate_private_key(ec.SECP256R1())
    nums = priv.public_key().public_numbers()
    jwk = {
        "kty": "EC",
        "crv": "P-256",
        "x": b64u(nums.x.to_bytes(32, "big")),
        "y": b64u(nums.y.to_bytes(32, "big")),
        "kid": kid,
        "use": use,
        "alg": "ES256",
    }
    return priv, jwk


def make_rsa_jwk(kid: str):
    priv = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    nums = priv.public_key().public_numbers()
    n_bytes = nums.n.to_bytes((nums.n.bit_length() + 7) // 8, "big")
    e_bytes = nums.e.to_bytes((nums.e.bit_length() + 7) // 8, "big")
    jwk = {
        "kty": "RSA",
        "n": b64u(n_bytes),
        "e": b64u(e_bytes),
        "kid": kid,
        "use": "sig",
        "alg": "RS256",
    }
    return priv, jwk


def sign_jwt(priv, claims: dict, kid: str | None, alg: str) -> str:
    headers = {"typ": "JWT"}
    if kid is not None:
        headers["kid"] = kid
    pem = priv.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )
    return pyjwt.encode(claims, pem, algorithm=alg, headers=headers)


def start_mock_idp(prefix: str, state: dict):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    issuer = f"https://localhost:{port}/{prefix}"

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path == f"/{prefix}/.well-known/openid-configuration":
                doc = {
                    "issuer": state.get("issuer_override", issuer),
                    "authorization_endpoint": f"{issuer}/authorize",
                    "token_endpoint": f"{issuer}/token",
                    "jwks_uri": f"{issuer}/jwks",
                }
                body = json.dumps(doc).encode()
                self.send_response(200)
            elif self.path == f"/{prefix}/jwks":
                body = json.dumps(state["jwks"]).encode()
                self.send_response(state.get("jwks_status", 200))
            else:
                body = b"{}"
                self.send_response(404)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_args):
            pass

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler)
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(FED_DIR / "tls.pem", FED_DIR / "tls.key")
    srv.socket = tls.wrap_socket(srv.socket, server_side=True)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, issuer


ec_priv1, ec_jwk1 = make_ec_jwk("idp1-ec")
_, enc_jwk = make_ec_jwk("idp1-enc", use="enc")
rsa_priv1, rsa_jwk1 = make_rsa_jwk("idp1-rsa")
ec_priv2, ec_jwk2 = make_ec_jwk("idp2-ec")

idp1_state = {"jwks": {"keys": [enc_jwk, ec_jwk1, rsa_jwk1]}}
idp2_state = {"jwks": {"keys": [ec_jwk2]}}
srv1, idp1_issuer = start_mock_idp("idp1", idp1_state)
srv2, idp2_issuer = start_mock_idp("idp2", idp2_state)

try:
    slug = f"fed-cauth-{uuid.uuid4().hex[:10]}"
    st, tenant = req("POST", "/v1/tenants", {"slug": slug}, ADMIN)
    check("create tenant", st, 201)
    st, realm = req("POST", "/v1/realms", {"tenant_id": tenant["id"], "name": "main"}, ADMIN)
    check("create realm", st, 201)
    st, other_realm = req("POST", "/v1/realms", {"tenant_id": tenant["id"], "name": "other"}, ADMIN)
    check("create second realm", st, 201)
    realm_id = realm["id"]
    other_realm_id = other_realm["id"]
    base = f"/realms/{realm_id}/protocol/openid-connect"

    st, disc = req("GET", f"/realms/{realm_id}/.well-known/openid-configuration")
    check("discovery 200", st, 200)
    check("discovery lists federated_jwt on token endpoint", "federated_jwt" in disc["token_endpoint_auth_methods_supported"], True)
    check("discovery lists federated_jwt on introspection endpoint", "federated_jwt" in disc["introspection_endpoint_auth_methods_supported"], True)
    check("discovery lists federated_jwt on revocation endpoint", "federated_jwt" in disc["revocation_endpoint_auth_methods_supported"], True)
    local_issuer = disc["issuer"]
    token_endpoint = disc["token_endpoint"]

    # Register providers: enabled OIDC, disabled OIDC, SAML, and foreign-realm OIDC.
    check("create corp-idp", req("POST", "/v1/identity-providers", {
        "realm_id": realm_id, "alias": "corp-idp", "protocol": "oidc",
        "display_name": "Corp OIDC", "configuration": {"issuer": idp1_issuer, "client_id": "broker-rp"},
    }, ADMIN)[0], 201)
    check("enable corp-idp", req("PATCH", f"/v1/realms/{realm_id}/identity-providers/corp-idp", {"enabled": True}, ADMIN)[0], 204)

    check("create disabled-idp", req("POST", "/v1/identity-providers", {
        "realm_id": realm_id, "alias": "disabled-idp", "protocol": "oidc",
        "display_name": "Disabled OIDC", "configuration": {"issuer": idp2_issuer, "client_id": "broker-rp2"},
    }, ADMIN)[0], 201)

    check("create saml-idp", req("POST", "/v1/identity-providers", {
        "realm_id": realm_id, "alias": "saml-idp", "protocol": "saml",
        "display_name": "SAML IdP",
        "configuration": {"idp_entity_id": "https://saml.example/idp", "sso_redirect_url": "https://saml.example/sso"},
    }, ADMIN)[0], 201)
    check("enable saml-idp", req("PATCH", f"/v1/realms/{realm_id}/identity-providers/saml-idp", {"enabled": True}, ADMIN)[0], 204)

    check("create foreign-idp in other realm", req("POST", "/v1/identity-providers", {
        "realm_id": other_realm_id, "alias": "foreign-idp", "protocol": "oidc",
        "display_name": "Foreign OIDC", "configuration": {"issuer": idp2_issuer, "client_id": "broker-rp3"},
    }, ADMIN)[0], 201)
    check("enable foreign-idp", req("PATCH", f"/v1/realms/{other_realm_id}/identity-providers/foreign-idp", {"enabled": True}, ADMIN)[0], 204)

    def reg(cid, **extra):
        body = {
            "realm_id": realm_id,
            "client_id": cid,
            "redirect_uris": ["https://workload.example/cb"],
            "confidential": True,
            "client_credentials_enabled": True,
            **extra,
        }
        return req("POST", "/v1/clients", body, ADMIN)

    # Registration negatives
    check("reject federated on public client", reg("bad-pub", confidential=False, client_credentials_enabled=False, federated_idp_alias="corp-idp", federated_subject="wl:1")[0], 400)
    check("reject alias without subject", reg("bad-nosub", federated_idp_alias="corp-idp")[0], 400)
    check("reject subject without alias", reg("bad-noalias", federated_subject="wl:1")[0], 400)
    check("reject blank subject", reg("bad-blank", federated_idp_alias="corp-idp", federated_subject="   ")[0], 400)
    check("reject oversized subject", reg("bad-long", federated_idp_alias="corp-idp", federated_subject="x" * 513)[0], 400)
    check("reject federated + inline jwks", reg("bad-jwks", federated_idp_alias="corp-idp", federated_subject="wl:1", jwks={"keys": [ec_jwk1]})[0], 400)
    check("reject method mismatch", reg("bad-method", token_endpoint_auth_method="private_key_jwt", federated_idp_alias="corp-idp", federated_subject="wl:1")[0], 400)
    check("reject unknown idp", reg("bad-missing", federated_idp_alias="unknown-idp", federated_subject="wl:1")[0], 400)
    check("reject foreign-realm idp", reg("bad-foreign", federated_idp_alias="foreign-idp", federated_subject="wl:1")[0], 400)
    check("reject disabled idp", reg("bad-disabled", federated_idp_alias="disabled-idp", federated_subject="wl:1")[0], 400)
    check("reject non-OIDC SAML idp", reg("bad-saml", federated_idp_alias="saml-idp", federated_subject="wl:1")[0], 400)

    idp1_state["jwks"] = {"keys": []}
    check("reject empty provider jwks at registration", reg("bad-empty-jwks", federated_idp_alias="corp-idp", federated_subject="wl:1")[0], 400)
    idp1_state["jwks"] = {"keys": [enc_jwk, ec_jwk1, rsa_jwk1]}

    # Positive registrations + uniqueness
    st, alpha = reg("svc-alpha", federated_idp_alias="corp-idp", federated_subject="workload:alpha")
    check("register federated_jwt client (implicit method)", st, 201)
    check("no client_secret issued for federated_jwt client", alpha.get("client_secret"), None)
    check("duplicate (realm, idp, subject) rejected with 409", reg("svc-alpha-dup", federated_idp_alias="corp-idp", federated_subject="workload:alpha")[0], 409)

    st, beta = reg("svc-beta", token_endpoint_auth_method="federated_jwt", federated_idp_alias="corp-idp", federated_subject="workload:beta")
    check("register second federated_jwt client with distinct subject", st, 201)

    def fed_claims(iss=idp1_issuer, sub="workload:alpha", aud=local_issuer, **over):
        now = int(time.time())
        c = {
            "iss": iss,
            "sub": sub,
            "aud": aud,
            "iat": now,
            "exp": now + 60,
            "jti": secrets.token_hex(16),
        }
        c.update(over)
        return c

    def aform(cid, assertion, **extra):
        return {
            "client_id": cid,
            "client_assertion_type": "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
            "client_assertion": assertion,
            **extra,
        }

    # Positive runtime checks across algorithms, audiences, and OAuth endpoints
    replay_probe = sign_jwt(ec_priv1, fed_claims(), "idp1-ec", "ES256")
    st, tok1 = req("POST", f"{base}/token", aform("svc-alpha", replay_probe, grant_type="client_credentials"), form=True)
    check("ES256 federated assertion succeeds at token endpoint (issuer aud)", st, 200)
    access_tok = tok1["access_token"]

    st, tok2 = req(
        "POST",
        f"{base}/token",
        aform("svc-alpha", sign_jwt(rsa_priv1, fed_claims(aud=token_endpoint), "idp1-rsa", "RS256"), grant_type="client_credentials"),
        form=True,
    )
    check("RS256 federated assertion succeeds at token endpoint (token URL aud)", st, 200)

    # Introspection, PAR, and revocation with federated_jwt
    st, intro = req(
        "POST",
        f"{base}/token/introspect",
        aform("svc-alpha", sign_jwt(ec_priv1, fed_claims(), "idp1-ec", "ES256"), token=access_tok),
        form=True,
    )
    check("federated_jwt authenticates at introspection", st == 200 and intro.get("active") is True, True)

    verifier = secrets.token_urlsafe(48)
    challenge = b64u(hashlib.sha256(verifier.encode()).digest())
    st, par = req(
        "POST",
        f"{base}/ext/par/request",
        aform(
            "svc-alpha",
            sign_jwt(ec_priv1, fed_claims(), "idp1-ec", "ES256"),
            response_type="code",
            redirect_uri="https://workload.example/cb",
            scope="openid",
            code_challenge=challenge,
            code_challenge_method="S256",
            state=secrets.token_urlsafe(24),
            nonce=secrets.token_urlsafe(18),
        ),
        form=True,
    )
    check("federated_jwt authenticates at PAR", st == 201 and "request_uri" in par, True)

    st, _ = req(
        "POST",
        f"{base}/revoke",
        aform("svc-alpha", sign_jwt(ec_priv1, fed_claims(), "idp1-ec", "ES256"), token=access_tok),
        form=True,
    )
    check("federated_jwt authenticates at revocation", st, 200)
    st, intro_after = req(
        "POST",
        f"{base}/token/introspect",
        aform("svc-alpha", sign_jwt(ec_priv1, fed_claims(), "idp1-ec", "ES256"), token=access_tok),
        form=True,
    )
    check("revoked token is inactive", st == 200 and intro_after.get("active") is False, True)

    # Security negatives
    check("replay of consumed jti rejected", req("POST", f"{base}/token", aform("svc-alpha", replay_probe, grant_type="client_credentials"), form=True)[0], 401)
    check("self-issued client_id issuer rejected", req("POST", f"{base}/token", aform("svc-alpha", sign_jwt(ec_priv1, fed_claims(iss="svc-alpha"), "idp1-ec", "ES256"), grant_type="client_credentials"), form=True)[0], 401)
    check("foreign issuer rejected", req("POST", f"{base}/token", aform("svc-alpha", sign_jwt(ec_priv1, fed_claims(iss=idp2_issuer), "idp1-ec", "ES256"), grant_type="client_credentials"), form=True)[0], 401)
    check("wrong subject rejected", req("POST", f"{base}/token", aform("svc-alpha", sign_jwt(ec_priv1, fed_claims(sub="workload:unknown"), "idp1-ec", "ES256"), grant_type="client_credentials"), form=True)[0], 401)
    check("sibling client's subject rejected (cross-client impersonation)", req("POST", f"{base}/token", aform("svc-alpha", sign_jwt(ec_priv1, fed_claims(sub="workload:beta"), "idp1-ec", "ES256"), grant_type="client_credentials"), form=True)[0], 401)
    check("foreign signing key rejected", req("POST", f"{base}/token", aform("svc-alpha", sign_jwt(ec_priv2, fed_claims(), "idp1-ec", "ES256"), grant_type="client_credentials"), form=True)[0], 401)
    check("encryption key kid rejected", req("POST", f"{base}/token", aform("svc-alpha", sign_jwt(ec_priv1, fed_claims(), "idp1-enc", "ES256"), grant_type="client_credentials"), form=True)[0], 401)
    check("wrong audience (broker client_id) rejected", req("POST", f"{base}/token", aform("svc-alpha", sign_jwt(ec_priv1, fed_claims(aud="broker-rp"), "idp1-ec", "ES256"), grant_type="client_credentials"), form=True)[0], 401)
    check("expired assertion rejected", req("POST", f"{base}/token", aform("svc-alpha", sign_jwt(ec_priv1, fed_claims(exp=int(time.time()) - 120), "idp1-ec", "ES256"), grant_type="client_credentials"), form=True)[0], 401)
    check("excessive lifetime (>300s) rejected", req("POST", f"{base}/token", aform("svc-alpha", sign_jwt(ec_priv1, fed_claims(exp=int(time.time()) + 900), "idp1-ec", "ES256"), grant_type="client_credentials"), form=True)[0], 401)
    check("future iat rejected", req("POST", f"{base}/token", aform("svc-alpha", sign_jwt(ec_priv1, fed_claims(iat=int(time.time()) + 120), "idp1-ec", "ES256"), grant_type="client_credentials"), form=True)[0], 401)
    check("future nbf rejected", req("POST", f"{base}/token", aform("svc-alpha", sign_jwt(ec_priv1, fed_claims(nbf=int(time.time()) + 120), "idp1-ec", "ES256"), grant_type="client_credentials"), form=True)[0], 401)
    no_iat = fed_claims()
    del no_iat["iat"]
    check("missing iat rejected", req("POST", f"{base}/token", aform("svc-alpha", sign_jwt(ec_priv1, no_iat, "idp1-ec", "ES256"), grant_type="client_credentials"), form=True)[0], 401)
    check("empty jti rejected", req("POST", f"{base}/token", aform("svc-alpha", sign_jwt(ec_priv1, fed_claims(jti=""), "idp1-ec", "ES256"), grant_type="client_credentials"), form=True)[0], 401)

    # alg=none and HS256 confusion
    none_hdr = b64u(json.dumps({"alg": "none", "typ": "JWT"}).encode())
    none_tok = f"{none_hdr}.{b64u(json.dumps(fed_claims()).encode())}."
    check("alg=none rejected", req("POST", f"{base}/token", aform("svc-alpha", none_tok, grant_type="client_credentials"), form=True)[0], 401)
    hs_hdr = b64u(json.dumps({"alg": "HS256", "typ": "JWT", "kid": "idp1-ec"}).encode())
    hs_body = b64u(json.dumps(fed_claims()).encode())
    hs_sig = hmac.new(ec_jwk1["x"].encode(), f"{hs_hdr}.{hs_body}".encode(), hashlib.sha256).digest()
    check("HS256 confusion rejected", req("POST", f"{base}/token", aform("svc-alpha", f"{hs_hdr}.{hs_body}.{b64u(hs_sig)}", grant_type="client_credentials"), form=True)[0], 401)

    # Method mixing & secret fallback negatives
    check("plain secret without assertion rejected", req("POST", f"{base}/token", {"grant_type": "client_credentials", "client_id": "svc-alpha", "client_secret": "x" * 48}, form=True)[0], 401)
    check("assertion + client_secret rejected with 400", req("POST", f"{base}/token", aform("svc-alpha", sign_jwt(ec_priv1, fed_claims(), "idp1-ec", "ES256"), grant_type="client_credentials", client_secret="x" * 48), form=True)[0], 400)
    basic_hdr = {"Authorization": "Basic " + base64.b64encode(b"svc-alpha:secret").decode()}
    check("assertion + Basic header rejected with 400", req("POST", f"{base}/token", aform("svc-alpha", sign_jwt(ec_priv1, fed_claims(), "idp1-ec", "ES256"), grant_type="client_credentials"), headers=basic_hdr, form=True)[0], 400)

    # Poisoned IdP JWKS containing private material is refused
    idp1_state["jwks"] = {"keys": [{**ec_jwk1, "d": "secret"}]}
    check("poisoned IdP JWKS with private material rejected", req("POST", f"{base}/token", aform("svc-alpha", sign_jwt(ec_priv1, fed_claims(), "idp1-ec", "ES256"), grant_type="client_credentials"), form=True)[0], 401)
    idp1_state["jwks"] = {"keys": [enc_jwk, ec_jwk1, rsa_jwk1]}

    # Disabling the IdP immediately blocks federated client authentication
    check("disable corp-idp", req("PATCH", f"/v1/realms/{realm_id}/identity-providers/corp-idp", {"enabled": False}, ADMIN)[0], 204)
    check("disabled IdP blocks federated client auth", req("POST", f"{base}/token", aform("svc-alpha", sign_jwt(ec_priv1, fed_claims(), "idp1-ec", "ES256"), grant_type="client_credentials"), form=True)[0], 401)
    check("re-enable corp-idp", req("PATCH", f"/v1/realms/{realm_id}/identity-providers/corp-idp", {"enabled": True}, ADMIN)[0], 204)
    check("re-enabled IdP restores federated client auth", req("POST", f"{base}/token", aform("svc-alpha", sign_jwt(ec_priv1, fed_claims(), "idp1-ec", "ES256"), grant_type="client_credentials"), form=True)[0], 200)

    # Realm client policy enforcement
    st, pol = req("PUT", f"/v1/realms/{realm_id}/client-policies", {
        "require_confidential": False,
        "client_auth_methods": ["none", "private_key_jwt"],
        "require_par": False,
        "require_dpop": False,
    }, ADMIN)
    check("policy excluding federated_jwt reports noncompliant clients", st == 200 and pol["noncompliant_clients"] == ["svc-alpha", "svc-beta"], True)
    check("policy excluding federated_jwt blocks runtime auth", req("POST", f"{base}/token", aform("svc-alpha", sign_jwt(ec_priv1, fed_claims(), "idp1-ec", "ES256"), grant_type="client_credentials"), form=True)[0], 401)

    st, pol_ok = req("PUT", f"/v1/realms/{realm_id}/client-policies", {
        "require_confidential": False,
        "client_auth_methods": ["none", "federated_jwt"],
        "require_par": False,
        "require_dpop": False,
    }, ADMIN)
    check("policy allowing federated_jwt clears noncompliant clients", st == 200 and pol_ok["noncompliant_clients"] == [], True)
    check("policy allowing federated_jwt permits runtime auth", req("POST", f"{base}/token", aform("svc-alpha", sign_jwt(ec_priv1, fed_claims(), "idp1-ec", "ES256"), grant_type="client_credentials"), form=True)[0], 200)

    out = ROOT / "evidence" / "KC-CLIENT-AUTH-FEDERATED"
    out.mkdir(parents=True, exist_ok=True)
    (out / "summary.json").write_text(json.dumps({
        "task": "KC-CLIENT-AUTH-FEDERATED",
        "keycloak_feature": "CLIENT_AUTH_FEDERATED",
        "command": "python3 scripts/runtime_regression.py --federated-client-auth",
        "checks_total": len(RESULTS),
        "passed": all(r["pass"] for r in RESULTS),
        "checks": RESULTS,
    }, indent=2) + "\n")
    print(f"PASS: KC-CLIENT-AUTH-FEDERATED {len(RESULTS)}/{len(RESULTS)} checks")
finally:
    srv1.shutdown()
    srv2.shutdown()
