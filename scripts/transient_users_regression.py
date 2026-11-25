#!/usr/bin/env python3
"""Runtime regression for KC-TRANSIENT-USERS (Transient users for identity brokering).

Verifies per-provider `transient_users: true` brokering against a disposable TLS OIDC IdP:
- Signs in unlinked upstream users into a session-only identity without creating a `users` row,
  `external_identity_links` row, durable `oauth_consents` row, or MAU row.
- Never auto-links by matching username or email, and never marks upstream email verified.
- Mints valid authorization-code + PKCE tokens, RS256 ID tokens, UserInfo, refresh tokens, and
  introspection responses while the transient session is active.
- Rejects account linking, Account REST API, account/admin consoles, workspace buyer APIs,
  passkey enrollment, directory memberships/roles, and realms requiring persistent actions.
- Records `broker.transient_login` and `broker.transient_logout` audit events and removes all
  session, code, token, consent, and broker-session state upon logout.
"""
from __future__ import annotations

import base64
import hashlib
import http.cookiejar
import http.server
import json
import os
import pathlib
import re
import secrets
import socket
import ssl
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

import jwt as pyjwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

ROOT = pathlib.Path(__file__).resolve().parent.parent
API = os.environ.get("API_URL", "http://127.0.0.1:8080").rstrip("/")
ORIGIN = os.environ.get("BROWSER_ORIGIN", "http://localhost:8080").rstrip("/")
FED_DIR = ROOT / "target" / "fed-test"
DB_URL = os.environ["DATABASE_URL"]
BROKER_SECRET = os.environ.get(
    "FEDERATION_OIDC_SECRET_TRANSIENT_OIDC",
    "transient-oidc-test-secret-0123456789",
)
RESULTS = []


def admin_token() -> str:
    if os.environ.get("ADMIN_API_TOKEN"):
        return os.environ["ADMIN_API_TOKEN"]
    for line in (ROOT / ".env").read_text().splitlines():
        if line.startswith("ADMIN_API_TOKEN="):
            return line.split("=", 1)[1].strip().strip('"')
    raise SystemExit("ADMIN_API_TOKEN is not configured")


ADMIN = {"Authorization": f"Bearer {admin_token()}"}


def b64u(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def sql(query: str) -> str:
    db_name = urllib.parse.urlsplit(DB_URL).path.lstrip("/")
    res = subprocess.run(
        [
            "docker",
            "compose",
            "exec",
            "-T",
            "postgres",
            "psql",
            "-XAtq",
            "-U",
            "identity",
            "-d",
            db_name,
            "-v",
            "ON_ERROR_STOP=1",
        ],
        input=query,
        text=True,
        capture_output=True,
        cwd=ROOT,
        check=True,
    )
    return res.stdout.strip()


def req(method: str, path: str, body=None, headers=None, form: bool = False):
    hdrs = dict(headers or {})
    data = None
    if body is not None:
        if form:
            data = urllib.parse.urlencode(body).encode()
            hdrs["Content-Type"] = "application/x-www-form-urlencoded"
        else:
            data = json.dumps(body).encode()
            hdrs["Content-Type"] = "application/json"
    url = path if path.startswith(("http://", "https://")) else f"{API}{path}"
    r = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(r, timeout=15) as resp:
            raw = resp.read().decode()
            return resp.status, (json.loads(raw) if raw.startswith(("{", "[")) else raw)
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        return e.code, (json.loads(raw) if raw.startswith(("{", "[")) else raw)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_args, **_kwargs):
        return None


def browser_opener():
    ctx = ssl.create_default_context(cafile=str(FED_DIR / "ca.pem"))
    opener = urllib.request.build_opener(
        urllib.request.HTTPSHandler(context=ctx),
        NoRedirect,
    )
    return opener, {}


def _apply_set_cookies(jar: dict, msg) -> None:
    for raw in msg.get_all("Set-Cookie") or []:
        parts = [p.strip() for p in raw.split(";")]
        if not parts or "=" not in parts[0]:
            continue
        k, v = parts[0].split("=", 1)
        attrs = {p.split("=", 1)[0].lower(): (p.split("=", 1)[1] if "=" in p else "") for p in parts[1:]}
        if attrs.get("max-age") == "0" or v == "":
            jar.pop(k, None)
        else:
            jar[k] = v


