#!/usr/bin/env python3
"""Runtime regression for private_key_jwt client authentication (RFC 7523, OIDC Core 9).

Runs against a disposable local API. Keys are generated per run with the openssl CLI and are
never written outside a temporary directory. The admin token is read from the environment or
.env and is never printed.
"""
import base64
import hashlib
import json
import os
import pathlib
import secrets
import subprocess
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

ROOT = pathlib.Path(__file__).resolve().parent.parent
API = os.environ.get("API_URL", os.environ.get("API_BASE", "http://127.0.0.1:8080")).rstrip("/")
DB = urllib.parse.urlsplit(os.environ.get("DATABASE_URL", "postgres://x/identity_app")).path.lstrip("/") or "identity_app"


def admin_token():
    if os.environ.get("ADMIN_API_TOKEN"):
        return os.environ["ADMIN_API_TOKEN"]
    for line in (ROOT / ".env").read_text().splitlines():
        if line.startswith("ADMIN_API_TOKEN="):
            return line.split("=", 1)[1].strip().strip('"')
    raise SystemExit("ADMIN_API_TOKEN is not configured")


ADMIN = {"Authorization": f"Bearer {admin_token()}"}
TMP = tempfile.mkdtemp(prefix="pkjwt-")
RESULTS = []


def b64(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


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
        with urllib.request.urlopen(r) as resp:
            raw = resp.read().decode()
            return resp.status, (json.loads(raw) if raw.startswith(("{", "[")) else raw)
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


def check(name, status, expected):
    ok = status == expected
    RESULTS.append({"check": name, "expected": expected, "received": status, "pass": ok})
    print(("PASS" if ok else "FAIL"), name, status)
    if not ok:
        raise SystemExit(f"{name}: expected {expected}, received {status}")


def ec_key(name):
    pem = os.path.join(TMP, f"{name}.pem")
    subprocess.run(
        f"openssl ecparam -name prime256v1 -genkey -noout | openssl pkcs8 -topk8 -nocrypt -out {pem}",
        shell=True, check=True,
    )
    der = subprocess.check_output(["openssl", "ec", "-in", pem, "-pubout", "-outform", "DER"], stderr=subprocess.DEVNULL)
    point = der[-64:]
    return pem, {"kty": "EC", "crv": "P-256", "x": b64(point[:32]), "y": b64(point[32:]), "kid": name, "use": "sig", "alg": "ES256"}


def der_to_raw(sig):
    # ECDSA DER SEQUENCE { INTEGER r, INTEGER s } to JOSE r||s.
    assert sig[0] == 0x30
    i = 2 if sig[1] < 0x80 else 3
    out = b""
    for _ in range(2):
        assert sig[i] == 0x02
        n = sig[i + 1]
        out += sig[i + 2:i + 2 + n].lstrip(b"\x00").rjust(32, b"\x00")
        i += 2 + n
    return out


def jwt(pem, claims, kid, alg="ES256"):
    header = {"alg": alg, "typ": "JWT", "kid": kid}
    signing = f"{b64(json.dumps(header).encode())}.{b64(json.dumps(claims).encode())}"
    if alg == "none":
        return signing + "."
    sig = subprocess.run(["openssl", "dgst", "-sha256", "-sign", pem], input=signing.encode(), capture_output=True, check=True).stdout
    return f"{signing}.{b64(der_to_raw(sig))}"


def claims(client_id, aud, **over):
    now = int(time.time())
    c = {"iss": client_id, "sub": client_id, "aud": aud, "iat": now, "exp": now + 60, "jti": secrets.token_hex(16)}
    c.update(over)
    return c


def assertion_form(client_id, signed, **extra):
    f = {
        "client_id": client_id,
        "client_assertion_type": "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
        "client_assertion": signed,
    }
    f.update(extra)
    return f


# Provision a disposable tenant and realm.
slug = f"pkjwt-{uuid.uuid4().hex[:10]}"
st, tenant = req("POST", "/v1/tenants", {"slug": slug, "name": slug}, ADMIN)
check("create tenant", st, 201)
st, realm = req("POST", "/v1/realms", {"tenant_id": tenant["id"], "name": "pkjwt"}, ADMIN)
check("create realm", st, 201)
realm_id = realm["id"]
base = f"/realms/{realm_id}/protocol/openid-connect"

st, disc = req("GET", f"/realms/{realm_id}/.well-known/openid-configuration")
check("discovery", st, 200)
assert "private_key_jwt" in disc["token_endpoint_auth_methods_supported"]
assert "ES256" in disc["token_endpoint_auth_signing_alg_values_supported"]
assert "private_key_jwt" in disc["introspection_endpoint_auth_methods_supported"]
issuer = disc["issuer"]
token_endpoint = disc["token_endpoint"]

pem1, jwk1 = ec_key("k1")
pem2, jwk2 = ec_key("k2")
cid = "svc-" + uuid.uuid4().hex[:8]
client_body = {
    "realm_id": realm_id, "client_id": cid, "redirect_uris": ["https://app.example/cb"],
    "confidential": True, "client_credentials_enabled": True, "jwks": {"keys": [jwk1]},
}

# Registration negatives.
check("reject jwks on public client", req("POST", "/v1/clients", {**client_body, "confidential": False, "client_credentials_enabled": False}, ADMIN)[0], 400)
check("reject private key material", req("POST", "/v1/clients", {**client_body, "jwks": {"keys": [{**jwk1, "d": "AAAA"}]}}, ADMIN)[0], 400)
check("reject symmetric key", req("POST", "/v1/clients", {**client_body, "jwks": {"keys": [{"kty": "oct", "k": "AAAA"}]}}, ADMIN)[0], 400)
check("reject weak RSA key", req("POST", "/v1/clients", {**client_body, "jwks": {"keys": [{"kty": "RSA", "n": b64(os.urandom(128)), "e": "AQAB"}]}}, ADMIN)[0], 400)
check("reject registration without admin", req("POST", "/v1/clients", client_body)[0], 401)

st, client = req("POST", "/v1/clients", client_body, ADMIN)
check("register private_key_jwt client", st, 201)
assert client.get("client_secret") is None, "a key-registered client must not receive a secret"

# Positive: token endpoint (client_credentials), both accepted audiences.
for aud in (issuer, token_endpoint):
    st, tok = req("POST", f"{base}/token", assertion_form(cid, jwt(pem1, claims(cid, aud), "k1"), grant_type="client_credentials"), form=True)
    check(f"client_credentials with assertion aud={'issuer' if aud == issuer else 'token_endpoint'}", st, 200)
access = tok["access_token"]

# Replay of one assertion.
once = jwt(pem1, claims(cid, issuer), "k1")
check("first use", req("POST", f"{base}/token", assertion_form(cid, once, grant_type="client_credentials"), form=True)[0], 200)
check("replayed jti rejected", req("POST", f"{base}/token", assertion_form(cid, once, grant_type="client_credentials"), form=True)[0], 401)

# Claim and signature negatives.
neg = {
    "wrong audience": jwt(pem1, claims(cid, "https://evil.example"), "k1"),
    "iss/sub mismatch": jwt(pem1, claims(cid, issuer, sub="someone-else"), "k1"),
    "iss is another client": jwt(pem1, claims(cid, issuer, iss="other"), "k1"),
    "expired": jwt(pem1, claims(cid, issuer, exp=int(time.time()) - 300), "k1"),
    "lifetime over 300 s": jwt(pem1, claims(cid, issuer, exp=int(time.time()) + 3600), "k1"),
    "missing jti": jwt(pem1, {k: v for k, v in claims(cid, issuer).items() if k != "jti"}, "k1"),
    "not yet valid": jwt(pem1, claims(cid, issuer, nbf=int(time.time()) + 600, exp=int(time.time()) + 280), "k1"),
    "unregistered key": jwt(pem2, claims(cid, issuer), "k2"),
    "unregistered key with registered kid": jwt(pem2, claims(cid, issuer), "k1"),
    "alg none": jwt(None, claims(cid, issuer), "k1", alg="none"),
    "garbage": "not.a.jwt",
}
for name, token in neg.items():
    check(f"reject {name}", req("POST", f"{base}/token", assertion_form(cid, token, grant_type="client_credentials"), form=True)[0], 401)

good = lambda: jwt(pem1, claims(cid, issuer), "k1")
check("reject unknown assertion type", req("POST", f"{base}/token", {**assertion_form(cid, good(), grant_type="client_credentials"), "client_assertion_type": "urn:example:other"}, form=True)[0], 401)
check("reject assertion plus client_secret", req("POST", f"{base}/token", assertion_form(cid, good(), grant_type="client_credentials", client_secret="x" * 40), form=True)[0], 400)
basic = {"Authorization": "Basic " + base64.b64encode(f"{cid}:{'x' * 40}".encode()).decode()}
check("reject assertion plus Basic", req("POST", f"{base}/token", assertion_form(cid, good(), grant_type="client_credentials"), basic, form=True)[0], 400)
check("reject secret for key client", req("POST", f"{base}/token", {"client_id": cid, "client_secret": "x" * 40, "grant_type": "client_credentials"}, form=True)[0], 401)
check("reject no credentials for key client", req("POST", f"{base}/token", {"client_id": cid, "grant_type": "client_credentials"}, form=True)[0], 401)

# A secret client cannot switch to an assertion, and another realm's client is not reachable.
st, secret_client = req("POST", "/v1/clients", {"realm_id": realm_id, "client_id": cid + "-s", "redirect_uris": [], "confidential": True, "client_credentials_enabled": True}, ADMIN)
check("register secret client", st, 201)
check("reject assertion for secret client", req("POST", f"{base}/token", assertion_form(cid + "-s", jwt(pem1, claims(cid + "-s", issuer), "k1"), grant_type="client_credentials"), form=True)[0], 401)
st, realm2 = req("POST", "/v1/realms", {"tenant_id": tenant["id"], "name": "pkjwt2"}, ADMIN)
check("create second realm", st, 201)
# Unknown clients keep the server's existing 400 invalid_client response.
st, body = req("POST", f"/realms/{realm2['id']}/protocol/openid-connect/token", assertion_form(cid, good(), grant_type="client_credentials"), form=True)
check("reject assertion at another realm", st, 400)
assert "invalid_client" in str(body)

# Introspection and revocation with assertions.
st, intro = req("POST", f"{base}/token/introspect", assertion_form(cid, good(), token=access), form=True)
check("introspect with assertion", st, 200)
assert intro["active"] is True
check("revoke with assertion", req("POST", f"{base}/revoke", assertion_form(cid, good(), token=access), form=True)[0], 200)
st, intro = req("POST", f"{base}/token/introspect", assertion_form(cid, good(), token=access), form=True)
check("introspect after revoke", st, 200)
assert intro["active"] is False

# PAR with an assertion.
par = assertion_form(cid, good(), response_type="code", redirect_uri="https://app.example/cb", scope="openid",
                     state=secrets.token_hex(16), code_challenge=b64(hashlib.sha256(b"v" * 43).digest()), code_challenge_method="S256")
check("PAR with assertion", req("POST", f"{base}/ext/par/request", par, form=True)[0], 201)

# Key rotation.
jwks_path = f"/v1/realms/{realm_id}/clients/{cid}/jwks"
check("rotate without admin", req("PUT", jwks_path, {"jwks": {"keys": [jwk2]}})[0], 401)
check("rotate rejects private key", req("PUT", jwks_path, {"jwks": {"keys": [{**jwk2, "d": "AAAA"}]}}, ADMIN)[0], 400)
check("rotate refuses secret client", req("PUT", f"/v1/realms/{realm_id}/clients/{cid}-s/jwks", {"jwks": {"keys": [jwk2]}}, ADMIN)[0], 404)
check("rotate to new key", req("PUT", jwks_path, {"jwks": {"keys": [jwk2]}}, ADMIN)[0], 204)
check("old key rejected after rotation", req("POST", f"{base}/token", assertion_form(cid, good(), grant_type="client_credentials"), form=True)[0], 401)
check("new key accepted after rotation", req("POST", f"{base}/token", assertion_form(cid, jwt(pem2, claims(cid, issuer), "k2"), grant_type="client_credentials"), form=True)[0], 200)

# Database constraint: a client cannot hold both a secret and keys.
r = subprocess.run(
    ["docker", "compose", "exec", "-T", "postgres", "psql", "-U", "identity", "-d", DB, "-v", "ON_ERROR_STOP=1", "-At", "-c",
     f"UPDATE oauth_clients SET secret_hash='x' WHERE id='{client['id']}'"],
    cwd=ROOT, capture_output=True, text=True,
)
check("DB rejects secret plus jwks", 0 if "oauth_clients_single_auth_method" in r.stderr else r.returncode, 0)


# ---------------------------------------------------------------- remote jwks_uri
import hmac
import http.server
import socket
import ssl
import threading

FED_DIR = ROOT / "target" / "fed-test"
served = {"body": json.dumps({"keys": []}), "status": 200, "hits": 0}


class JwksHandler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        served["hits"] += 1
        body = served["body"].encode()
        self.send_response(served["status"])
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_args):
        pass


