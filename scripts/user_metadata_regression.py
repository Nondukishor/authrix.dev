#!/usr/bin/env python3
"""GAP-USER-META: custom profile attributes (user_metadata, app_metadata) regression suite against
a disposable PostgreSQL cluster and the real identity-api binary.

Verifies:
1. Operator API CRUD, limits (depth, size, keys, unsafe keys, array len), audit events, and tenant isolation.
2. Account console self-service: user_metadata read/write, app_metadata omission, and 403 privilege escalation defense.
3. Delegated admin console: reading/writing metadata within reachable org, out-of-reach denial, and self-grant prevention.
4. Protocol mappers: mapping specific attribute or whole metadata object into OIDC claims, and reserved-claim protection.
5. Outbound webhook events: verifying user_metadata and app_metadata present in event.user.
6. SCIM deprovisioning: verifying user_metadata and app_metadata reset on tombstone.
"""
import base64
import hashlib
import hmac
import http.cookiejar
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

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "http://localhost:3000"


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_args, **_kwargs):
        return None


def b64u_decode(text: str) -> bytes:
    pad = "=" * ((4 - len(text) % 4) % 4)
    return base64.urlsafe_b64decode(text + pad)


def parse_jwt(token: str) -> tuple[dict, dict]:
    parts = token.split(".")
    assert len(parts) == 3, f"malformed JWT: {token}"
    header = json.loads(b64u_decode(parts[0]))
    claims = json.loads(b64u_decode(parts[1]))
    return header, claims


class WebhookReceiver:
    def __init__(self, cert, key):
        self.lock = threading.Lock()
        self.deliveries = []
        receiver = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                body = self.rfile.read(length)
                with receiver.lock:
                    receiver.deliveries.append(json.loads(body.decode("utf-8")))
                resp_data = b'{"allow": true}'
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(resp_data)))
                self.end_headers()
                self.wfile.write(resp_data)

            def log_message(self, *_args):
                pass

        self.port = free_port()
        self.server = ThreadingHTTPServer(("127.0.0.1", self.port), Handler)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(cert, key)
        self.server.socket = context.wrap_socket(self.server.socket, server_side=True)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def url(self):
        return f"https://localhost:{self.port}/webhook"