def step(opener, jar: dict, method: str, url: str, data=None, headers=None):
    hdrs = dict(headers or {})
    encoded = None
    if data is not None:
        encoded = urllib.parse.urlencode(data).encode()
        hdrs["Content-Type"] = "application/x-www-form-urlencoded"
    if url.startswith(("http://", "https://")):
        full = API + url[len(ORIGIN):] if url.startswith(ORIGIN) else url
    else:
        full = f"{API}{url}"
    if full.startswith(API) and jar:
        hdrs["Cookie"] = "; ".join(f"{k}={v}" for k, v in jar.items())
    r = urllib.request.Request(full, data=encoded, headers=hdrs, method=method)
    try:
        with opener.open(r, timeout=15) as resp:
            if full.startswith(API):
                _apply_set_cookies(jar, resp.headers)
            return resp.status, resp.headers, resp.read().decode(errors="replace")
    except urllib.error.HTTPError as e:
        if full.startswith(API):
            _apply_set_cookies(jar, e.headers)
        return e.code, e.headers, e.read().decode(errors="replace")


def check(name: str, actual, expected):
    ok = actual == expected
    RESULTS.append({"check": name, "expected": expected, "received": actual, "pass": ok})
    print(("PASS" if ok else "FAIL"), name, actual)
    if not ok:
        raise SystemExit(f"{name}: expected {expected!r}, received {actual!r}")