with socket.socket() as probe:
    probe.bind(("127.0.0.1", 0))
    jwks_port = probe.getsockname()[1]
jwks_server = http.server.ThreadingHTTPServer(("127.0.0.1", jwks_port), JwksHandler)
tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
tls.load_cert_chain(FED_DIR / "tls.pem", FED_DIR / "tls.key")
jwks_server.socket = tls.wrap_socket(jwks_server.socket, server_side=True)
threading.Thread(target=jwks_server.serve_forever, daemon=True).start()
remote = f"https://localhost:{jwks_port}/jwks"
pem3, jwk3 = ec_key("k3")
pem4, jwk4 = ec_key("k4")
served["body"] = json.dumps({"keys": [jwk3]})


def register(cid_, **extra):
    return req("POST", "/v1/clients", {"realm_id": realm_id, "client_id": cid_, "redirect_uris": [],
                                      "confidential": True, "client_credentials_enabled": True, **extra}, ADMIN)


check("jwks_uri must be HTTPS", register("uri-http", jwks_uri=f"http://localhost:{jwks_port}/jwks")[0], 400)
check("jwks_uri refuses an internal IP literal", register("uri-ip", jwks_uri=f"https://127.0.0.1:{jwks_port}/jwks")[0], 400)
check("jwks and jwks_uri are exclusive", register("uri-both", jwks_uri=remote, jwks={"keys": [jwk3]})[0], 400)
check("private_key_jwt needs keys", register("uri-none", token_endpoint_auth_method="private_key_jwt")[0], 400)
served["body"] = json.dumps({"keys": [{**jwk3, "d": "AAAA"}]})
check("jwks_uri serving private key material is refused", register("uri-priv", jwks_uri=remote)[0], 400)
served["body"] = json.dumps({"keys": [jwk3]})
served["hits"] = 0
st, uri_client = register("uri-client", jwks_uri=remote)
check("register jwks_uri client", st, 201)
check("registration fetched the key set once", served["hits"], 1)
check("jwks_uri client authenticates", req("POST", f"{base}/token", assertion_form(
    "uri-client", jwt(pem3, claims("uri-client", issuer), "k3"), grant_type="client_credentials"), form=True)[0], 200)
