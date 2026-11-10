#!/usr/bin/env python3
"""GAP-SOCIAL: preset social connections against a disposable PostgreSQL cluster, the real API
binary and one local HTTPS mock that plays Google, Microsoft, Apple, LinkedIn (OIDC) and GitHub,
Facebook (OAuth 2.0). No real provider or account is contacted.

Requires PG_BIN, a built `backend/target/debug/identity-api`, and PyJWT + cryptography (use the
project .venv). Never prints secrets, codes or tokens.
"""
import base64
import hashlib
import json
import os
from pathlib import Path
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
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from uuid import uuid4

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec, rsa

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "http://localhost:3000"
CALLBACK = "https://app.example/cb"
MS_TENANT = "6f2c1d7e-3b4a-4c5d-8e9f-0a1b2c3d4e5f"
OIDC_PATHS = {"google": "/google", "microsoft": f"/microsoft/{MS_TENANT}/v2.0", "apple": "/apple",
              "linkedin": "/linkedin/oauth"}
TOKEN_AUTH = {"google": "basic", "microsoft": "basic", "linkedin": "post", "apple": "apple_jwt",
              "github": "post", "facebook": "post"}


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def b64(data):
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_args, **_kwargs):
        return None


HTTP = urllib.request.build_opener(NoRedirect)