def main():
    pg_bin_env = os.environ.get("PG_BIN", "/Applications/Postgres.app/Contents/Versions/latest/bin")
    pg_bin = Path(pg_bin_env)
    assert pg_bin.exists(), f"PG_BIN {pg_bin} does not exist"

    pg_port, api_port = free_port(), free_port()
    admin_token = secrets.token_hex(32)

    with tempfile.TemporaryDirectory(prefix="identity-user-meta-") as tmp:
        tmp = Path(tmp)
        cert, key = tmp / "hook.crt", tmp / "hook.key"
        subprocess.run(
            [
                "openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost",
                "-addext", "basicConstraints=critical,CA:FALSE",
                "-keyout", key, "-out", cert,
            ],
            check=True,
            capture_output=True,
        )
        webhook_receiver = WebhookReceiver(cert, key)

        data = tmp / "pg"
        subprocess.run(
            [pg_bin / "initdb", "-D", data, "-U", "identity", "-A", "trust", "--no-locale"],
            check=True,
            stdout=subprocess.DEVNULL,
        )
        pg_ctl = [pg_bin / "pg_ctl", "-D", data]
        subprocess.run(
            pg_ctl + ["-l", str(tmp / "pg.log"), "-o", f"-p {pg_port} -k {tmp} -h 127.0.0.1", "-w", "start"],
            check=True,
            stdout=subprocess.DEVNULL,
        )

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
            "HOME": os.environ.get("HOME", ""),
        }

        log_file = (tmp / "api.log").open("a")
        api_proc = subprocess.Popen(
            [ROOT / "backend/target/debug/identity-api"],
            cwd=tmp,
            stdout=log_file,
            stderr=subprocess.STDOUT,
            env=env,
        )

        try:
            for _ in range(150):
                if api_proc.poll() is not None:
                    raise RuntimeError("API exited:\n" + (tmp / "api.log").read_text(errors="replace")[-3000:])
                try:
                    with urllib.request.urlopen(f"http://127.0.0.1:{api_port}/health", timeout=1):
                        break
                except OSError:
                    time.sleep(0.2)
            else:
                raise RuntimeError("API health timed out")

            base = f"http://127.0.0.1:{api_port}"
            admin_hdr = {"Authorization": f"Bearer {admin_token}"}

            def psql(statement: str) -> str:
                res = subprocess.run(
                    [
                        pg_bin / "psql",
                        "-h", "127.0.0.1",
                        "-p", str(pg_port),
                        "-U", "identity",
                        "-d", "postgres",
                        "-A", "-t",
                        "-v", "ON_ERROR_STOP=1",
                    ],
                    input=statement,
                    text=True,
                    capture_output=True,
                )
                assert res.returncode == 0, res.stderr
                return res.stdout.strip()

            def request(method: str, path: str, data=None, headers=None, opener=None):
                hdrs = dict(headers or {})
                body = None
                if data is not None:
                    hdrs["Content-Type"] = "application/json"
                    body = json.dumps(data).encode("utf-8")
                req = urllib.request.Request(base + path, data=body, headers=hdrs, method=method)
                op = opener or urllib.request.build_opener(NoRedirect)
                try:
                    resp = op.open(req, timeout=10)
                except urllib.error.HTTPError as err:
                    resp = err
                raw = resp.read().decode("utf-8", errors="replace")
                try:
                    parsed = json.loads(raw)
                except ValueError:
                    parsed = raw
                return resp.code, parsed, resp.headers

            # --------------------------------------------------------
            # 1. Setup Tenant, Realm, Client, Org, Users
            # --------------------------------------------------------
            code, tenant_res, _ = request("POST", "/v1/tenants", {"slug": f"meta-{uuid4().hex[:8]}"}, admin_hdr)
            assert code == 201, f"create tenant: {tenant_res}"
            tenant_id = tenant_res["id"]

            code, realm_res, _ = request("POST", "/v1/realms", {"tenant_id": tenant_id, "name": "prod"}, admin_hdr)
            assert code == 201, f"create realm: {realm_res}"
            realm_id = realm_res["id"]

            # Helper to create user
            def create_user(uname, email=None, pwd=None):
                c, r, _ = request("POST", "/v1/users", {
                    "tenant_id": tenant_id,
                    "realm_id": realm_id,
                    "username": uname,
                }, admin_hdr)
                assert c == 201, f"create user {uname}: {r}"
                u_id = r["id"]
                if pwd:
                    c, _, _ = request("POST", "/v1/credentials/password", {
                        "tenant_id": tenant_id,
                        "user_id": u_id,
                        "password": pwd,
                    }, admin_hdr)
                    assert c in (200, 204), f"set password for {uname}: {c}"
                if email:
                    psql(f"UPDATE users SET email='{email}', email_verified=true WHERE id='{u_id}'")
                return u_id

            # Create User 1
            user1_pwd = "User1Password123!"
            user1_id = create_user("user1", "user1@example.test", user1_pwd)

            # --------------------------------------------------------
            # 2. Operator API: Metadata validation, CRUD & limits
            # --------------------------------------------------------
            # GET initially empty
            code, meta, _ = request("GET", f"/v1/tenants/{tenant_id}/users/{user1_id}/metadata", None, admin_hdr)
            assert code == 200, f"get metadata: {meta}"
            assert meta["user_metadata"] == {}, meta
            assert meta["app_metadata"] == {}, meta

            # PUT valid metadata
            sample_user_meta = {"theme": "dark", "locale": "en-US", "ui": {"nav": "collapsed", "tags": [1, 2, 3]}}
            sample_app_meta = {"plan": "enterprise", "seats": 50, "features": {"sso": True, "custom_domain": True}}
            code, meta_upd, _ = request("PUT", f"/v1/tenants/{tenant_id}/users/{user1_id}/metadata", {
                "user_metadata": sample_user_meta,
                "app_metadata": sample_app_meta,
            }, admin_hdr)
            assert code == 200, f"put metadata: {meta_upd}"
            assert meta_upd["user_metadata"] == sample_user_meta
            assert meta_upd["app_metadata"] == sample_app_meta

            # Verify audit event emitted and values redacted
            audit = psql(f"SELECT action, details FROM audit_events WHERE tenant_id='{tenant_id}' AND resource_id='{user1_id}' AND action='user.metadata_updated' ORDER BY recorded_at DESC LIMIT 1")
            assert "user.metadata_updated" in audit
            assert "user_metadata" in audit and "app_metadata" in audit
            assert "dark" not in audit and "enterprise" not in audit, f"audit leaked values: {audit}"

            # Negatives: non-object
            for bad_val in [[], "string", 123, None]:
                code, err, _ = request("PUT", f"/v1/tenants/{tenant_id}/users/{user1_id}/metadata", {"user_metadata": bad_val}, admin_hdr)
                assert code == 400, f"expected 400 for {bad_val}, got {code}"

            # Negative: depth > 4
            deep = 1
            for _ in range(5):
                deep = {"k": deep}
            code, err, _ = request("PUT", f"/v1/tenants/{tenant_id}/users/{user1_id}/metadata", {"user_metadata": deep}, admin_hdr)
            assert code == 400, f"expected 400 for depth 5, got {code}"

            # Negative: size > 16 KiB
            large = {"big": "a" * (16 * 1024 + 10)}
            code, err, _ = request("PUT", f"/v1/tenants/{tenant_id}/users/{user1_id}/metadata", {"user_metadata": large}, admin_hdr)
            assert code == 400, f"expected 400 for >16 KiB, got {code}"

            # Negative: unsafe keys
            for bad_key in ["__proto__", "constructor", "prototype", "1number", "has space", "a/b", "$where"]:
                code, err, _ = request("PUT", f"/v1/tenants/{tenant_id}/users/{user1_id}/metadata", {"user_metadata": {bad_key: "val"}}, admin_hdr)
                assert code == 400, f"expected 400 for bad key {bad_key}, got {code}"

            # Negative: array length > 100
            code, err, _ = request("PUT", f"/v1/tenants/{tenant_id}/users/{user1_id}/metadata", {"user_metadata": {"list": list(range(101))}}, admin_hdr)
            assert code == 400, f"expected 400 for array >100, got {code}"

            # Negative: NUL character
            code, err, _ = request("PUT", f"/v1/tenants/{tenant_id}/users/{user1_id}/metadata", {"user_metadata": {"nul": "a\0b"}}, admin_hdr)
            assert code == 400, f"expected 400 for NUL, got {code}"

            # Negative: unknown fields in AdminUpdate
            code, err, _ = request("PUT", f"/v1/tenants/{tenant_id}/users/{user1_id}/metadata", {"user_metadata": {}, "extra_field": 123}, admin_hdr)
            assert code in (400, 422), f"expected 400/422 for unknown field, got {code}"

            # Negative: empty request
            code, err, _ = request("PUT", f"/v1/tenants/{tenant_id}/users/{user1_id}/metadata", {}, admin_hdr)
            assert code == 400, f"expected 400 for empty update, got {code}"

            # Negative: cross-tenant isolation
            code, fake_tenant, _ = request("POST", "/v1/tenants", {"slug": f"meta-other-{uuid4().hex[:8]}"}, admin_hdr)
            code, err, _ = request("GET", f"/v1/tenants/{fake_tenant['id']}/users/{user1_id}/metadata", None, admin_hdr)
            assert code == 404, f"expected 404 cross-tenant read, got {code}"
            code, err, _ = request("PUT", f"/v1/tenants/{fake_tenant['id']}/users/{user1_id}/metadata", {"user_metadata": {}}, admin_hdr)
            assert code == 404, f"expected 404 cross-tenant write, got {code}"

            print("PASS: operator API metadata CRUD, validation limits, redaction, and tenant isolation")

            # --------------------------------------------------------
            # 3. Account Console Self-Service & Privilege Escalation Defenses
            # --------------------------------------------------------
            def browser_login(uname, pwd, return_to):
                form_bytes = urllib.parse.urlencode({"username": uname, "password": pwd, "return_to": return_to}).encode()
                req = urllib.request.Request(
                    f"{base}/browser/login",
                    data=form_bytes,
                    headers={"Content-Type": "application/x-www-form-urlencoded", "Origin": ORIGIN},
                    method="POST",
                )
                try:
                    resp = urllib.request.build_opener(NoRedirect).open(req)
                except urllib.error.HTTPError as err:
                    resp = err
                assert resp.code == 303, f"login expected 303, got {resp.code}"
                cookies = resp.headers.get_all("Set-Cookie") or []
                for c in cookies:
                    if c.startswith("identity_session="):
                        return c.split(";")[0].split("=")[1]
                raise AssertionError(f"no identity_session cookie in {cookies}")

            user_sess = browser_login("user1", user1_pwd, f"/realms/{realm_id}/console/account")
            user_hdr = {"Cookie": f"identity_session={user_sess}", "Origin": ORIGIN}

            # GET account: must contain user_metadata, must NEVER contain app_metadata
            code, acct, _ = request("GET", f"/realms/{realm_id}/account-api", None, user_hdr)
            assert code == 200, f"get account: {acct}"
            assert "user_metadata" in acct, "user_metadata missing from account"
            assert acct["user_metadata"] == sample_user_meta
            assert "app_metadata" not in acct, f"SECURITY DEFECT: app_metadata exposed to self-service: {acct}"

            # Positive: update user_metadata via /account-api/metadata
            new_user_meta = {"theme": "light", "language": "en"}
            code, put_res, _ = request("PUT", f"/realms/{realm_id}/account-api/metadata", {"user_metadata": new_user_meta}, user_hdr)
            assert code == 200, f"update account metadata: {put_res}"
            assert put_res["user_metadata"] == new_user_meta

            # Positive: update profile with user_metadata via /account-api/profile
            profile_meta = {"theme": "solarized", "language": "bn"}
            code, _, _ = request("PUT", f"/realms/{realm_id}/account-api/profile", {
                "first_name": "Ada",
                "last_name": "Lovelace",
                "user_metadata": profile_meta,
            }, user_hdr)
            assert code == 204, f"update profile with user_metadata failed: {code}"

            # Verify audit event
            acct_audit = psql(f"SELECT action, details FROM audit_events WHERE tenant_id='{tenant_id}' AND action='account.metadata_updated' ORDER BY recorded_at DESC LIMIT 1")
            assert "account.metadata_updated" in acct_audit

            # Privilege Escalation Attack 1: User attempts to pass app_metadata to /account-api/metadata
            code, sec_err, _ = request("PUT", f"/realms/{realm_id}/account-api/metadata", {
                "user_metadata": {"theme": "dark"},
                "app_metadata": {"plan": "enterprise_bypass"},
            }, user_hdr)
            assert code == 403, f"SECURITY DEFECT: app_metadata accepted on /account-api/metadata, got {code}: {sec_err}"

            # Privilege Escalation Attack 2: User attempts to pass app_metadata to /account-api/profile
            code, sec_err, _ = request("PUT", f"/realms/{realm_id}/account-api/profile", {
                "first_name": "Hacker",
                "app_metadata": {"plan": "enterprise_bypass"},
            }, user_hdr)
            assert code == 403, f"SECURITY DEFECT: app_metadata accepted on /account-api/profile, got {code}: {sec_err}"

            # Verify app_metadata was untouched by attacks
            code, cur_meta, _ = request("GET", f"/v1/tenants/{tenant_id}/users/{user1_id}/metadata", None, admin_hdr)
            assert cur_meta["app_metadata"] == sample_app_meta, f"app_metadata altered: {cur_meta['app_metadata']}"

            print("PASS: account console self-service user_metadata access and 403 privilege-escalation defense")

            # --------------------------------------------------------
            # 4. Delegated Admin Console
            # --------------------------------------------------------
            # Create root org and child org
            code, org_res, _ = request("POST", "/v1/organizations", {"tenant_id": tenant_id, "name": "Engineering"}, admin_hdr)
            assert code == 201, f"create org: {code} {org_res}"
            org_id = org_res["id"]
            code, other_org_res, _ = request("POST", "/v1/organizations", {"tenant_id": tenant_id, "name": "Finance"}, admin_hdr)
            assert code == 201, f"create other org: {code} {other_org_res}"
            other_org_id = other_org_res["id"]

            # Add user1 to Engineering
            psql(f"INSERT INTO memberships (tenant_id, realm_id, organization_id, user_id, active) VALUES ('{tenant_id}', '{realm_id}', '{org_id}', '{user1_id}', true)")

            # Create delegated admin user
            admin_pwd = "AdminPassword123!"
            admin_user_id = create_user("delegated_admin", "admin@example.test", admin_pwd)
            psql(f"INSERT INTO memberships (tenant_id, realm_id, organization_id, user_id, active) VALUES ('{tenant_id}', '{realm_id}', '{org_id}', '{admin_user_id}', true)")

            # Grant admin:users:manage role
            code, role_res, _ = request("POST", "/v1/roles", {
                "tenant_id": tenant_id,
                "name": "org-user-admin",
                "permissions": ["admin:users:manage"],
            }, admin_hdr)
            assert code == 201, f"create role: {code} {role_res}"
            role_id = role_res["id"]
            psql(f"INSERT INTO role_assignments (tenant_id, realm_id, user_id, role_id, organization_id, scope) VALUES ('{tenant_id}', '{realm_id}', '{admin_user_id}', '{role_id}', '{org_id}', 'subtree')")

            # Delegated admin logs in
            admin_sess = browser_login("delegated_admin", admin_pwd, f"/realms/{realm_id}/console/admin")
            admin_user_hdr = {"Cookie": f"identity_session={admin_sess}", "Origin": ORIGIN}

            # Admin reads target user: should see both user_metadata and app_metadata
            code, admin_view, _ = request("GET", f"/realms/{realm_id}/admin-api/orgs/{org_id}/users/{user1_id}", None, admin_user_hdr)
            assert code == 200, f"admin user view: {admin_view}"
            assert "user_metadata" in admin_view
            assert "app_metadata" in admin_view
            assert admin_view["app_metadata"] == sample_app_meta

            # Admin updates target user's app_metadata
            admin_new_app = {"plan": "scale", "verified_by_admin": True}
            code, admin_upd_res, _ = request("PUT", f"/realms/{realm_id}/admin-api/orgs/{org_id}/users/{user1_id}/metadata", {
                "app_metadata": admin_new_app,
            }, admin_user_hdr)
            assert code == 200, f"admin metadata update: {admin_upd_res}"
            assert admin_upd_res["app_metadata"] == admin_new_app

            # Self-Grant Defense: Admin attempts to update their own metadata through admin console -> must fail!
            code, self_upd_err, _ = request("PUT", f"/realms/{realm_id}/admin-api/orgs/{org_id}/users/{admin_user_id}/metadata", {
                "app_metadata": {"superadmin": True},
            }, admin_user_hdr)
            assert code in (403, 404), f"SECURITY DEFECT: admin allowed to modify own metadata via admin API, got {code}: {self_upd_err}"

            # Out-of-reach Defense: Admin attempts to update user in Finance org (outside reach) -> 404
            user2_id = create_user("user2", "user2@example.test", "Password123!")
            psql(f"INSERT INTO memberships (tenant_id, realm_id, organization_id, user_id, active) VALUES ('{tenant_id}', '{realm_id}', '{other_org_id}', '{user2_id}', true)")
            code, out_err, _ = request("PUT", f"/realms/{realm_id}/admin-api/orgs/{org_id}/users/{user2_id}/metadata", {
                "app_metadata": {"plan": "hacked"},
            }, admin_user_hdr)
            assert code == 404, f"SECURITY DEFECT: out-of-reach user update allowed, got {code}"

            print("PASS: delegated admin console metadata access, self-grant rejection, and out-of-reach denial")

            # --------------------------------------------------------
            # 5. Protocol Mappers (OIDC ID Token & UserInfo claims)
            # --------------------------------------------------------
            # Update user1 metadata with known values for mapper test
            psql(f"UPDATE users SET user_metadata='{{\"ui_theme\": \"nord\", \"notifications\": {{\"email\": true}}}}'::jsonb, app_metadata='{{\"subscription\": \"platinum\", \"level\": 9}}'::jsonb WHERE id='{user1_id}'")

            # Create an OIDC client
            cb_uri = "https://client.example.test/callback"
            code, client_res, _ = request("POST", "/v1/clients", {
                "realm_id": realm_id,
                "client_id": "test-oidc-app",
                "redirect_uris": [cb_uri],
            }, admin_hdr)
            assert code == 201, f"create client: {client_res}"
            cid = client_res["id"]

            # Create Client Scope with metadata mappers
            code, scope_res, _ = request("POST", f"/v1/realms/{realm_id}/client-scopes", {
                "name": "custom_profile",
                "description": "Custom metadata scope",
                "protocol": "openid-connect",
            }, admin_hdr)
            assert code == 201, f"create client scope: {scope_res}"
            scope_id = scope_res["id"]

            # Add mappers:
            # 1. user_metadata attribute mapper: property "ui_theme" -> claim "theme_pref"
            code, m1, _ = request("POST", f"/v1/realms/{realm_id}/client-scopes/{scope_id}/mappers", {
                "name": "theme-mapper",
                "mapper_type": "user_metadata",
                "config": {"claim": "theme_pref", "property": "ui_theme", "id_token": True, "userinfo": True},
            }, admin_hdr)
            assert code == 201, f"mapper 1: {m1}"

            # 2. app_metadata attribute mapper: property "subscription" -> claim "tier"
            code, m2, _ = request("POST", f"/v1/realms/{realm_id}/client-scopes/{scope_id}/mappers", {
                "name": "tier-mapper",
                "mapper_type": "app_metadata",
                "config": {"claim": "tier", "property": "subscription", "id_token": True, "userinfo": True},
            }, admin_hdr)
            assert code == 201, f"mapper 2: {m2}"

            # 3. whole object mapper: user_metadata without property -> claim "all_user_meta"
            code, m3, _ = request("POST", f"/v1/realms/{realm_id}/client-scopes/{scope_id}/mappers", {
                "name": "all-meta-mapper",
                "mapper_type": "user_metadata",
                "config": {"claim": "all_user_meta", "id_token": True, "userinfo": True},
            }, admin_hdr)
            assert code == 201, f"mapper 3: {m3}"

            # Negative: Mapper cannot override reserved protocol claim 'sub'
            code, m_bad, _ = request("POST", f"/v1/realms/{realm_id}/client-scopes/{scope_id}/mappers", {
                "name": "bad-sub-mapper",
                "mapper_type": "app_metadata",
                "config": {"claim": "sub", "property": "subscription", "id_token": True, "userinfo": True},
            }, admin_hdr)
            assert code == 400, f"expected 400 for mapper targeting sub, got {code}"

            # Ensure openid scope exists and attach openid and custom_profile scopes to client
            openid_id = psql(f"SELECT id FROM client_scopes WHERE realm_id='{realm_id}' AND name='openid'")
            if not openid_id:
                code, s_res, _ = request("POST", f"/v1/realms/{realm_id}/client-scopes", {"name": "openid"}, admin_hdr)
                openid_id = s_res["id"]
            request("POST", f"/v1/realms/{realm_id}/clients/{cid}/scopes", {"scope_id": openid_id, "kind": "default"}, admin_hdr)
            request("POST", f"/v1/realms/{realm_id}/clients/{cid}/scopes", {"scope_id": scope_id, "kind": "default"}, admin_hdr)

            # Authorize & Token flow with user1
            code_verifier = secrets.token_urlsafe(40)
            code_challenge = base64.urlsafe_b64encode(hashlib.sha256(code_verifier.encode()).digest()).decode().rstrip("=")

            auth_params = urllib.parse.urlencode({
                "response_type": "code",
                "client_id": "test-oidc-app",
                "redirect_uri": cb_uri,
                "scope": "openid custom_profile",
                "code_challenge": code_challenge,
                "code_challenge_method": "S256",
                "state": secrets.token_urlsafe(24),
                "nonce": secrets.token_urlsafe(18),
            })
            code, _, hdrs = request("GET", f"/realms/{realm_id}/protocol/openid-connect/auth?{auth_params}", None, user_hdr)
            if code == 303 and "/browser/consent" in hdrs.get("Location", ""):
                c_code, c_page, _ = request("GET", hdrs["Location"], None, user_hdr)
                import re
                csrf = re.search(r"name='csrf' value='([^']+)'", c_page).group(1)
                form_bytes = urllib.parse.urlencode({"csrf": csrf, "decision": "approve"}).encode()
                c_req = urllib.request.Request(
                    f"{base}/browser/consent",
                    data=form_bytes,
                    headers={"Content-Type": "application/x-www-form-urlencoded", "Origin": ORIGIN, **user_hdr},
                    method="POST",
                )
                try:
                    urllib.request.build_opener(NoRedirect).open(c_req)
                except urllib.error.HTTPError:
                    pass
                code, _, hdrs = request("GET", f"/realms/{realm_id}/protocol/openid-connect/auth?{auth_params}", None, user_hdr)

            assert code in (302, 303), f"auth redirect: {code}"
            loc = hdrs.get("Location", "")
            auth_code = urllib.parse.parse_qs(urllib.parse.urlparse(loc).query)["code"][0]

            # Exchange token
            token_params = urllib.parse.urlencode({
                "grant_type": "authorization_code",
                "client_id": "test-oidc-app",
                "code": auth_code,
                "redirect_uri": cb_uri,
                "code_verifier": code_verifier,
            }).encode()
            token_req = urllib.request.Request(
                f"{base}/realms/{realm_id}/protocol/openid-connect/token",
                data=token_params,
                headers={"Content-Type": "application/x-www-form-urlencoded"},
                method="POST",
            )
            token_resp = urllib.request.urlopen(token_req)
            token_data = json.loads(token_resp.read().decode())
            id_token = token_data["id_token"]
            access_token = token_data["access_token"]

            # Inspect ID Token claims
            _, id_claims = parse_jwt(id_token)
            assert id_claims.get("theme_pref") == "nord", f"expected theme_pref=nord in ID token: {id_claims}"
            assert id_claims.get("tier") == "platinum", f"expected tier=platinum in ID token: {id_claims}"
            assert id_claims.get("all_user_meta") == {"ui_theme": "nord", "notifications": {"email": True}}, f"expected all_user_meta: {id_claims}"

            # Inspect UserInfo claims
            uinfo_req = urllib.request.Request(
                f"{base}/realms/{realm_id}/protocol/openid-connect/userinfo",
                headers={"Authorization": f"Bearer {access_token}"},
            )
            uinfo_resp = urllib.request.urlopen(uinfo_req)
            uinfo = json.loads(uinfo_resp.read().decode())
            assert uinfo.get("theme_pref") == "nord", f"expected theme_pref in UserInfo: {uinfo}"
            assert uinfo.get("tier") == "platinum", f"expected tier in UserInfo: {uinfo}"
            assert uinfo.get("all_user_meta") == {"ui_theme": "nord", "notifications": {"email": True}}, f"expected all_user_meta in UserInfo: {uinfo}"

            print("PASS: protocol mappers mapping user_metadata and app_metadata into ID token and UserInfo")

            # --------------------------------------------------------
            # 6. Webhooks / Hooks
            # --------------------------------------------------------
            # Grant admin:authentication:manage to admin user
            psql(f"INSERT INTO role_permissions (tenant_id, role_id, permission) VALUES ('{tenant_id}', '{role_id}', 'admin:authentication:manage') ON CONFLICT DO NOTHING")

            # Register post_login hook via buyer-api
            code, hook_res, _ = request("POST", f"/realms/{realm_id}/buyer-api/hooks", {
                "trigger": "post_login",
                "url": webhook_receiver.url(),
                "timeout_ms": 2000,
            }, admin_user_hdr)
            assert code == 201, f"register hook: {code} {hook_res}"

            # Trigger OAuth token exchange to fire post_login hook
            code_verifier2 = secrets.token_urlsafe(40)
            code_challenge2 = base64.urlsafe_b64encode(hashlib.sha256(code_verifier2.encode()).digest()).decode().rstrip("=")
            auth_params2 = urllib.parse.urlencode({
                "response_type": "code",
                "client_id": "test-oidc-app",
                "redirect_uri": cb_uri,
                "scope": "openid",
                "code_challenge": code_challenge2,
                "code_challenge_method": "S256",
                "state": secrets.token_urlsafe(24),
                "nonce": secrets.token_urlsafe(18),
            })
            code, _, hdrs = request("GET", f"/realms/{realm_id}/protocol/openid-connect/auth?{auth_params2}", None, user_hdr)
            loc = hdrs.get("Location", "")
            if code == 303 and "/browser/consent" in loc:
                c_code, c_page, _ = request("GET", loc, None, user_hdr)
                import re
                csrf = re.search(r"name='csrf' value='([^']+)'", c_page).group(1)
                form_bytes = urllib.parse.urlencode({"csrf": csrf, "decision": "approve"}).encode()
                c_req = urllib.request.Request(
                    f"{base}/browser/consent",
                    data=form_bytes,
                    headers={"Content-Type": "application/x-www-form-urlencoded", "Origin": ORIGIN, **user_hdr},
                    method="POST",
                )
                try:
                    urllib.request.build_opener(NoRedirect).open(c_req)
                except urllib.error.HTTPError:
                    pass
                code, _, hdrs = request("GET", f"/realms/{realm_id}/protocol/openid-connect/auth?{auth_params2}", None, user_hdr)
                loc = hdrs.get("Location", "")

            auth_code2 = urllib.parse.parse_qs(urllib.parse.urlparse(loc).query)["code"][0]

            token_params2 = urllib.parse.urlencode({
                "grant_type": "authorization_code",
                "client_id": "test-oidc-app",
                "code": auth_code2,
                "redirect_uri": cb_uri,
                "code_verifier": code_verifier2,
            }).encode()
            token_req2 = urllib.request.Request(
                f"{base}/realms/{realm_id}/protocol/openid-connect/token",
                data=token_params2,
                headers={"Content-Type": "application/x-www-form-urlencoded"},
                method="POST",
            )
            try:
                urllib.request.urlopen(token_req2)
            except urllib.error.HTTPError as err:
                print("TOKEN_REQ2 ERROR:", err.code, err.read().decode())
                print("HOOK AUDIT:\n", psql("SELECT action, details FROM audit_events WHERE action LIKE 'hook.%' ORDER BY recorded_at DESC LIMIT 5"))
                print("SERVER LOGS:\n", (tmp / "api.log").read_text()[-1500:])
                raise

            # Wait for webhook delivery
            time.sleep(0.5)
            with webhook_receiver.lock:
                assert len(webhook_receiver.deliveries) > 0, "no webhook deliveries received"
                last_delivery = webhook_receiver.deliveries[-1]
                assert "event" in last_delivery and "user" in last_delivery["event"], last_delivery
                hook_user = last_delivery["event"]["user"]
                assert hook_user["user_metadata"] == {"ui_theme": "nord", "notifications": {"email": True}}, hook_user
                assert hook_user["app_metadata"] == {"subscription": "platinum", "level": 9}, hook_user

            print("PASS: webhook hooks deliver user_metadata and app_metadata in event.user")

            # --------------------------------------------------------
            # 7. SCIM Deprovisioning Tombstone
            # --------------------------------------------------------
            # Create a user to test SCIM tombstone
            victim_id = create_user("scim_victim", "victim@example.test", "Password123!")
            psql(f"UPDATE users SET user_metadata='{{\"active\": true}}'::jsonb, app_metadata='{{\"licensed\": true}}'::jsonb WHERE id='{victim_id}'")

            # Deprovision with SCIM DELETE
            scim_hdrs = {"Authorization": f"Bearer {admin_token}", "Accept": "application/scim+json"}
            code, _, _ = request("DELETE", f"/realms/{realm_id}/scim/v2/Users/{victim_id}", None, scim_hdrs)
            assert code in (200, 204), f"scim delete: {code}"

            # Verify tombstoned user metadata is empty object
            row = psql(f"SELECT user_metadata, app_metadata FROM users WHERE id='{victim_id}'")
            assert row == "{}|{}", f"expected empty metadata on tombstone, got {row}"

            print("PASS: SCIM tombstone resets user_metadata and app_metadata to empty objects")

            print("\nALL GAP-USER-META CHECKS PASSED.")

        finally:
            api_proc.terminate()
            api_proc.wait(timeout=5)
            subprocess.run(pg_ctl + ["-m", "immediate", "stop"], stdout=subprocess.DEVNULL)


if __name__ == "__main__":
    main()