# Start disposable upstream TLS OIDC Identity Provider
idp_priv = rsa.generate_private_key(public_exponent=65537, key_size=2048)
idp_pem = idp_priv.private_bytes(
    serialization.Encoding.PEM,
    serialization.PrivateFormat.PKCS8,
    serialization.NoEncryption(),
)
nums = idp_priv.public_key().public_numbers()
idp_jwk = {
    "kty": "RSA",
    "use": "sig",
    "alg": "RS256",
    "kid": "upstream-k1",
    "n": b64u(nums.n.to_bytes((nums.n.bit_length() + 7) // 8, "big")),
    "e": b64u(nums.e.to_bytes((nums.e.bit_length() + 7) // 8, "big")),
}
auth_codes = {}
upstream_subject = {
    "sub": "ext-partner-001",
    "preferred_username": "alice",
    "email": "alice@corp.example",
    "email_verified": True,
    "given_name": "Alice",
    "family_name": "Transient",
    "sid": "upstream-sid-001",
}

with socket.socket() as s:
    s.bind(("127.0.0.1", 0))
    idp_port = s.getsockname()[1]
UPSTREAM_ISSUER = f"https://localhost:{idp_port}/oidc"


class UpstreamOidcHandler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        parsed = urllib.parse.urlsplit(self.path)
        if parsed.path == "/oidc/.well-known/openid-configuration":
            body = json.dumps(
                {
                    "issuer": UPSTREAM_ISSUER,
                    "authorization_endpoint": f"{UPSTREAM_ISSUER}/authorize",
                    "token_endpoint": f"{UPSTREAM_ISSUER}/token",
                    "jwks_uri": f"{UPSTREAM_ISSUER}/jwks",
                    "end_session_endpoint": f"{UPSTREAM_ISSUER}/logout",
                }
            ).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if parsed.path == "/oidc/jwks":
            body = json.dumps({"keys": [idp_jwk]}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if parsed.path == "/oidc/authorize":
            qs = dict(urllib.parse.parse_qsl(parsed.query))
            code = secrets.token_urlsafe(24)
            auth_codes[code] = {
                "nonce": qs["nonce"],
                "code_challenge": qs["code_challenge"],
                "redirect_uri": qs["redirect_uri"],
                "client_id": qs["client_id"],
            }
            sep = "&" if "?" in qs["redirect_uri"] else "?"
            loc = f"{qs['redirect_uri']}{sep}{urllib.parse.urlencode({'code': code, 'state': qs['state']})}"
            self.send_response(302)
            self.send_header("Location", loc)
            self.end_headers()
            return
        if parsed.path == "/oidc/logout":
            qs = dict(urllib.parse.parse_qsl(parsed.query))
            loc = f"{qs['post_logout_redirect_uri']}?{urllib.parse.urlencode({'state': qs['state']})}"
            self.send_response(302)
            self.send_header("Location", loc)
            self.end_headers()
            return
        self.send_response(404)
        self.end_headers()

    def do_POST(self):
        if self.path != "/oidc/token":
            self.send_response(404)
            self.end_headers()
            return
        auth_hdr = self.headers.get("Authorization", "")
        expected_basic = "Basic " + base64.b64encode(f"broker-client:{BROKER_SECRET}".encode()).decode()
        if auth_hdr != expected_basic:
            self.send_response(401)
            self.end_headers()
            return
        raw = self.rfile.read(int(self.headers.get("Content-Length", "0"))).decode()
        form = dict(urllib.parse.parse_qsl(raw))
        saved = auth_codes.pop(form.get("code", ""), None)
        if not saved or form.get("redirect_uri") != saved["redirect_uri"]:
            self.send_response(400)
            self.end_headers()
            return
        expected_challenge = b64u(hashlib.sha256(form.get("code_verifier", "").encode()).digest())
        if expected_challenge != saved["code_challenge"]:
            self.send_response(400)
            self.end_headers()
            return
        now = int(time.time())
        id_token = pyjwt.encode(
            {
                "iss": UPSTREAM_ISSUER,
                "sub": upstream_subject["sub"],
                "aud": "broker-client",
                "azp": "broker-client",
                "iat": now,
                "exp": now + 300,
                "nonce": saved["nonce"],
                "preferred_username": upstream_subject["preferred_username"],
                "email": upstream_subject["email"],
                "email_verified": upstream_subject["email_verified"],
                "given_name": upstream_subject["given_name"],
                "family_name": upstream_subject["family_name"],
                "sid": upstream_subject["sid"],
            },
            idp_pem,
            algorithm="RS256",
            headers={"kid": "upstream-k1"},
        )
        body = json.dumps({"access_token": secrets.token_urlsafe(24), "token_type": "Bearer", "id_token": id_token}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_args):
        pass


idp_server = http.server.ThreadingHTTPServer(("127.0.0.1", idp_port), UpstreamOidcHandler)
tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
tls.load_cert_chain(FED_DIR / "tls.pem", FED_DIR / "tls.key")
idp_server.socket = tls.wrap_socket(idp_server.socket, server_side=True)
threading.Thread(target=idp_server.serve_forever, daemon=True).start()

try:
    slug = f"transient-{uuid.uuid4().hex[:8]}"
    st, tenant = req("POST", "/v1/tenants", {"slug": slug}, ADMIN)
    check("create tenant", st, 201)
    tenant_id = tenant["id"]

    st, realm = req("POST", "/v1/realms", {"tenant_id": tenant_id, "name": "broker-realm"}, ADMIN)
    check("create realm", st, 201)
    realm_id = realm["id"]
    base = f"/realms/{realm_id}/protocol/openid-connect"

    st, org = req("POST", "/v1/organizations", {"tenant_id": tenant_id, "realm_id": realm_id, "name": "Corp"}, ADMIN)
    check("create organization", st, 201)
    org_id = org["id"]

    st, role = req(
        "POST",
        "/v1/roles",
        {"tenant_id": tenant_id, "realm_id": realm_id, "name": "Reader", "permissions": ["admin:users:read"]},
        ADMIN,
    )
    check("create role", st, 201)
    role_id = role["id"]

    # Local directory user with identical username and email as the upstream transient user!
    st, alice = req(
        "POST",
        "/v1/users",
        {"tenant_id": tenant_id, "realm_id": realm_id, "username": "alice"},
        ADMIN,
    )
    check("create local user alice", st, 201)
    alice_id = alice["id"]
    check(
        "set alice email",
        req("PUT", f"/v1/tenants/{tenant_id}/users/{alice_id}/profile", {"email": "alice@corp.example", "first_name": "Local", "last_name": "Alice"}, ADMIN)[0],
        204,
    )

    # Provider configuration negatives
    check(
        "reject non-boolean transient_users",
        req(
            "POST",
            "/v1/identity-providers",
            {
                "realm_id": realm_id,
                "alias": "bad-bool",
                "protocol": "oidc",
                "display_name": "Bad Bool",
                "configuration": {"issuer": UPSTREAM_ISSUER, "client_id": "broker-client", "transient_users": "yes"},
            },
            ADMIN,
        )[0],
        400,
    )
    check(
        "reject transient_users combined with create_or_link",
        req(
            "POST",
            "/v1/identity-providers",
            {
                "realm_id": realm_id,
                "alias": "bad-combo",
                "protocol": "oidc",
                "display_name": "Bad Combo",
                "configuration": {
                    "issuer": UPSTREAM_ISSUER,
                    "client_id": "broker-client",
                    "transient_users": True,
                    "first_login_flow": "create_or_link",
                },
            },
            ADMIN,
        )[0],
        400,
    )
    check(
        "reject transient_users on kerberos provider",
        req(
            "POST",
            "/v1/identity-providers",
            {
                "realm_id": realm_id,
                "alias": "bad-kerb",
                "protocol": "kerberos",
                "display_name": "Bad Kerb",
                "configuration": {"kerberos_realm": "EXAMPLE.COM", "service_principal": "HTTP/id.example@EXAMPLE.COM", "transient_users": True},
            },
            ADMIN,
        )[0],
        400,
    )

    # Register transient OIDC provider + standard link_only OIDC provider
    st, idp = req(
        "POST",
        "/v1/identity-providers",
        {
            "realm_id": realm_id,
            "alias": "transient-oidc",
            "protocol": "oidc",
            "display_name": "Partner Transient SSO",
            "configuration": {"issuer": UPSTREAM_ISSUER, "client_id": "broker-client", "transient_users": True},
        },
        ADMIN,
    )
    check("create transient-oidc provider", st, 201)
    check("enable transient-oidc provider", req("PATCH", f"/v1/realms/{realm_id}/identity-providers/transient-oidc", {"enabled": True}, ADMIN)[0], 204)

    st, link_idp = req(
        "POST",
        "/v1/identity-providers",
        {
            "realm_id": realm_id,
            "alias": "standard-oidc",
            "protocol": "oidc",
            "display_name": "Standard SSO",
            "configuration": {"issuer": UPSTREAM_ISSUER, "client_id": "broker-client"},
        },
        ADMIN,
    )
    check("create standard-oidc provider", st, 201)
    check("enable standard-oidc provider", req("PATCH", f"/v1/realms/{realm_id}/identity-providers/standard-oidc", {"enabled": True}, ADMIN)[0], 204)

    check(
        "reject POST /v1/identity-links against transient_users provider",
        req(
            "POST",
            "/v1/identity-links",
            {
                "realm_id": realm_id,
                "alias": "transient-oidc",
                "tenant_id": tenant_id,
                "user_id": alice_id,
                "issuer": UPSTREAM_ISSUER,
                "external_sub": "ext-partner-001",
            },
            ADMIN,
        )[0],
        400,
    )

    # Create RP client + profile/email scopes + assign built-in account scope
    st, rp = req(
        "POST",
        "/v1/clients",
        {
            "realm_id": realm_id,
            "client_id": "partner-portal",
            "redirect_uris": ["https://portal.example/cb"],
            "post_logout_redirect_uris": ["https://portal.example/logged-out"],
            "confidential": True,
        },
        ADMIN,
    )
    check("register confidential RP client", st, 201)
    rp_pk = rp["id"]
    rp_secret = rp["client_secret"]

    st, prof_scope = req("POST", f"/v1/realms/{realm_id}/client-scopes", {"name": "profile"}, ADMIN)
    check("create profile scope", st, 201)
    for prop, claim in [("username", "preferred_username"), ("given_name", "given_name"), ("family_name", "family_name")]:
        check(
            f"add {claim} mapper",
            req(
                "POST",
                f"/v1/realms/{realm_id}/client-scopes/{prof_scope['id']}/mappers",
                {
                    "name": f"map-{claim}",
                    "mapper_type": "user_property",
                    "config": {"property": prop, "claim": claim, "id_token": True, "userinfo": True},
                },
                ADMIN,
            )[0],
            201,
        )
    st, email_scope = req("POST", f"/v1/realms/{realm_id}/client-scopes", {"name": "email"}, ADMIN)
    check("create email scope", st, 201)
    for prop, claim in [("email", "email"), ("email_verified", "email_verified")]:
        check(
            f"add {claim} mapper",
            req(
                "POST",
                f"/v1/realms/{realm_id}/client-scopes/{email_scope['id']}/mappers",
                {
                    "name": f"map-{claim}",
                    "mapper_type": "user_property",
                    "config": {"property": prop, "claim": claim, "id_token": True, "userinfo": True},
                },
                ADMIN,
            )[0],
            201,
        )

    st, all_scopes = req("GET", f"/v1/realms/{realm_id}/client-scopes", headers=ADMIN)
    openid_scope_id = next(s["id"] for s in all_scopes if s["name"] == "openid")
    acct_scope_id = next(s["id"] for s in all_scopes if s["name"] == "account")
    check(
        "assign openid default scope",
        req("POST", f"/v1/realms/{realm_id}/clients/{rp_pk}/scopes", {"scope_id": openid_scope_id, "kind": "default"}, ADMIN)[0],
        201,
    )
    for sid in [prof_scope["id"], email_scope["id"], acct_scope_id]:
        check(
            "assign scope to RP client",
            req("POST", f"/v1/realms/{realm_id}/clients/{rp_pk}/scopes", {"scope_id": sid, "kind": "optional"}, ADMIN)[0],
            201,
        )

    # Start OAuth PKCE flow via transient-oidc broker!
    opener, jar = browser_opener()
    verifier = secrets.token_urlsafe(48)
    challenge = b64u(hashlib.sha256(verifier.encode()).digest())
    state_val = secrets.token_urlsafe(24)
    nonce_val = secrets.token_urlsafe(24)
    auth_path = f"{base}/auth?" + urllib.parse.urlencode(
        {
            "response_type": "code",
            "client_id": "partner-portal",
            "redirect_uri": "https://portal.example/cb",
            "scope": "openid profile email account",
            "state": state_val,
            "nonce": nonce_val,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
        }
    )

    st, hdrs, _ = step(opener, jar, "GET", auth_path)
    check("unauthenticated /auth redirects to /browser/login", st == 303 and (hdrs.get("Location") or "").startswith("/browser/login?"), True)

    broker_start = f"/realms/{realm_id}/broker/transient-oidc/login?" + urllib.parse.urlencode({"return_to": auth_path})
    st, hdrs, _ = step(opener, jar, "GET", broker_start)
    up_loc = hdrs.get("Location") or ""
    check("broker start redirects to upstream OIDC authorize", st in (302, 303) and up_loc.startswith(f"{UPSTREAM_ISSUER}/authorize?"), True)

    st, hdrs, _ = step(opener, jar, "GET", up_loc)
    cb_loc = hdrs.get("Location") or ""
    check("upstream authorize redirects back to broker callback", st == 302 and f"/realms/{realm_id}/broker/transient-oidc/endpoint?" in cb_loc, True)

    st, hdrs, _ = step(opener, jar, "GET", cb_loc)
    after_broker = hdrs.get("Location") or ""
    check("transient broker callback issues session and skips first-broker-login", st == 303 and after_broker == auth_path, True)
    session_cookie = jar.get("identity_session")
    check("identity_session cookie issued", session_cookie is not None and len(session_cookie) == 96, True)

    # Continue to /auth -> /browser/consent -> approve
    st, hdrs, _ = step(opener, jar, "GET", after_broker)
    consent_loc = hdrs.get("Location") or ""
    check("/auth redirects transient session to /browser/consent", st == 303 and consent_loc.startswith("/browser/consent?"), True)

    st, _, consent_html = step(opener, jar, "GET", consent_loc)
    m = re.search(r'name=["\']csrf["\']\s+value=["\']([0-9a-f]{64})["\']', consent_html)
    check("consent screen renders CSRF token", st == 200 and m is not None, True)
    csrf_tok = m.group(1)

    st, hdrs, _ = step(
        opener,
        jar,
        "POST",
        "/browser/consent",
        data={"csrf": csrf_tok, "decision": "approve"},
        headers={"Origin": ORIGIN},
    )
    check("consent approval redirects back to /auth", st == 303 and hdrs.get("Location") == auth_path, True)

    st, hdrs, _ = step(opener, jar, "GET", auth_path)
    rp_cb = hdrs.get("Location") or ""
    check("/auth issues authorization code to RP", st == 303 and rp_cb.startswith("https://portal.example/cb?"), True)
    cb_qs = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(rp_cb).query))
    oauth_code = cb_qs["code"]

    # Verify ZERO directory persistence while session is active!
    check("no transient user row created in users table", sql(f"SELECT count(*) FROM users WHERE tenant_id='{tenant_id}';"), "1")
    check("no external_identity_links row created", sql(f"SELECT count(*) FROM external_identity_links WHERE realm_id='{realm_id}';"), "0")
    check("no durable oauth_consents row created", sql(f"SELECT count(*) FROM oauth_consents WHERE realm_id='{realm_id}';"), "0")
    check("session-scoped transient_session_consents recorded", sql(f"SELECT count(*) FROM transient_session_consents WHERE realm_id='{realm_id}';"), "4")
    check("transient login does not inflate MAU table", sql(f"SELECT count(*) FROM tenant_monthly_active_users WHERE tenant_id='{tenant_id}';"), "0")
    st, scim_list = req("GET", f"/realms/{realm_id}/scim/v2/Users", headers=ADMIN)
    check("SCIM directory lists only persistent alice", st == 200 and scim_list["totalResults"] == 1, True)

    # Redeem authorization code for tokens!
    st, tok = req(
        "POST",
        f"{base}/token",
        {
            "grant_type": "authorization_code",
            "client_id": "partner-portal",
            "client_secret": rp_secret,
            "code": oauth_code,
            "redirect_uri": "https://portal.example/cb",
            "code_verifier": verifier,
        },
        form=True,
    )
    check("redeem authorization code for transient user tokens", st == 200 and "id_token" in tok and "refresh_token" in tok, True)

    # Verify RS256 ID token signature & claims against realm JWKS
    _, realm_jwks = req("GET", f"{base}/certs")
    jwk_client_key = pyjwt.algorithms.RSAAlgorithm.from_jwk(json.dumps(realm_jwks["keys"][0]))
    id_claims = pyjwt.decode(
        tok["id_token"],
        jwk_client_key,
        algorithms=["RS256"],
        audience="partner-portal",
        issuer=req("GET", f"/realms/{realm_id}/.well-known/openid-configuration")[1]["issuer"],
    )
    transient_sub = id_claims["sub"]
    check("transient sub is NOT local alice's id (no email/username auto-link)", transient_sub != alice_id, True)
    check("ID token amr marks federated + transient", id_claims["amr"], ["federated", "transient"])
    check("ID token maps transient username/given_name/family_name", (id_claims["preferred_username"], id_claims["given_name"], id_claims["family_name"]), ("alice", "Alice", "Transient"))
    check("ID token carries upstream email with email_verified forced false", (id_claims["email"], id_claims["email_verified"]), ("alice@corp.example", False))

    # UserInfo, Introspection, Refresh Token, and /v1/me positive checks
    st, uinfo = req("GET", f"{base}/userinfo", headers={"Authorization": f"Bearer {tok['access_token']}"})
    check("UserInfo succeeds for transient token with email_verified=False", st == 200 and uinfo["sub"] == transient_sub and uinfo["email_verified"] is False, True)

    st, intro = req(
        "POST",
        f"{base}/token/introspect",
        {"client_id": "partner-portal", "client_secret": rp_secret, "token": tok["access_token"]},
        form=True,
    )
    check("token introspection active with transient sub", st == 200 and intro.get("active") is True and intro.get("sub") == transient_sub, True)

    st, refreshed = req(
        "POST",
        f"{base}/token",
        {
            "grant_type": "refresh_token",
            "client_id": "partner-portal",
            "client_secret": rp_secret,
            "refresh_token": tok["refresh_token"],
        },
        form=True,
    )
    check("refresh_token rotation succeeds during active transient session", st, 200)
    access_token = refreshed["access_token"]
    refresh_token = refreshed["refresh_token"]

    st, whoami = req("GET", "/v1/me", headers={"Authorization": f"Bearer {session_cookie}"})
    check("/v1/me resolves transient session subject", st == 200 and whoami["user_id"] == transient_sub, True)

    # Admin, Account, Console, Buyer, Passkey, and Linking negatives!
    check(
        "Account REST API rejects transient bearer token even with account scope (403)",
        req("GET", f"/realms/{realm_id}/account", headers={"Authorization": f"Bearer {access_token}"})[0],
        403,
    )
    check(
        "Account console API rejects transient browser session (403)",
        step(opener, jar, "GET", f"/realms/{realm_id}/account-api")[0],
        403,
    )
    check(
        "Admin console API rejects transient browser session (403)",
        step(opener, jar, "GET", f"/realms/{realm_id}/admin-api/scopes")[0],
        403,
    )
    check(
        "Buyer summary API rejects transient browser session (403)",
        step(opener, jar, "GET", f"/realms/{realm_id}/buyer-api/summary")[0],
        403,
    )
    check(
        "Passkey management page rejects transient browser session (403)",
        step(opener, jar, "GET", "/browser/passkeys")[0],
        403,
    )
    check(
        "POST /v1/memberships rejects transient subject (404)",
        req("POST", "/v1/memberships", {"tenant_id": tenant_id, "user_id": transient_sub, "organization_id": org_id}, ADMIN)[0],
        404,
    )
    check(
        "POST /v1/role-assignments rejects transient subject (403)",
        req("POST", "/v1/role-assignments", {"tenant_id": tenant_id, "user_id": transient_sub, "role_id": role_id, "organization_id": org_id, "scope": "local"}, ADMIN)[0],
        403,
    )
    st, access_decision = req(
        "POST",
        "/v1/authorization/check",
        {"tenant_id": tenant_id, "user_id": transient_sub, "organization_id": org_id, "permission": "admin:users:read"},
        ADMIN,
    )
    check("POST /v1/check-access denies transient subject", st == 200 and access_decision["allowed"] is False, True)
    check(
        "POST /v1/identity-links on standard provider rejects transient subject (403)",
        req(
            "POST",
            "/v1/identity-links",
            {
                "realm_id": realm_id,
                "alias": "standard-oidc",
                "tenant_id": tenant_id,
                "user_id": transient_sub,
                "issuer": UPSTREAM_ISSUER,
                "external_sub": "ext-partner-001",
            },
            ADMIN,
        )[0],
        403,
    )

    # Broker RP-initiated logout & verify ZERO persistence after logout!
    st, hdrs, _ = step(
        opener,
        jar,
        "POST",
        f"/realms/{realm_id}/broker/transient-oidc/logout",
        headers={"Origin": ORIGIN},
    )
    logout_loc = hdrs.get("Location") or ""
    check("RP-initiated broker logout redirects to upstream end_session_endpoint", st == 303 and logout_loc.startswith(f"{UPSTREAM_ISSUER}/logout?"), True)

    check("UserInfo rejects transient access_token immediately after logout", req("GET", f"{base}/userinfo", headers={"Authorization": f"Bearer {access_token}"})[0], 401)
    check(
        "Refresh grant rejects transient refresh_token after logout",
        req(
            "POST",
            f"{base}/token",
            {"grant_type": "refresh_token", "client_id": "partner-portal", "client_secret": rp_secret, "refresh_token": refresh_token},
            form=True,
        )[0],
        400,
    )
    st, intro_after = req(
        "POST",
        f"{base}/token/introspect",
        {"client_id": "partner-portal", "client_secret": rp_secret, "token": access_token},
        form=True,
    )
    check("Introspection reports active=False after logout", st == 200 and intro_after.get("active") is False, True)

    # Database zero-persistence assertions after logout
    check("user_sessions row removed on logout", sql(f"SELECT count(*) FROM user_sessions WHERE transient_subject='{transient_sub}';"), "0")
    check("oauth_tokens rows completely purged on transient logout", sql(f"SELECT count(*) FROM oauth_tokens WHERE transient_subject='{transient_sub}';"), "0")
    check("oauth_codes rows completely purged on transient logout", sql(f"SELECT count(*) FROM oauth_codes WHERE transient_subject='{transient_sub}';"), "0")
    check("transient_session_consents cascaded on logout", sql(f"SELECT count(*) FROM transient_session_consents WHERE realm_id='{realm_id}';"), "0")
    check("federation_oidc_sessions cascaded on logout", sql(f"SELECT count(*) FROM federation_oidc_sessions WHERE transient_subject='{transient_sub}';"), "0")
    check("users table still has only persistent alice", sql(f"SELECT count(*) FROM users WHERE tenant_id='{tenant_id}';"), "1")

    # Audit trail verification (login + logout recorded, no email or token leaked)
    check(
        "broker.transient_login audited",
        sql(f"SELECT count(*) FROM audit_events WHERE tenant_id='{tenant_id}' AND actor_id='{transient_sub}' AND action='broker.transient_login';"),
        "1",
    )
    check(
        "broker.transient_logout audited with idp_logout initiator",
        sql(f"SELECT count(*) FROM audit_events WHERE tenant_id='{tenant_id}' AND actor_id='{transient_sub}' AND action='broker.transient_logout' AND details->>'initiator'='idp_logout';"),
        "1",
    )
    audit_dump = sql(f"SELECT details::text FROM audit_events WHERE tenant_id='{tenant_id}' AND actor_id='{transient_sub}';")
    check("audit details contain no email or token secrets", "alice@corp.example" not in audit_dump and access_token not in audit_dump, True)

    # Realm policy requiring verified email fails closed for transient sessions!
    check(
        "enable verify_email realm authentication policy",
        req(
            "PUT",
            f"/v1/realms/{realm_id}/authentication-policy",
            {"otp": "conditional", "otp_roles": [], "verify_email": True, "terms_required": False, "reset_password_allowed": False},
            ADMIN,
        )[0],
        204,
    )
    opener2, jar2 = browser_opener()
    st, hdrs, _ = step(opener2, jar2, "GET", broker_start)
    st, hdrs, _ = step(opener2, jar2, "GET", hdrs.get("Location") or "")
    st, hdrs, _ = step(opener2, jar2, "GET", hdrs.get("Location") or "")
    st, _, body = step(opener2, jar2, "GET", hdrs.get("Location") or "")
    check("realm requiring verify_email denies transient session at /auth", st == 400 and "interaction_required" in body, True)

    out = ROOT / "evidence" / "KC-TRANSIENT-USERS"
    out.mkdir(parents=True, exist_ok=True)
    (out / "summary.json").write_text(
        json.dumps(
            {
                "task": "KC-TRANSIENT-USERS",
                "keycloak_feature": "TRANSIENT_USERS",
                "command": "python3 scripts/runtime_regression.py --transient-users",
                "checks_total": len(RESULTS),
                "passed": all(r["pass"] for r in RESULTS),
                "checks": RESULTS,
            },
            indent=2,
        )
        + "\n"
    )
    print(f"PASS: KC-TRANSIENT-USERS {len(RESULTS)}/{len(RESULTS)} checks")
finally:
    idp_server.shutdown()