class Mock:
    def __init__(self, cert, key):
        self.port = free_port()
        self.origin = f"https://localhost:{self.port}"
        self.rsa = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        self.apple_key = ec.generate_private_key(ec.SECP256R1())
        self.clients = {}  # preset -> (client_id, secret)
        self.codes = {}
        self.tokens = {}
        self.events = []
        self.overrides = {}
        self.lock = threading.Lock()
        mock = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                mock.get(self)

            def do_POST(self):
                body = self.rfile.read(int(self.headers.get("Content-Length", "0"))).decode()
                mock.post(self, dict(urllib.parse.parse_qsl(body)))

            def log_message(self, *_args):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", self.port), Handler)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(cert, key)
        self.server.socket = context.wrap_socket(self.server.socket, server_side=True)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def issuer(self, preset):
        return self.origin + OIDC_PATHS[preset]

    def apple_pem(self):
        return self.apple_key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                            serialization.NoEncryption()).decode()

    def jwk(self):
        numbers = self.rsa.public_key().public_numbers()
        return {"kty": "RSA", "kid": "mock-1", "use": "sig", "alg": "RS256",
                "n": b64(numbers.n.to_bytes(256, "big")), "e": b64(numbers.e.to_bytes(3, "big"))}

    @staticmethod
    def reply(handler, status, body):
        data = json.dumps(body).encode()
        handler.send_response(status)
        handler.send_header("Content-Type", "application/json")
        handler.send_header("Content-Length", str(len(data)))
        handler.end_headers()
        handler.wfile.write(data)

    def get(self, handler):
        path = urllib.parse.urlsplit(handler.path).path
        for preset, base in OIDC_PATHS.items():
            if path == base + "/.well-known/openid-configuration":
                issuer = self.overrides.get("discovery_issuer", self.issuer(preset))
                return self.reply(handler, 200, {
                    "issuer": issuer, "authorization_endpoint": self.issuer(preset) + "/authorize",
                    "token_endpoint": self.issuer(preset) + "/token", "jwks_uri": self.issuer(preset) + "/jwks"})
            if path == base + "/jwks":
                return self.reply(handler, 200, {"keys": [self.jwk()]})
        if path in ("/github/user", "/facebook/v19.0/me"):
            preset = path.split("/")[1]
            token = handler.headers.get("Authorization", "").removeprefix("Bearer ")
            profile = self.tokens.get(token)
            if not profile or profile[0] != preset:
                return self.reply(handler, 401, {"error": "invalid_token"})
            if preset == "github" and handler.headers.get("User-Agent") is None:
                return self.reply(handler, 403, {"error": "user agent required"})
            return self.reply(handler, 200, profile[1])
        self.reply(handler, 404, {})

    def client_auth(self, handler, preset, form):
        client_id, secret = self.clients[preset]
        mode = TOKEN_AUTH[preset]
        if mode == "basic":
            header = handler.headers.get("Authorization", "")
            expected = "Basic " + base64.b64encode(f"{client_id}:{secret}".encode()).decode()
            return header == expected and "client_secret" not in form
        if mode == "post":
            return form.get("client_id") == client_id and form.get("client_secret") == secret
        try:
            claims = jwt.decode(form.get("client_secret", ""), self.apple_key.public_key(), algorithms=["ES256"],
                                audience=self.issuer("apple"))
            header = jwt.get_unverified_header(form["client_secret"])
        except jwt.PyJWTError:
            return False
        return (form.get("client_id") == client_id and claims["iss"] == "TEAM123456" and claims["sub"] == client_id
                and header.get("kid") == "KEY1234567" and claims["exp"] - claims["iat"] <= 600)

    def post(self, handler, form):
        path = urllib.parse.urlsplit(handler.path).path
        preset = next((p for p, base in {**OIDC_PATHS, "github": "/github/login/oauth/access_token",
                                         "facebook": "/facebook/v19.0/oauth/access_token"}.items()
                       if path in (base + "/token", base)), None)
        if preset is None:
            return self.reply(handler, 404, {})
        with self.lock:
            grant = self.codes.pop(form.get("code"), None)
        event = {"preset": preset, "client_auth": self.client_auth(handler, preset, form), "form_keys": sorted(form)}
        self.events.append(event)
        if not event["client_auth"]:
            return self.reply(handler, 401, {"error": "invalid_client"})
        if (grant is None or grant["preset"] != preset or form.get("redirect_uri") != grant["redirect_uri"]
                or form.get("grant_type") != "authorization_code"):
            return self.reply(handler, 400, {"error": "invalid_grant"})
        if b64(hashlib.sha256(form.get("code_verifier", "").encode()).digest()) != grant["code_challenge"]:
            return self.reply(handler, 400, {"error": "invalid_grant", "error_description": "PKCE"})
        event["pkce_ok"] = True
        if preset in OIDC_PATHS:
            now = int(time.time())
            claims = {"iss": self.issuer(preset), "aud": grant["client_id"], "sub": grant["subject"], "iat": now,
                      "exp": now + 300, "nonce": grant["nonce"], "email": grant.get("email"),
                      **grant.get("claims", {})}
            token = jwt.encode(claims, self.rsa, algorithm="RS256", headers={"kid": "mock-1"})
            return self.reply(handler, 200, {"access_token": secrets.token_hex(16), "token_type": "Bearer",
                                             "id_token": token})
        if grant.get("github_error"):
            return self.reply(handler, 200, {"error": "bad_verification_code"})
        access = secrets.token_hex(20)
        self.tokens[access] = (preset, grant["profile"])
        return self.reply(handler, 200, {"access_token": access, "token_type": "bearer"})

    def authorize(self, location, preset, **grant):
        """Plays the user approving at the provider; returns the code and the request it saw."""
        url = urllib.parse.urlsplit(location)
        params = dict(urllib.parse.parse_qsl(url.query))
        code = secrets.token_urlsafe(24)
        with self.lock:
            self.codes[code] = {"preset": preset, "client_id": params["client_id"],
                                "redirect_uri": params["redirect_uri"], "code_challenge": params["code_challenge"],
                                "nonce": params.get("nonce"), **grant}
        return code, url, params