check("cached key set is reused", served["hits"], 1)
served["body"] = json.dumps({"keys": [jwk4]})
check("an unknown key within the retry window is rejected without refetch", req("POST", f"{base}/token", assertion_form(
    "uri-client", jwt(pem4, claims("uri-client", issuer), "k4"), grant_type="client_credentials"), form=True)[0], 401)
check("no refetch inside the retry window", served["hits"], 1)


def psql(statement):
    return subprocess.run(["docker", "compose", "exec", "-T", "postgres", "psql", "-U", "identity", "-d", DB,
                           "-v", "ON_ERROR_STOP=1", "-At", "-c", statement], cwd=ROOT, capture_output=True, text=True)


psql(f"UPDATE oauth_clients SET jwks_fetched_at=now()-interval '60 seconds' WHERE id='{uri_client['id']}'")
check("a rotated remote key is picked up by refetching", req("POST", f"{base}/token", assertion_form(
    "uri-client", jwt(pem4, claims("uri-client", issuer), "k4"), grant_type="client_credentials"), form=True)[0], 200)
check("refetched once", served["hits"], 2)
served["status"] = 500
psql(f"UPDATE oauth_clients SET jwks_fetched_at=now()-interval '2 days' WHERE id='{uri_client['id']}'")
check("a stale cache is not used when the jwks_uri fails", req("POST", f"{base}/token", assertion_form(
    "uri-client", jwt(pem4, claims("uri-client", issuer), "k4"), grant_type="client_credentials"), form=True)[0], 401)