def main():
    pg_bin = Path(os.environ["PG_BIN"])
    pg_port, api_port = free_port(), free_port()
    admin_token = secrets.token_hex(32)
    with tempfile.TemporaryDirectory(prefix="identity-social-") as tmp:
        tmp = Path(tmp)
        cert, key = tmp / "mock.crt", tmp / "mock.key"
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                        "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost",
                        # OpenSSL 3 marks self-signed certificates CA:TRUE, which rustls refuses as a server certificate.
                        "-addext", "basicConstraints=critical,CA:FALSE",
                        "-keyout", key, "-out", cert], check=True, capture_output=True)
        mock = Mock(cert, key)
        data = tmp / "pg"
        subprocess.run([pg_bin / "initdb", "-D", data, "-U", "identity", "-A", "trust", "--no-locale"],
                       check=True, stdout=subprocess.DEVNULL)
        pg_ctl = [pg_bin / "pg_ctl", "-D", data]
        subprocess.run(pg_ctl + ["-l", str(tmp / "pg.log"), "-o", f"-p {pg_port} -k {tmp} -h 127.0.0.1",
                                 "-w", "start"], check=True, stdout=subprocess.DEVNULL)
        env = {
            "PATH": os.environ["PATH"],
            "DATABASE_URL": f"postgresql://identity@127.0.0.1:{pg_port}/postgres",
            "LISTEN_ADDR": f"127.0.0.1:{api_port}",
            "ADMIN_API_TOKEN": admin_token,
            "OIDC_ISSUER_BASE": "https://identity.example.test",
            "BROWSER_ORIGIN": ORIGIN,
            "ALLOW_INSECURE_BROWSER_COOKIES": "true",
            "OIDC_KEY_ENCRYPTION_KEY_HEX": secrets.token_hex(32),
            "MFA_ENCRYPTION_KEY_HEX": secrets.token_hex(32),
            "FEDERATION_ALLOW_PRIVATE_HOSTS": "localhost",
            "FEDERATION_CA_FILE": str(cert),
            "FEDERATION_SOCIAL_TEST_ORIGIN": mock.origin,
        }
        process = None

        def start(extra=None):
            nonlocal process
            log = (tmp / "api.log").open("a")
            process = subprocess.Popen([ROOT / "backend/target/debug/identity-api"], cwd=tmp, stdout=log,
                                       stderr=subprocess.STDOUT, env={**env, **(extra or {})})
            for _ in range(150):
                if process.poll() is not None:
                    raise RuntimeError("API exited:\n" + (tmp / "api.log").read_text(errors="replace")[-3000:])
                try:
                    with urllib.request.urlopen(f"http://127.0.0.1:{api_port}/health", timeout=1):
                        return
                except OSError:
                    time.sleep(0.2)
            raise RuntimeError("API health timed out")

        def stop():
            if process is not None:
                process.terminate()
                process.wait(timeout=10)

        try:
            start()
            exercise(tmp, pg_bin, pg_port, f"http://127.0.0.1:{api_port}", admin_token, mock, start, stop)
        finally:
            stop()
            mock.server.shutdown()
            subprocess.run(pg_ctl + ["-m", "fast", "-w", "stop"], check=True, stdout=subprocess.DEVNULL)