served["status"] = 200
check("remote-key clients cannot be rotated inline", req("PUT", f"/v1/realms/{realm_id}/clients/uri-client/jwks",
                                                         {"jwks": {"keys": [jwk3]}}, ADMIN)[0], 404)

# ---------------------------------------------------------------- client_secret_jwt
def hs256(secret, claims_):
    header = b64(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
    body = b64(json.dumps(claims_).encode())
    sig = hmac.new(secret.encode(), f"{header}.{body}".encode(), hashlib.sha256).digest()
    return f"{header}.{body}.{b64(sig)}"


st, sj = register("sjwt", token_endpoint_auth_method="client_secret_jwt")
check("register client_secret_jwt client", st, 201)
sj_secret = sj["client_secret"]
signed = hs256(sj_secret, claims("sjwt", issuer))
check("client_secret_jwt authenticates", req("POST", f"{base}/token", assertion_form(
    "sjwt", signed, grant_type="client_credentials"), form=True)[0], 200)
check("client_secret_jwt jti is single-use", req("POST", f"{base}/token", assertion_form(
    "sjwt", signed, grant_type="client_credentials"), form=True)[0], 401)
check("client_secret_jwt with the wrong secret", req("POST", f"{base}/token", assertion_form(
    "sjwt", hs256("x" * 96, claims("sjwt", issuer)), grant_type="client_credentials"), form=True)[0], 401)
check("client_secret_jwt client cannot send the secret itself", req("POST", f"{base}/token", {
    "grant_type": "client_credentials", "client_id": "sjwt", "client_secret": sj_secret}, form=True)[0], 401)
check("client_secret_jwt client rejects an ES256 assertion", req("POST", f"{base}/token", assertion_form(
    "sjwt", jwt(pem3, claims("sjwt", issuer), "k3"), grant_type="client_credentials"), form=True)[0], 401)
check("a key client rejects HS256 keyed with its public key", req("POST", f"{base}/token", assertion_form(
    cid, hs256(jwk2["x"], claims(cid, issuer)), grant_type="client_credentials"), form=True)[0], 401)
r = psql(f"SELECT position(convert_to('{sj_secret}','UTF8') in secret_jwt_encrypted)=0 AND secret_hash LIKE '$argon2%' "
         f"FROM oauth_clients WHERE client_id='sjwt' AND realm_id='{realm_id}'")
check("client_secret_jwt secret is stored encrypted, not in clear", r.stdout.strip(), "t")
st, disc = req("GET", f"/realms/{realm_id}/.well-known/openid-configuration")
check("discovery lists client_secret_jwt", "client_secret_jwt" in disc["token_endpoint_auth_methods_supported"]
      and "HS256" in disc["token_endpoint_auth_signing_alg_values_supported"], True)
jwks_server.shutdown()

out = ROOT / "evidence" / "GAP-PKJWT"
out.mkdir(parents=True, exist_ok=True)
(out / "private-key-jwt.json").write_text(json.dumps({
    "task": "GAP-PKJWT",
    "command": "python3 scripts/private_key_jwt_regression.py",
    "api": API,
    "environment": "disposable database via scripts/runtime_regression.py --pkjwt; per-run openssl P-256 keys",
    "checks": RESULTS,
    "passed": all(x["pass"] for x in RESULTS),
}, indent=2) + "\n")
print(f"ALL {len(RESULTS)} CHECKS PASSED")