def exercise(tmp, pg_bin, pg_port, base, admin_token, mock, start, stop):
    admin = {"Authorization": f"Bearer {admin_token}"}

    def sql(statement):
        result = subprocess.run([pg_bin / "psql", "-XAtq", "-h", str(tmp), "-p", str(pg_port), "-U", "identity",
                                 "-d", "postgres", "-v", "ON_ERROR_STOP=1"],
                                input=statement, text=True, capture_output=True)
        assert result.returncode == 0, result.stderr
        return result.stdout.strip()

    def call(method, path, data=None, headers=None):
        headers = dict(headers or {})
        body = None
        if data is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(data).encode()
        request = urllib.request.Request(base + path, data=body, headers=headers, method=method)
        try:
            response = HTTP.open(request, timeout=20)
        except urllib.error.HTTPError as error:
            response = error
        raw = response.read().decode()
        try:
            parsed = json.loads(raw)
        except ValueError:
            parsed = raw
        return response.code, parsed, response.headers

    def expect(response, status, label):
        assert response[0] == status, f"{label}: expected {status}, got {response[0]} {str(response[1])[:300]}"
        return response[1]

    tenant = expect(call("POST", "/v1/tenants", {"slug": "so-" + uuid4().hex[:8]}, admin), 201, "tenant")["id"]
    realm = expect(call("POST", "/v1/realms", {"tenant_id": tenant, "name": "so"}, admin), 201, "realm")["id"]
    app = expect(call("POST", "/v1/clients", {"realm_id": realm, "client_id": "social-app", "redirect_uris": [CALLBACK]},
                      admin), 201, "client")
    owner, org, role = (str(uuid4()) for _ in range(3))
    owner_session = secrets.token_hex(48)
    sql(f"""
        INSERT INTO users(id,tenant_id,username) VALUES ('{owner}','{tenant}','owner');
        INSERT INTO organizations(id,tenant_id,name) VALUES ('{org}','{tenant}','Root');
        INSERT INTO memberships(tenant_id,user_id,organization_id) VALUES ('{tenant}','{owner}','{org}');
        INSERT INTO roles(id,tenant_id,name,workspace_operator) VALUES ('{role}','{tenant}','Workspace owner',true);
        INSERT INTO role_permissions(tenant_id,role_id,permission) VALUES ('{tenant}','{role}','admin:authentication:manage');
        INSERT INTO role_assignments(tenant_id,role_id,user_id,organization_id,scope) VALUES ('{tenant}','{role}','{owner}','{org}','subtree');
        INSERT INTO user_sessions(tenant_id,user_id,token_hash,expires_at) VALUES
          ('{tenant}','{owner}',decode('{hashlib.sha256(owner_session.encode()).hexdigest()}','hex'),now()+interval '1 hour');
    """)
    owner_headers = {"Cookie": f"identity_session={owner_session}", "Origin": ORIGIN}

    def connections(method, path="", data=None):
        return call(method, f"/realms/{realm}/buyer-api/connections{path}", data, owner_headers)

    # ------------------------------------------------------------ preset configuration
    for bad, status in [
        ({"alias": "ms", "display_name": "MS", "preset": "microsoft", "client_id": "ms-client"}, 400),
        ({"alias": "ms", "display_name": "MS", "preset": "microsoft", "client_id": "ms-client", "microsoft_tenant": "common"}, 400),
        ({"alias": "g", "display_name": "G", "preset": "google", "client_id": "g", "issuer": "https://evil.example"}, 400),
        ({"alias": "gg", "display_name": "G", "preset": "google", "client_id": "g", "apple_team_id": "TEAM123456"}, 400),
        ({"alias": "ap", "display_name": "A", "preset": "apple", "client_id": "a", "apple_team_id": "team",
          "apple_key_id": "KEY1234567"}, 400),
        ({"alias": "tw", "display_name": "T", "preset": "twitter", "client_id": "t"}, 422),
        ({"alias": "custom", "display_name": "C", "client_id": "c"}, 400),
    ]:
        assert connections("POST", data=bad)[0] == status, bad
    ids = {}
    for preset in ("google", "microsoft", "apple", "linkedin", "github", "facebook"):
        body = {"alias": preset, "display_name": preset.title(), "preset": preset, "client_id": f"{preset}-client"}
        if preset == "microsoft":
            body["microsoft_tenant"] = MS_TENANT
        if preset == "apple":
            body.update(apple_team_id="TEAM123456", apple_key_id="KEY1234567")
        created = expect(connections("POST", data=body), 201, f"create {preset}")
        assert created["preset"] == preset and not created["enabled"]
        ids[preset] = created["id"]
        secret = mock.apple_pem() if preset == "apple" else secrets.token_urlsafe(24)
        mock.clients[preset] = (f"{preset}-client", secret)
        if preset == "apple":
            assert connections("PUT", f"/{ids[preset]}/secret", {"client_secret": "x" * 40})[0] == 400, "apple key must be PEM"
        expect(connections("PUT", f"/{ids[preset]}/secret", {"client_secret": secret}), 204, f"secret {preset}")
        assert connections("PATCH", f"/{ids[preset]}", {"enabled": True})[0] == 400, "enable needs validation"
        expect(connections("POST", f"/{ids[preset]}/validate"), 204, f"validate {preset}")
        expect(connections("PUT", f"/{ids[preset]}/applications", {"application_ids": [app["id"]]}), 204, "assign")
        assert connections("PATCH", f"/{ids[preset]}", {"enabled": True})[0] in (200, 204), f"enable {preset}"
    listed = {c["alias"]: c for c in expect(connections("GET"), 200, "list")}
    assert listed["microsoft"]["issuer"] == f"https://login.microsoftonline.com/{MS_TENANT}/v2.0"
    assert listed["google"]["issuer"] == "https://accounts.google.com" and listed["github"]["issuer"] == "https://github.com"
    assert all(c["enabled"] and c["validated"] for c in listed.values())
    assert "client_secret" not in json.dumps(listed)
    assert sql(f"SELECT string_agg(protocol, ',' ORDER BY alias) FROM external_identity_providers WHERE realm_id='{realm}';") \
        == "oidc,oauth2,oauth2,oidc,oidc,oidc"
    mock.overrides["discovery_issuer"] = "https://evil.example/google"
    assert connections("POST", f"/{ids['google']}/validate")[0] == 400, "discovery issuer must match exactly"
    mock.overrides.clear()
    print("PASS: presets fix issuers (Microsoft needs an exact tenant, Apple needs IDs and an ES256 key), OAuth 2.0 presets are stored as oauth2, OIDC presets need matching discovery, and secrets are never listed")

    # ------------------------------------------------------------ helpers for a browser login
    def auth_url():
        challenge = b64(hashlib.sha256(secrets.token_urlsafe(32).encode()).digest())
        return f"/realms/{realm}/protocol/openid-connect/auth?" + urllib.parse.urlencode({
            "client_id": "social-app", "redirect_uri": CALLBACK, "response_type": "code", "scope": "openid",
            "code_challenge": challenge, "code_challenge_method": "S256", "state": "s"})

    def begin(preset):
        response = call("GET", f"/realms/{realm}/broker/{preset}/login?" + urllib.parse.urlencode({"return_to": auth_url()}))
        assert response[0] in (302, 303), (preset, response[0], response[1])
        cookie = response[2]["Set-Cookie"].split(";", 1)[0]
        return response[2]["Location"], cookie

    def callback(preset, code, state, cookie):
        headers = {"Cookie": cookie} if cookie else {}
        query = urllib.parse.urlencode({"code": code, "state": state})
        return call("GET", f"/realms/{realm}/broker/{preset}/endpoint?{query}", headers=headers)

    def cookies(response):
        return {line.split("=", 1)[0] for line in response[2].get_all("Set-Cookie") or [] if "=;" not in line}

    # ------------------------------------------------------------ authorization requests
    for preset in ("google", "microsoft", "apple", "linkedin", "github", "facebook"):
        location, _ = begin(preset)
        url = urllib.parse.urlsplit(location)
        params = dict(urllib.parse.parse_qsl(url.query))
        expected_base = {"github": mock.origin + "/github/login/oauth/authorize",
                         "facebook": mock.origin + "/facebook/v19.0/dialog/oauth"}.get(preset) or mock.issuer(preset) + "/authorize"
        assert f"{url.scheme}://{url.netloc}{url.path}" == expected_base, (preset, location)
        assert params["client_id"] == f"{preset}-client" and params["code_challenge_method"] == "S256"
        assert len(params["state"]) >= 43 and len(params["code_challenge"]) == 43
        assert ("nonce" in params) == (preset in OIDC_PATHS), preset
        assert params["redirect_uri"].endswith(f"/realms/{realm}/broker/{preset}/endpoint")
        assert params["scope"] == {"apple": "openid", "github": "read:user user:email",
                                   "facebook": "public_profile email"}.get(preset, "openid profile email")
        assert (params.get("response_mode") == "query") == (preset == "apple")
    print("PASS: every preset sends state and PKCE S256 to its fixed authorize endpoint; OIDC presets add a nonce; Apple uses query response mode")

    # ------------------------------------------------------------ OIDC presets: no auto-link, explicit link, negatives
    sql(f"INSERT INTO users(tenant_id,username,email,email_verified) VALUES ('{tenant}','victim','victim@example.test',true);")
    victim = sql(f"SELECT id FROM users WHERE tenant_id='{tenant}' AND username='victim';")
    for preset in OIDC_PATHS:
        location, cookie = begin(preset)
        code, _, params = mock.authorize(location, preset, subject=f"{preset}-sub-1", email="victim@example.test")
        response = callback(preset, code, params["state"], cookie)
        assert response[0] in (302, 303) and response[2]["Location"].startswith("/browser/first-broker-login"), (preset, response[0])
        assert "identity_session" not in cookies(response), "an email match never signs in"
        event = mock.events[-1]
        assert event["preset"] == preset and event["client_auth"] and event.get("pkce_ok")
    assert sql(f"SELECT count(*) FROM external_identity_links WHERE tenant_id='{tenant}';") == "0"
    for preset in OIDC_PATHS:
        expect(call("POST", "/v1/identity-links", {"realm_id": realm, "alias": preset, "tenant_id": tenant, "user_id": victim,
                                                    "issuer": listed[preset]["issuer"],
                                                    "external_sub": f"{preset}-sub-1"}, admin), 201, f"link {preset}")
        location, cookie = begin(preset)
        code, _, params = mock.authorize(location, preset, subject=f"{preset}-sub-1")
        response = callback(preset, code, params["state"], cookie)
        assert response[0] in (302, 303) and "identity_session" in cookies(response), preset
        assert response[2]["Location"].startswith(f"/realms/{realm}/protocol/openid-connect/auth?")
    location, cookie = begin("google")
    code, _, params = mock.authorize(location, "google", subject="google-sub-1")
    assert callback("google", code, params["state"], None)[0] == 401, "browser binding cookie required"
    assert callback("google", code, "x" * 43, cookie)[0] == 401, "unknown state"
    response = callback("google", code, params["state"], cookie)
    assert "identity_session" in cookies(response)
    assert callback("google", code, params["state"], cookie)[0] == 401, "state is single use"
    for label, grant in [("nonce", {"nonce": "wrong-nonce"}), ("issuer", {"claims": {"iss": "https://evil.example"}}),
                         ("audience", {"claims": {"aud": "someone-else"}}), ("expiry", {"claims": {"exp": int(time.time()) - 3600}})]:
        location, cookie = begin("google")
        code, _, params = mock.authorize(location, "google", subject="google-sub-1", **grant)
        response = callback("google", code, params["state"], cookie)
        assert response[0] in (400, 401) and "identity_session" not in cookies(response), label
    location, cookie = begin("microsoft")
    code, _, params = mock.authorize(location, "microsoft", subject="microsoft-sub-1",
                                     claims={"iss": mock.issuer("microsoft").replace(MS_TENANT, "00000000-0000-0000-0000-000000000000")})
    assert callback("microsoft", code, params["state"], cookie)[0] == 401, "a token from another Entra tenant is refused"
    apple_events = [e for e in mock.events if e["preset"] == "apple"]
    assert apple_events and all(e["client_auth"] for e in apple_events), "Apple client secret is an ES256 JWT"
    print("PASS: OIDC presets validate state, browser binding, nonce, issuer (including the Entra tenant), audience and expiry; an email match only reaches first broker login; explicit links sign in")

    # ------------------------------------------------------------ OAuth 2.0 presets
    profiles = {"github": {"id": 4242, "login": "octo", "email": "victim@example.test", "name": "Octo"},
                "facebook": {"id": "10158", "first_name": "Ada", "last_name": "L", "email": "victim@example.test"}}
    subjects = {"github": "4242", "facebook": "10158"}
    for preset in ("github", "facebook"):
        location, cookie = begin(preset)
        code, _, params = mock.authorize(location, preset, profile=profiles[preset])
        response = callback(preset, code, params["state"], cookie)
        assert response[2]["Location"].startswith("/browser/first-broker-login") and "identity_session" not in cookies(response)
        event = mock.events[-1]
        assert event["client_auth"] and event.get("pkce_ok") and "code_verifier" in event["form_keys"]
        hint = sql(f"SELECT external_sub||'|'||issuer||'|'||protocol FROM federation_first_logins WHERE provider_id='{ids[preset]}' ORDER BY expires_at DESC LIMIT 1;")
        assert hint == f"{subjects[preset]}|{listed[preset]['issuer']}|oauth2", hint
        expect(call("POST", "/v1/identity-links", {"realm_id": realm, "alias": preset, "tenant_id": tenant, "user_id": victim,
                                                    "issuer": listed[preset]["issuer"], "external_sub": subjects[preset]}, admin),
               201, f"link {preset}")
        location, cookie = begin(preset)
        code, _, params = mock.authorize(location, preset, profile=profiles[preset])
        response = callback(preset, code, params["state"], cookie)
        assert "identity_session" in cookies(response), preset
    renamed = {**profiles["github"], "login": "someone-else", "email": "other@example.test"}
    location, cookie = begin("github")
    code, _, params = mock.authorize(location, "github", profile=renamed)
    assert "identity_session" in cookies(callback("github", code, params["state"], cookie)), "the numeric ID identifies the account"
    location, cookie = begin("github")
    code, _, params = mock.authorize(location, "github", profile={**profiles["github"], "id": 9999})
    assert "identity_session" not in cookies(callback("github", code, params["state"], cookie)), "same login name, other account"
    location, cookie = begin("github")
    code, _, params = mock.authorize(location, "github", profile=profiles["github"], github_error=True)
    assert callback("github", code, params["state"], cookie)[0] == 401, "token errors reported with 200 are refused"
    location, cookie = begin("github")
    code, _, params = mock.authorize(location, "github", profile={"id": "4242", "login": "octo"})
    assert callback("github", code, params["state"], cookie)[0] == 400, "non-numeric IDs are refused"
    location, cookie = begin("facebook")
    code, _, params = mock.authorize(location, "facebook", profile=profiles["facebook"])
    assert callback("facebook", code, params["state"], None)[0] == 401, "browser binding cookie required"
    print("PASS: GitHub and Facebook use pinned token and profile endpoints with state, PKCE and client authentication; the stable numeric ID is the subject; email never links; malformed answers are refused")

    # first broker login for an OAuth 2.0 identity: proof by password links it, then signs in
    member_password = "Member-password-" + secrets.token_hex(6)
    member = expect(call("POST", "/v1/users", {"tenant_id": tenant, "username": "member"}, admin), 201, "member")["id"]
    expect(call("POST", "/v1/credentials/password", {"tenant_id": tenant, "user_id": member, "password": member_password},
                admin), 204, "member password")
    location, cookie = begin("github")
    code, _, params = mock.authorize(location, "github", profile={"id": 7777, "login": "member-gh"})
    response = callback("github", code, params["state"], cookie)
    pending = next(line.split(";", 1)[0] for line in response[2].get_all("Set-Cookie") if line.startswith("identity_first_login="))
    request = urllib.request.Request(base + "/browser/first-broker-login",
                                     urllib.parse.urlencode({"op": "link", "username": "member", "password": member_password}).encode(),
                                     {"Cookie": pending, "Origin": ORIGIN, "Content-Type": "application/x-www-form-urlencoded"},
                                     method="POST")
    try:
        linked = HTTP.open(request, timeout=20)
    except urllib.error.HTTPError as error:
        linked = error
    assert linked.code in (302, 303) and any(line.startswith("identity_session=") for line in linked.headers.get_all("Set-Cookie")), linked.code
    assert sql(f"SELECT user_id FROM external_identity_links WHERE provider_id='{ids['github']}' AND external_sub='7777';") == member
    print("PASS: an unlinked GitHub identity is linked only after proof of the local account's password, then signs in")

    # ------------------------------------------------------------ test origin gate
    stop()
    start({"FEDERATION_ALLOW_PRIVATE_HOSTS": "other.test"})
    response = call("GET", f"/realms/{realm}/broker/google/login?" + urllib.parse.urlencode({"return_to": auth_url()}))
    assert response[0] == 503, "the test origin is refused unless its host is an allowed private host"
    print("PASS: the social test origin only takes effect for hosts the deployment explicitly allows")


if __name__ == "__main__":
    main()
