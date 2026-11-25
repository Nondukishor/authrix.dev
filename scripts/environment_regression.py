#!/usr/bin/env python3
"""Run buyer environment API checks in a temporary local PostgreSQL cluster."""
import argparse
import base64
import binascii
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import secrets
import socket
import ssl
import subprocess
import struct
import tempfile
import threading
import time
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener, urlopen
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]


def png_chunk(kind, data):
    payload = kind + data
    return struct.pack(">I", len(data)) + payload + struct.pack(">I", binascii.crc32(payload) & 0xffffffff)


def test_png(width=1, height=1):
    header = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    row = b"\x00" + b"\x20\x80\xc0\xff" * width
    pixels = zlib.compress(row * height)
    return b"\x89PNG\r\n\x1a\n" + png_chunk(b"IHDR", header) + png_chunk(b"IDAT", pixels) + png_chunk(b"IEND", b"")


def port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def run(web):
    pg_bin = Path(os.environ["PG_BIN"])
    pg_port, api_port, https_port, web_port = port(), port(), port(), port()
    admin_token = secrets.token_hex(32)
    https_origin = f"https://127.0.0.1:{https_port}"
    web_origin = f"http://127.0.0.1:{web_port}"
    with tempfile.TemporaryDirectory(prefix="identity-environments-") as tmp:
        cert, key = Path(tmp) / "provider.crt", Path(tmp) / "provider.key"
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                        "-days", "1", "-subj", "/CN=localhost",
                        "-addext", "subjectAltName=DNS:localhost",
                        # OpenSSL 3 marks self-signed certificates CA:TRUE, which rustls refuses as a server certificate.
                        "-addext", "basicConstraints=critical,CA:FALSE", "-keyout", key,
                        "-out", cert], check=True, capture_output=True)
        provider_port = port()
        provider_issuer = f"https://localhost:{provider_port}/tenant"
        provider_state = {"challenge_matches": False}

        class ProviderHandler(BaseHTTPRequestHandler):
            def do_GET(self):
                prefix = "/.well-known/identity-domain-verification/"
                if self.path.startswith(prefix):
                    token = self.path[len(prefix):]
                    body = (token if provider_state["challenge_matches"] else "wrong-token").encode()
                    self.send_response(200)
                    self.send_header("Content-Type", "text/plain")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                    return
                if self.path == "/client-metadata.json":
                    origin = provider_issuer.removesuffix("/tenant")
                    body = json.dumps({
                        "client_id": origin + "/client-metadata.json",
                        "client_name": "Imported Partner",
                        "token_endpoint_auth_method": "none",
                        "redirect_uris": [origin + "/callback"],
                    }).encode()
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                    return
                body = json.dumps({
                    "issuer": provider_issuer,
                    "authorization_endpoint": provider_issuer + "/authorize",
                    "token_endpoint": provider_issuer + "/token",
                    "jwks_uri": provider_issuer + "/keys",
                }).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *_args):
                pass

        provider_server = ThreadingHTTPServer(("127.0.0.1", provider_port), ProviderHandler)
        provider_context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        provider_context.load_cert_chain(cert, key)
        provider_server.socket = provider_context.wrap_socket(provider_server.socket, server_side=True)
        provider_thread = threading.Thread(target=provider_server.serve_forever, daemon=True)
        provider_thread.start()
        data = Path(tmp) / "pg"
        subprocess.run([pg_bin / "initdb", "-D", data, "-U", "identity",
                        "-A", "trust", "--no-locale"], check=True, stdout=subprocess.DEVNULL)
        pg_ctl = [pg_bin / "pg_ctl", "-D", data]
        subprocess.run(pg_ctl + ["-l", str(Path(tmp) / "pg.log"), "-o",
                                 f"-p {pg_port} -k {tmp} -h 127.0.0.1", "-w", "start"],
                       check=True, stdout=subprocess.DEVNULL)
        try:
            with (Path(tmp) / "api.log").open("w") as log:
                process = subprocess.Popen([ROOT / "backend/target/debug/identity-api"], cwd=tmp,
                    stdout=log, stderr=subprocess.STDOUT, env={
                        "PATH": os.environ["PATH"],
                        "DATABASE_URL": f"postgresql://identity@127.0.0.1:{pg_port}/postgres",
                        "LISTEN_ADDR": f"127.0.0.1:{api_port}",
                        "ADMIN_API_TOKEN": admin_token,
                        "OIDC_ISSUER_BASE": https_origin,
                        "BROWSER_ORIGINS": f"{https_origin},{web_origin}",
                        "OIDC_KEY_ENCRYPTION_KEY_HEX": secrets.token_hex(32),
                        "MFA_ENCRYPTION_KEY_HEX": secrets.token_hex(32),
                        "BROWSER_ORIGIN": "http://localhost:3000",
                        "FEDERATION_ALLOW_PRIVATE_HOSTS": "localhost",
                        "FEDERATION_CA_FILE": str(cert),
                        "CUSTOM_DOMAIN_TEST_PORT": str(provider_port),
                        "TRUSTED_CLIENT_IP_HEADER": "x-test-client-ip",
                    })
                try:
                    fixture = exercise(pg_bin, tmp, pg_port, api_port, process, https_origin,
                                       provider_issuer, provider_port, provider_state, admin_token)
                    if web:
                        subprocess.run(["npx", "playwright", "test"], cwd=ROOT / "apps/dashboard", check=True, env={
                            **os.environ,
                            "WEB_TEST_PORT": str(web_port),
                            "IDENTITY_API_ORIGIN": f"http://127.0.0.1:{api_port}",
                        })
                        subprocess.run(["npx", "playwright", "test", "--grep", "live owner dashboard"],
                                       cwd=ROOT / "apps/dashboard", check=True, env={
                            **os.environ,
                            "WEB_TEST_PORT": str(web_port),
                            "IDENTITY_API_ORIGIN": f"http://127.0.0.1:{api_port}",
                            **fixture,
                        })
                        realm = fixture["WEB_TEST_REALM"]
                        with urlopen(Request(f"http://127.0.0.1:{api_port}/v1/realms/{realm}/signing-keys/rotate",
                                             headers={"Authorization": f"Bearer {admin_token}"}, method="POST"),
                                     timeout=10) as response:
                            assert response.status == 200
                        browser_cert, browser_key = Path(tmp) / "browser.crt", Path(tmp) / "browser.key"
                        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                                        "-days", "1", "-subj", "/CN=127.0.0.1",
                                        "-addext", "subjectAltName=IP:127.0.0.1", "-keyout", browser_key,
                                        "-out", browser_cert], check=True, capture_output=True)
                        subprocess.run(["npx", "playwright", "test", "--grep", "live HTTPS application"],
                                       cwd=ROOT / "apps/dashboard", check=True, env={
                            **os.environ,
                            "WEB_TEST_PORT": str(https_port),
                            "WEB_TEST_TLS_CERT": str(browser_cert),
                            "WEB_TEST_TLS_KEY": str(browser_key),
                            "IDENTITY_API_ORIGIN": f"http://127.0.0.1:{api_port}",
                            **fixture,
                        })
                finally:
                    process.terminate()
                    process.wait(timeout=10)
        finally:
            provider_server.shutdown()
            provider_server.server_close()
            subprocess.run(pg_ctl + ["-m", "fast", "-w", "stop"], check=True, stdout=subprocess.DEVNULL)


def exercise(pg_bin, tmp, pg_port, api_port, process, https_origin, provider_issuer,
             provider_port, provider_state, admin_token):
    base = f"http://127.0.0.1:{api_port}"
    for _ in range(150):
        if process.poll() is not None:
            startup_log = (Path(tmp) / "api.log").read_text(errors="replace")[-4000:]
            raise RuntimeError(f"Disposable API exited during migration or startup:\n{startup_log}")
        try:
            with urlopen(base + "/health", timeout=1):
                break
        except OSError:
            time.sleep(0.2)
    else:
        raise RuntimeError("Disposable API health timed out")

    def sql(statement, check=True):
        result = subprocess.run([pg_bin / "psql", "-XAtq", "-h", tmp, "-p", str(pg_port),
                                 "-U", "identity", "-d", "postgres", "-v", "ON_ERROR_STOP=1"],
                                input=statement, text=True, capture_output=True)
        if check and result.returncode != 0:
            raise RuntimeError(f"psql failed: {result.stderr.strip()}")
        return result

    def set_password(tenant, user, password):
        request = Request(base + "/v1/credentials/password",
                          json.dumps({"tenant_id": tenant, "user_id": user, "password": password}).encode(),
                          {"Authorization": f"Bearer {admin_token}", "Content-Type": "application/json"},
                          method="POST")
        with urlopen(request, timeout=10) as response:
            assert response.status == 204

    def buyer_login(email, password, origin="http://localhost:3000"):
        request = Request(base + "/browser/buyer-login", urlencode({"email": email, "password": password}).encode(),
                          {"Origin": origin, "Content-Type": "application/x-www-form-urlencoded",
                           "User-Agent": "BuyerLoginFixture/1.0", "X-Test-Client-IP": "203.0.113.42",
                           "X-Forwarded-For": "198.51.100.99"},
                          method="POST")
        class StopRedirect(HTTPRedirectHandler):
            def redirect_request(self, *_args, **_kwargs):
                return None
        opener = build_opener(StopRedirect)
        try:
            with opener.open(request, timeout=10) as response:
                return response.status, response.headers, ""
        except HTTPError as error:
            return error.code, error.headers, error.read().decode(errors="replace")

    def buyer_workspaces(session=None):
        headers = {"Origin": "http://localhost:3000"}
        if session:
            headers["Cookie"] = f"identity_session={session}"
        request = Request(base + "/buyer-api/workspaces", headers=headers)
        try:
            with urlopen(request, timeout=10) as response:
                return response.status, json.loads(response.read())
        except HTTPError as error:
            return error.code, error.read().decode(errors="replace")

    a, b, dev, second, disabled, foreign, owner, reader, other, org, other_org, promoter, viewer, other_role, child, project = (
        str(uuid4()) for _ in range(16)
    )
    owner_session, reader_session, other_session = (secrets.token_hex(48) for _ in range(3))
    owner_hash, reader_hash, other_hash = (
        hashlib.sha256(token.encode()).hexdigest()
        for token in (owner_session, reader_session, other_session)
    )
    sql(f"""
        INSERT INTO tenants(id,slug) VALUES ('{a}','tenant-a'),('{b}','tenant-b');
        INSERT INTO buyer_workspaces(id,tenant_id,name) VALUES ('{project}','{a}','Project Alpha');
        INSERT INTO realms(id,tenant_id,workspace_id,name,environment,enabled) VALUES
          ('{dev}','{a}','{project}','project-alpha-development','development',true),
          ('{second}','{a}','{project}','project-alpha-staging','staging',true),
          ('{disabled}','{a}','{project}','Disabled', 'production', false);
        INSERT INTO realms(id,tenant_id,name,enabled) VALUES ('{foreign}','{b}','Foreign',true);
        INSERT INTO users(id,tenant_id,username) VALUES
          ('{owner}','{a}','owner'),('{reader}','{a}','reader'),('{other}','{b}','other');
        INSERT INTO organizations(id,tenant_id,name) VALUES
          ('{org}','{a}','Root'),('{other_org}','{b}','Root');
        INSERT INTO organizations(id,tenant_id,parent_id,name) VALUES ('{child}','{a}','{org}','Child');
        INSERT INTO organizations(tenant_id,realm_id,name) VALUES ('{a}','{second}','Staging root');
        INSERT INTO memberships(tenant_id,user_id,organization_id) VALUES
          ('{a}','{owner}','{org}'),('{a}','{reader}','{org}'),('{a}','{reader}','{child}'),('{b}','{other}','{other_org}');
        INSERT INTO roles(id,tenant_id,name,workspace_operator) VALUES
          ('{promoter}','{a}','Workspace owner',true),('{viewer}','{a}','Viewer',false),('{other_role}','{b}','Owner',false);
        INSERT INTO role_permissions(tenant_id,role_id,permission) VALUES
          ('{a}','{promoter}','admin:subscription:read'),
          ('{a}','{promoter}','admin:applications:manage'),
          ('{a}','{promoter}','admin:audit:read'),
          ('{a}','{promoter}','admin:users:read'),
          ('{a}','{promoter}','admin:users:manage'),
          ('{a}','{promoter}','admin:authentication:manage'),
          ('{a}','{promoter}','admin:branding:manage'),
          ('{a}','{promoter}','admin:sessions:manage'),
          ('{a}','{promoter}','admin:organizations:manage'),
          ('{a}','{promoter}','admin:roles:assign'),
          ('{b}','{other_role}','admin:audit:read'),
          ('{a}','{promoter}','admin:environments:promote'),
          ('{a}','{promoter}','admin:realms:manage'),
          ('{a}','{viewer}','admin:subscription:read'),
          ('{b}','{other_role}','admin:subscription:read');
        SELECT provision_workspace_team_roles('{a}');
        INSERT INTO role_assignments(tenant_id,role_id,user_id,organization_id,scope) VALUES
          ('{a}','{promoter}','{owner}','{org}','subtree'),
          ('{a}','{viewer}','{reader}','{org}','subtree'),
          ('{b}','{other_role}','{other}','{other_org}','subtree');
        INSERT INTO user_sessions(tenant_id,user_id,token_hash,expires_at) VALUES
          ('{a}','{owner}',decode('{owner_hash}','hex'),now()+interval '1 hour'),
          ('{a}','{reader}',decode('{reader_hash}','hex'),now()+interval '1 hour'),
          ('{b}','{other}',decode('{other_hash}','hex'),now()+interval '1 hour');
    """)

    # Environment directory identity data must be local even when a buyer owner
    # has a workspace-level grant evaluated from Development.
    assert sql(f"SELECT realm_id FROM users WHERE tenant_id='{a}' AND id='{owner}';").stdout.strip() == dev
    staging_root = sql(f"SELECT id FROM organizations WHERE tenant_id='{a}' AND realm_id='{second}' AND parent_id IS NULL LIMIT 1;").stdout.strip()
    assert staging_root
    assert sql(f"SELECT count(*) FROM effective_permissions('{a}','{owner}','{staging_root}') WHERE permission='admin:users:manage';").stdout.strip() == "1"
    assert sql(f"SELECT count(*) FROM effective_permissions('{a}','{reader}','{staging_root}') WHERE permission='admin:users:manage';").stdout.strip() == "0"
    cross_environment_membership = sql(
        f"INSERT INTO memberships(tenant_id,user_id,organization_id) VALUES('{a}','{owner}','{staging_root}');",
        check=False,
    )
    assert cross_environment_membership.returncode != 0, "cross-environment membership was accepted"
    development_client = str(uuid4())
    staging_client = str(uuid4())
    sql(f"INSERT INTO oauth_clients(id,realm_id,client_id) VALUES('{development_client}','{dev}','isolation-check-dev'),('{staging_client}','{second}','isolation-check-stage');")
    same_environment_token = sql(
        f"INSERT INTO oauth_tokens(token_hash,family_id,realm_id,client_pk,tenant_id,user_id,kind,scope,expires_at,session_hash) "
        f"VALUES(decode('{secrets.token_hex(32)}','hex'),'{uuid4()}','{dev}','{development_client}','{a}','{owner}','access','openid',now()+interval '5 minutes',decode('{owner_hash}','hex'));",
        check=False,
    )
    assert same_environment_token.returncode == 0, "same-environment OAuth token was rejected"
    cross_environment_token = sql(
        f"INSERT INTO oauth_tokens(token_hash,family_id,realm_id,client_pk,tenant_id,user_id,kind,scope,expires_at,session_hash) "
        f"VALUES(decode('{secrets.token_hex(32)}','hex'),'{uuid4()}','{second}','{staging_client}','{a}','{owner}','access','openid',now()+interval '5 minutes',decode('{owner_hash}','hex'));",
        check=False,
    )
    assert cross_environment_token.returncode != 0, "cross-environment OAuth token was accepted"
    sql(f"DELETE FROM oauth_tokens WHERE client_pk='{development_client}'; "
        f"DELETE FROM oauth_clients WHERE id IN ('{development_client}','{staging_client}');")
    duplicate_user = str(uuid4())
    duplicate_login = sql(
        f"INSERT INTO users(id,tenant_id,realm_id,username) VALUES('{duplicate_user}','{a}','{second}','owner');",
        check=False,
    )
    assert duplicate_login.returncode == 0, "same username could not exist in a separate environment"
    sql(f"DELETE FROM users WHERE id='{duplicate_user}';")
    print("PASS: directory users are realm-bound, workspace owners retain cross-environment administration, ordinary users and foreign memberships are denied")

    buyer_email = "buyer-owner@example.test"
    buyer_password = "Buyer-login-fixture-password-123!"
    sql(f"UPDATE users SET email='{buyer_email}',email_verified=true WHERE tenant_id='{a}' AND id='{owner}';")
    set_password(a, owner, buyer_password)
    assert buyer_login(buyer_email, buyer_password, origin="https://wrong.example")[0] == 403
    wrong_password_status, _, wrong_password_body = buyer_login(buyer_email, "Wrong-buyer-password-123!")
    if wrong_password_status != 401:
        counts = sql("SELECT (SELECT count(*) FROM buyer_login_throttle),(SELECT count(*) FROM login_throttle);").stdout.strip()
        api_log = (Path(tmp) / "api.log").read_text(errors="replace")
        diagnostic = next((line for line in api_log.splitlines() if "buyer login throttle DB error" in line), "no throttle diagnostic")
        raise AssertionError(f"wrong-password response status {wrong_password_status}: {wrong_password_body}; throttle rows {counts}; {diagnostic}")
    status, login_headers, _ = buyer_login(buyer_email, buyer_password)
    assert status == 303 and login_headers.get("Location") == "/workspaces", (
        f"buyer login response status {status}, redirect {login_headers.get('Location')}"
    )
    assert "identity_session=" in login_headers.get("Set-Cookie", "")
    login_session = login_headers["Set-Cookie"].split(";", 1)[0].split("=", 1)[1]
    workspace_status, workspace_data = buyer_workspaces(login_session)
    assert workspace_status == 200
    assert len(workspace_data["workspaces"]) == 1
    assert workspace_data["workspaces"][0]["name"] == "Project Alpha"
    assert {environment["id"] for environment in workspace_data["workspaces"][0]["environments"]} == {dev, second}
    assert {environment["environment"] for environment in workspace_data["workspaces"][0]["environments"]} == {"development", "staging"}
    assert "client_secret" not in json.dumps(workspace_data)
    assert buyer_workspaces()[0] == 401
    foreign_status, foreign_data = buyer_workspaces(other_session)
    assert foreign_status == 200 and {environment["id"] for workspace in foreign_data["workspaces"] for environment in workspace["environments"]} == {foreign}
    activity_request = Request(
        f"{base}/realms/{dev}/buyer-api/activity?days=1&action=session.started",
        headers={"Origin": "http://localhost:3000", "Cookie": login_headers["Set-Cookie"].split(";", 1)[0]},
    )
    with urlopen(activity_request, timeout=10) as response:
        login_events = json.loads(response.read())
    assert len(login_events) == 1
    assert login_events[0]["client_ip"] == "203.0.113.42"
    assert login_events[0]["user_agent"] == "BuyerLoginFixture/1.0"
    assert login_events[0]["actor_label"] == buyer_email
    assert "details" not in login_events[0]
    assert sql("SELECT count(*) FROM buyer_login_throttle;").stdout.strip() == "0"
    sql(f"UPDATE users SET email_verified=false WHERE tenant_id='{a}' AND id='{owner}';")
    assert buyer_login(buyer_email, buyer_password)[0] == 401
    sql(f"UPDATE users SET email_verified=true WHERE tenant_id='{a}' AND id='{owner}';")
    print("PASS: buyer email/password login, verified-email gate, generic failures, CSRF, and workspace-list redirect")
    print("PASS: authenticated workspace list returns enabled tenant realms only, requires a session, and omits secrets")

    duplicate_email_password = "Other-workspace-password-123!"
    sql(f"UPDATE users SET email='{buyer_email}',email_verified=true WHERE tenant_id='{b}' AND id='{other}';")
    set_password(b, other, duplicate_email_password)
    status, duplicate_headers, _ = buyer_login(buyer_email, buyer_password)
    assert status == 401 and not duplicate_headers.get("Set-Cookie")
    sql(f"UPDATE users SET email='other-owner@example.test' WHERE tenant_id='{b}' AND id='{other}';")
    print("PASS: same email across workspaces fails closed without issuing a session")
    for _ in range(8):
        assert buyer_login("unregistered-buyer@example.test", "Unknown-buyer-password-123!")[0] == 401
    assert sql("SELECT count(*) FROM buyer_login_throttle WHERE blocked_until>now();").stdout.strip() == "1"
    assert buyer_login("unregistered-buyer@example.test", "Unknown-buyer-password-123!")[0] == 401
    print("PASS: unknown-email attempts use generic responses and trigger the keyed throttle")
    sql(f"""
        DELETE FROM user_sessions WHERE tenant_id IN ('{a}','{b}') AND user_id IN ('{owner}','{other}');
        DELETE FROM user_credentials WHERE (tenant_id,user_id) IN (('{a}','{owner}'),('{b}','{other}'));
        DELETE FROM login_throttle WHERE tenant_id IN ('{a}','{b}');
    """)
    sql(f"""
        INSERT INTO user_sessions(tenant_id,user_id,token_hash,expires_at) VALUES
          ('{a}','{owner}',decode('{owner_hash}','hex'),now()+interval '1 hour'),
          ('{b}','{other}',decode('{other_hash}','hex'),now()+interval '1 hour');
    """)

    def call(realm, session, payload=None, origin=True, path=None, method=None):
        endpoint = path or "environments"
        headers = {"Content-Type": "application/json"}
        if session:
            headers["Cookie"] = f"identity_session={session}"
        if origin:
            headers["Origin"] = "http://localhost:3000"
        body = json.dumps(payload).encode() if payload is not None else None
        resource = endpoint if endpoint.startswith("/") else f"/buyer-api/{endpoint}"
        try:
            with urlopen(Request(f"{base}/realms/{realm}{resource}", body, headers, method=method), timeout=5) as response:
                return response.status, json.loads(response.read()) if response.status in (200, 201) else None
        except HTTPError as error:
            return error.code, error.read().decode(errors="replace")

    status, workspace = call(dev, owner_session)
    assert status == 200 and workspace["tenant"] == "tenant-a" and workspace["workspace_id"] == project, status
    assert workspace["workspace_name"] == "Project Alpha" and workspace["can_manage"]
    assert {environment["id"] for environment in workspace["environments"]} == {dev, second}
    assert call(second, owner_session)[1] == workspace
    assert call(foreign, owner_session)[0] == 403
    assert call(disabled, owner_session)[0] == 403
    assert call(dev, None)[0] == 401
    status, foreign_environment = call(foreign, other_session)
    assert status == 200 and foreign_environment["tenant"] == "tenant-b"
    assert [environment["id"] for environment in foreign_environment["environments"]] == [foreign]
    assert call(dev, other_session)[0] == 403
    print("PASS: environment listing is restricted to its parent workspace and authenticated tenant")

    # Console administration acts on the environment named in the URL. The workspace owner may
    # enter every environment, but each console only shows and changes that environment's directory.
    status, dev_scopes = call(dev, owner_session, path="/admin-api/scopes")
    assert status == 200 and {scope["organization_id"] for scope in dev_scopes} == {org}, dev_scopes
    status, stage_scopes = call(second, owner_session, path="/admin-api/scopes")
    assert status == 200 and {scope["organization_id"] for scope in stage_scopes} == {staging_root}, stage_scopes
    status, dev_users = call(dev, owner_session, path=f"/admin-api/orgs/{org}/users")
    assert status == 200 and {user["username"] for user in dev_users} == {"owner", "reader"}, dev_users
    status, stage_users = call(second, owner_session, path=f"/admin-api/orgs/{staging_root}/users")
    assert status == 200 and stage_users == [], stage_users
    stage_unaffiliated = str(uuid4())
    sql(f"INSERT INTO users(id,tenant_id,realm_id,username) VALUES('{stage_unaffiliated}','{a}','{second}','stage-unaffiliated');")
    status, dev_users_after = call(dev, owner_session, path=f"/admin-api/orgs/{org}/users")
    assert status == 200 and {user["username"] for user in dev_users_after} == {"owner", "reader"}, dev_users_after
    assert call(dev, owner_session, path=f"/admin-api/orgs/{org}/users/{stage_unaffiliated}")[0] == 404
    assert call(dev, owner_session, {"enabled": False}, path=f"/admin-api/orgs/{org}/users/{stage_unaffiliated}/enabled", method="PUT")[0] == 404
    status, stage_users_with_unaffiliated = call(second, owner_session, path=f"/admin-api/orgs/{staging_root}/users")
    assert status == 200 and [u["username"] for u in stage_users_with_unaffiliated] == ["stage-unaffiliated"], stage_users_with_unaffiliated
    assert call(second, owner_session, path=f"/admin-api/orgs/{staging_root}/users/{stage_unaffiliated}")[0] == 200
    sql(f"DELETE FROM users WHERE id='{stage_unaffiliated}';")
    status, stage_roles = call(second, owner_session, path=f"/admin-api/orgs/{staging_root}/roles")
    assert status == 200 and stage_roles == [], stage_roles
    for resource in ("users", "organizations", "roles"):
        assert call(dev, owner_session, path=f"/admin-api/orgs/{staging_root}/{resource}")[0] == 403, resource
        assert call(second, owner_session, path=f"/admin-api/orgs/{org}/{resource}")[0] == 403, resource
    assert call(dev, owner_session, {"action": "create", "name": "Leak"},
                path=f"/admin-api/orgs/{staging_root}/lifecycle")[0] == 403
    assert call(second, owner_session, {"action": "move", "parent_id": org},
                path=f"/admin-api/orgs/{staging_root}/lifecycle")[0] == 403
    cross_grant = {"user_id": reader, "role_id": viewer, "organization_id": staging_root, "scope": "local"}
    assert call(dev, owner_session, cross_grant, path="/admin-api/role-assignments")[0] == 403
    assert call(second, owner_session, cross_grant, path="/admin-api/role-assignments")[0] == 403
    assert sql(f"SELECT count(*) FROM organizations WHERE tenant_id='{a}' AND name='Leak';").stdout.strip() == "0"
    assert sql(f"SELECT count(*) FROM role_assignments WHERE tenant_id='{a}' AND organization_id='{staging_root}';").stdout.strip() == "0"
    # An ordinary Development administrator cannot enter another environment at all.
    assert call(second, reader_session, path="/admin-api/scopes")[0] == 403
    assert call(second, reader_session, path=f"/admin-api/orgs/{staging_root}/users")[0] == 403
    status, created_child = call(second, owner_session, {"action": "create", "name": "Stage team"},
                                 path=f"/admin-api/orgs/{staging_root}/lifecycle")
    assert status == 201, status
    assert sql(f"SELECT realm_id FROM organizations WHERE id='{created_child['id']}';").stdout.strip() == second
    assert call(second, owner_session, {"action": "delete", "confirm_name": "Stage team"},
                path=f"/admin-api/orgs/{created_child['id']}/lifecycle")[0] in (200, 204)

    # A Development browser session is not a login for a Stage application: no code is issued
    # and the browser is sent to Stage's own sign-in.
    stage_app = str(uuid4())
    sql(f"INSERT INTO oauth_clients(id,realm_id,client_id,redirect_uris) VALUES"
        f"('{stage_app}','{second}','stage-isolation','[\"https://example.test/callback\"]'::jsonb);")
    authorize = (f"{base}/realms/{second}/protocol/openid-connect/auth?" + urlencode({
        "client_id": "stage-isolation", "redirect_uri": "https://example.test/callback",
        "response_type": "code", "scope": "openid", "state": secrets.token_urlsafe(16),
        "nonce": secrets.token_urlsafe(16), "code_challenge_method": "S256",
        "code_challenge": base64.urlsafe_b64encode(hashlib.sha256(b"v" * 48).digest()).rstrip(b"=").decode()}))

    class NoRedirect(HTTPRedirectHandler):
        def redirect_request(self, *_args, **_kwargs):
            return None

    try:
        build_opener(NoRedirect).open(Request(authorize, headers={"Cookie": f"identity_session={owner_session}"}), timeout=10)
        raise AssertionError("foreign-environment session was accepted by authorize")
    except HTTPError as error:
        assert error.code == 303 and error.headers["Location"].startswith("/browser/login?"), (
            error.code, error.headers.get("Location"))
    assert sql(f"SELECT count(*) FROM oauth_codes WHERE realm_id='{second}';").stdout.strip() == "0"
    sql(f"DELETE FROM oauth_clients WHERE id='{stage_app}';")
    print("PASS: console scopes, users, roles, organization changes and grants are bound to the route environment; "
          "foreign-environment sessions are sent to that environment's sign-in")

    no_scope_workspace = call(dev, reader_session, {"name": "NotAllowed"}, path="workspaces", method="POST")
    assert no_scope_workspace[0] == 403
    assert call(dev, owner_session, {"name": "x"}, path="workspaces", method="POST")[0] == 400
    assert call(dev, owner_session, {"name": "Bad Name"}, path="workspaces", method="POST")[0] == 400
    assert call(foreign, owner_session, {"name": "Foreign"}, path="workspaces", method="POST")[0] == 403
    created_status, created = call(dev, owner_session, {"name": "QAProject"}, path="workspaces", method="POST")
    assert created_status == 201 and created["name"] == "QAProject"
    assert len(created["environments"]) == 1
    assert created["environments"][0]["environment"] == "development"
    new_workspace_id = created["id"]
    created_dev = created["environments"][0]["id"]
    add_environment_path = f"workspaces/{new_workspace_id}/environments"
    invalid_environment = call(created_dev, owner_session, {"environment": "qa"}, path=add_environment_path, method="POST")
    assert invalid_environment[0] == 400, invalid_environment
    assert call(created_dev, owner_session, {"environment": "development"}, path=add_environment_path, method="POST")[0] == 409
    assert call(dev, owner_session, {"environment": "uat"}, path=add_environment_path, method="POST")[0] == 403
    sql(f"INSERT INTO role_permissions(tenant_id,role_id,permission) VALUES('{a}','{viewer}','admin:realms:manage');")
    assert call(created_dev, reader_session, {"environment": "production"}, path=add_environment_path, method="POST")[0] == 403
    sql(f"DELETE FROM role_permissions WHERE tenant_id='{a}' AND role_id='{viewer}' AND permission='admin:realms:manage';")
    assert call(foreign, owner_session, {"environment": "uat"}, path=add_environment_path, method="POST")[0] == 403
    assert call(created_dev, owner_session, {"environment": "staging"}, origin=False, path=add_environment_path, method="POST")[0] == 403
    created_environments = {"development": created_dev}
    for environment in ("staging", "uat", "production"):
        status, created_environment = call(created_dev, owner_session, {"environment": environment}, path=add_environment_path, method="POST")
        assert status == 201 and created_environment["environment"] == environment
        created_environments[environment] = created_environment["id"]
    assert call(created_dev, owner_session, {"environment": "uat"}, path=add_environment_path, method="POST")[0] == 409
    status, environment_data = call(created_dev, owner_session)
    assert status == 200 and environment_data["workspace_id"] == new_workspace_id
    assert {environment["environment"] for environment in environment_data["environments"]} == {"development", "staging", "uat", "production"}
    workspace_data = buyer_workspaces(owner_session)[1]["workspaces"]
    nested = next(item for item in workspace_data if item["id"] == new_workspace_id)
    assert {environment["id"] for environment in nested["environments"]} == set(created_environments.values())
    assert sql(f"SELECT count(*) FROM audit_events WHERE tenant_id='{a}' AND actor_id='{owner}' AND action='workspace.created' AND resource_id='{new_workspace_id}';").stdout.strip() == "1"
    assert sql(f"SELECT count(*) FROM audit_events WHERE tenant_id='{a}' AND actor_id='{owner}' AND action='workspace.environment_created' AND details->>'workspace_id'='{new_workspace_id}';").stdout.strip() == "4"
    print("PASS: workspace creation, Development default, environment add/duplicate/validation, production permission, tenant/CSRF isolation, and audit attribution")

    registration = {"name": "Buyer fixture", "application_type": "regular_web",
                    "redirect_uris": ["https://example.test/callback"]}
    assert call(dev, owner_session, {**registration, "client_id": "chosen"}, path="applications")[0] == 422
    status, app = call(dev, owner_session, registration, path="applications")
    assert status == 201, status
    assert app["name"] == "Buyer fixture" and app["application_type"] == "regular_web"
    assert app["confidential"] and not app["third_party"] and app["environment"] == "development"
    assert len(app["client_id"]) == 32 and app["created_at"] and app["updated_at"]
    fixture_client_id = app["client_id"]
    original = app["client_secret"]
    assert sql(f"SELECT secret_hash LIKE '$argon2%' AND secret_hash NOT LIKE '%{original}%' "
               f"FROM oauth_clients WHERE id='{app['id']}';").stdout.strip() == "t"
    # Names are unique per environment, ignoring case; the same name is allowed elsewhere.
    duplicate = call(dev, owner_session, {**registration, "name": "BUYER FIXTURE"}, path="applications")
    assert duplicate[0] == 409 and "already exists" in duplicate[1], duplicate
    endpoint = "applications/" + app["id"]
    edit = {"expected_revision": 0, "redirect_uris": ["https://example.test/new"],
            "post_logout_redirect_uris": ["https://example.test/logout"]}
    assert call(dev, owner_session, {**edit, "redirect_uris": ["https://user@example.test/"]},
                path=endpoint, method="PATCH")[0] == 400
    assert call(second, owner_session, edit, path=endpoint, method="PATCH")[0] == 409
    assert call(dev, other_session, edit, path=endpoint, method="PATCH")[0] == 403
    assert call(dev, owner_session, edit, path=endpoint, method="PATCH")[0] == 204
    assert call(dev, owner_session, edit, path=endpoint, method="PATCH")[0] == 409
    rotation = {"expected_revision": 1, "confirmed": True}
    assert call(foreign, other_session, rotation, path=endpoint + "/rotate-secret")[0] == 403
    assert call(dev, owner_session, {**rotation, "confirmed": False},
                path=endpoint + "/rotate-secret")[0] == 400
    status, rotated = call(dev, owner_session, rotation, path=endpoint + "/rotate-secret")
    assert status == 200, status
    assert call(dev, owner_session, rotation, path=endpoint + "/rotate-secret")[0] == 409
    status, apps = call(dev, owner_session, path="applications")
    assert status == 200 and len(apps) == 1
    assert apps[0]["revision"] == 2 and apps[0]["redirect_uris"] == edit["redirect_uris"]
    assert apps[0]["post_logout_redirect_uris"] == edit["post_logout_redirect_uris"]
    assert "client_secret" not in apps[0]

    def token_error(secret):
        request = Request(f"{base}/realms/{dev}/protocol/openid-connect/token",
                          urlencode({"grant_type": "authorization_code", "client_id": fixture_client_id,
                                     "client_secret": secret}).encode(),
                          {"Content-Type": "application/x-www-form-urlencoded"})
        try:
            with urlopen(request, timeout=5):
                raise AssertionError("Missing authorization code unexpectedly accepted")
        except HTTPError as error:
            return json.loads(error.read())["error"]

    assert token_error(original) == "invalid_client"
    assert token_error(rotated["client_secret"]) == "invalid_grant"
    audit = sql(f"""
        SELECT action, actor_kind, actor_id, tenant_id, details->>'revision'
        FROM audit_events WHERE resource_id='{app["id"]}' AND action IN
          ('application.redirects_updated', 'application.secret_rotated') ORDER BY action;
    """).stdout.splitlines()
    assert audit == [
        f"application.redirects_updated|user|{owner}|{a}|1",
        f"application.secret_rotated|user|{owner}|{a}|2",
    ]
    print("PASS: redirect updates, tenant and realm isolation, stale edit and rotation, one-time secret, old credential rejection and audit")

    openid = sql(f"SELECT id FROM client_scopes WHERE realm_id='{dev}' AND name='openid';").stdout.strip()
    account_scope = sql(f"SELECT id FROM client_scopes WHERE realm_id='{dev}' AND name='account';").stdout.strip()
    foreign_scope = sql(f"SELECT id FROM client_scopes WHERE realm_id='{foreign}' AND name='openid';").stdout.strip()
    profile = str(uuid4())
    sql(f"""
        INSERT INTO client_scopes(id, realm_id, tenant_id, name) VALUES
          ('{profile}','{dev}','{a}','profile');
    """)
    status, catalog = call(dev, owner_session, path="application-scopes")
    assert status == 200 and [item["id"] for item in catalog] == [account_scope, openid, profile]
    scopes = {"expected_revision": 2, "assignments": [
        {"scope_id": openid, "kind": "default"}, {"scope_id": profile, "kind": "optional"}]}
    assert call(dev, owner_session, {**scopes, "assignments": [{"scope_id": foreign_scope, "kind": "default"}]},
                path=endpoint + "/scopes", method="PUT")[0] == 400
    assert call(dev, owner_session, scopes, path=endpoint + "/scopes", method="PUT")[0] == 204
    status, apps = call(dev, owner_session, path="applications")
    assert status == 200 and len(apps[0]["scope_assignments"]) == 2
    disable = {"action": "disable", "expected_revision": 3, "confirm_client_id": fixture_client_id}
    delete = {**disable, "action": "delete", "expected_revision": 4}
    assert call(dev, owner_session, {**delete, "expected_revision": 2}, path=endpoint + "/lifecycle")[0] == 409
    assert call(second, owner_session, disable, path=endpoint + "/lifecycle")[0] == 409
    assert call(dev, owner_session, {**disable, "confirm_client_id": "incorrect"}, path=endpoint + "/lifecycle")[0] == 409
    sql(f"""
        INSERT INTO oauth_tokens(token_hash,family_id,realm_id,client_pk,tenant_id,user_id,kind,scope,expires_at)
        VALUES (decode(repeat('12',32),'hex'),gen_random_uuid(),'{dev}','{app["id"]}','{a}','{owner}',
                'access','openid',now()+interval '1 hour');
        INSERT INTO oauth_codes(code_hash,realm_id,client_pk,user_id,tenant_id,redirect_uri,code_challenge,scope)
        VALUES (decode(repeat('34',32),'hex'),'{dev}','{app["id"]}','{owner}','{a}',
                'https://example.test/new',repeat('a',43),'openid');
    """)
    assert call(dev, owner_session, disable, path=endpoint + "/lifecycle")[0] == 204
    assert sql(f"SELECT revoked_at IS NOT NULL FROM oauth_tokens WHERE client_pk='{app['id']}';").stdout.strip() == "t"
    assert sql(f"SELECT consumed_at IS NOT NULL FROM oauth_codes WHERE client_pk='{app['id']}';").stdout.strip() == "t"
    assert token_error(rotated["client_secret"]) == "invalid_client"
    assert call(dev, owner_session, delete, path=endpoint + "/lifecycle")[0] == 204
    assert call(dev, owner_session, path="applications") == (200, [])
    # Deletion releases the name but never the generated client ID.
    status, recreated = call(dev, owner_session, registration, path="applications")
    assert status == 201 and recreated["client_id"] != fixture_client_id

    # Secret rotation grace period (Keycloak CLIENT_SECRET_ROTATION).
    grace_path = f"applications/{recreated['id']}"

    def client_error(secret):
        request = Request(f"{base}/realms/{dev}/protocol/openid-connect/token",
                          urlencode({"grant_type": "authorization_code", "client_id": recreated["client_id"],
                                     "client_secret": secret}).encode(),
                          {"Content-Type": "application/x-www-form-urlencoded"})
        try:
            with urlopen(request, timeout=5):
                raise AssertionError("Missing authorization code unexpectedly accepted")
        except HTTPError as error:
            return json.loads(error.read())["error"]

    def rotate(revision, grace):
        return call(dev, owner_session, {"expected_revision": revision, "confirmed": True, "grace_seconds": grace},
                    path=grace_path + "/rotate-secret")

    secret1 = recreated["client_secret"]
    assert rotate(0, 604801)[0] == 400
    assert rotate(0, -1)[0] == 422
    status, second_rotation = rotate(0, 3600)
    assert status == 200 and second_rotation["previous_secret_expires_at"], second_rotation
    secret2 = second_rotation["client_secret"]
    assert client_error(secret1) == "invalid_grant" and client_error(secret2) == "invalid_grant"
    status, third_rotation = rotate(1, 3600)
    assert status == 200
    secret3 = third_rotation["client_secret"]
    # Only the immediately previous secret survives a second rotation.
    assert client_error(secret1) == "invalid_client"
    assert client_error(secret2) == "invalid_grant" and client_error(secret3) == "invalid_grant"
    sql(f"UPDATE oauth_clients SET rotated_secret_expires_at=now()-interval '1 second' WHERE id='{recreated['id']}';")
    assert client_error(secret2) == "invalid_client" and client_error(secret3) == "invalid_grant"
    sql(f"UPDATE oauth_clients SET rotated_secret_expires_at=now()+interval '1 hour' WHERE id='{recreated['id']}';")
    assert client_error(secret2) == "invalid_grant"
    invalidate = {"expected_revision": 2}
    assert call(foreign, other_session, invalidate, path=grace_path + "/rotated-secret", method="DELETE")[0] == 403
    assert call(dev, owner_session, {"expected_revision": 1}, path=grace_path + "/rotated-secret",
                method="DELETE")[0] == 409
    assert call(dev, owner_session, invalidate, path=grace_path + "/rotated-secret", method="DELETE")[0] == 204
    assert client_error(secret2) == "invalid_client" and client_error(secret3) == "invalid_grant"
    assert call(dev, owner_session, {"expected_revision": 3}, path=grace_path + "/rotated-secret",
                method="DELETE")[0] == 409
    status, immediate = rotate(3, 0)
    assert status == 200 and immediate["previous_secret_expires_at"] is None
    assert client_error(secret3) == "invalid_client" and client_error(immediate["client_secret"]) == "invalid_grant"
    status, last_rotation = rotate(4, 600)
    assert status == 200
    assert sql(f"SELECT details->>'grace_seconds' FROM audit_events WHERE resource_id='{recreated['id']}' "
               "AND action='application.secret_rotated' ORDER BY recorded_at, id;").stdout.split() == \
        ["3600", "3600", "0", "600"]
    assert sql(f"SELECT count(*) FROM audit_events WHERE resource_id='{recreated['id']}' "
               "AND action='application.rotated_secret_invalidated';").stdout.strip() == "1"
    assert call(dev, owner_session, {"action": "delete", "expected_revision": 5,
                                     "confirm_client_id": recreated["client_id"]},
                path=f"applications/{recreated['id']}/lifecycle")[0] == 204
    assert sql(f"SELECT rotated_secret_hash IS NULL AND rotated_secret_expires_at IS NULL FROM oauth_clients "
               f"WHERE id='{recreated['id']}';").stdout.strip() == "t"
    print("PASS: secret rotation grace period, single previous secret, expiry, early invalidation, bounds and delete cleanup")
    assert sql(f"SELECT count(*) FROM audit_events WHERE tenant_id='{a}' AND actor_id='{owner}' "
               f"AND resource_id='{app['id']}' AND action IN "
               "('application.scopes_updated','application.disabled','application.deleted');").stdout.strip() == "3"
    print("PASS: scope catalog isolation, scoped assignment, disable/delete confirmation, credential denial and reserved client ID")

    def create_app(realm, name, kind, **extra):
        return call(realm, owner_session, {"name": name, "application_type": kind, **extra}, path="applications")

    callback = ["https://types.example.test/callback"]
    for kind, confidential in (("native", False), ("spa", False), ("regular_web", True),
                               ("machine_to_machine", True)):
        status, typed = create_app(dev, f"Type {kind}", kind,
                                   **({} if kind == "machine_to_machine" else {"redirect_uris": callback}))
        assert status == 201 and typed["confidential"] == confidential, (kind, status)
        assert ("client_secret" in typed) == confidential, kind
        status, listed = call(dev, owner_session, path="applications")
        assert status == 200 and all("client_secret" not in item for item in listed)
        assert call(dev, owner_session, {"action": "delete", "expected_revision": 0,
                                         "confirm_client_id": typed["client_id"]},
                    path=f"applications/{typed['id']}/lifecycle")[0] == 204
    assert create_app(dev, "M2M redirect", "machine_to_machine", redirect_uris=callback)[0] == 400
    assert create_app(dev, "Third-party M2M", "machine_to_machine", third_party=True)[0] == 400
    assert create_app(dev, "Bad type", "implicit")[0] == 422
    assert create_app(dev, " ", "spa")[0] == 400
    assert create_app(dev, "x" * 101, "spa")[0] == 400
    status, partner = create_app(dev, "Partner app", "spa", third_party=True, redirect_uris=callback)
    assert status == 201 and partner["third_party"] and "client_secret" not in partner
    partner_path = f"applications/{partner['id']}"
    assert call(dev, owner_session, {"expected_revision": 0, "redirect_uris": []},
                path=partner_path, method="PATCH")[0] == 400
    assert call(dev, owner_session, {"expected_revision": 0, "name": "Partner renamed", "third_party": False},
                path=partner_path, method="PATCH")[0] == 204
    sql(f"""
        INSERT INTO oauth_tokens(token_hash,family_id,realm_id,client_pk,tenant_id,user_id,kind,scope,expires_at)
        VALUES (decode(repeat('56',32),'hex'),gen_random_uuid(),'{dev}','{partner["id"]}','{a}','{owner}',
                'refresh','openid',now()+interval '7 days');
    """)
    assert call(dev, owner_session, {"expected_revision": 1, "third_party": True},
                path=partner_path, method="PATCH")[0] == 204
    # Turning on the third-party policy ends grants issued under first-party lifetimes.
    assert sql(f"SELECT revoked_at IS NOT NULL FROM oauth_tokens WHERE client_pk='{partner['id']}';").stdout.strip() == "t"
    status, listed = call(dev, owner_session, path="applications")
    renamed = next(item for item in listed if item["id"] == partner["id"])
    assert renamed["name"] == "Partner renamed" and renamed["third_party"] and renamed["revision"] == 2
    assert call(dev, owner_session, {"expected_revision": 2, "confirmed": True},
                path=partner_path + "/rotate-secret")[0] == 409
    assert call(dev, other_session, {"action": "delete", "expected_revision": 2,
                                     "confirm_client_id": partner["client_id"]},
                path=partner_path + "/lifecycle")[0] == 403
    assert call(dev, owner_session, {"action": "delete", "expected_revision": 2,
                                     "confirm_client_id": partner["client_id"]},
                path=partner_path + "/lifecycle")[0] == 204
    assert sql(f"SELECT count(*) FROM audit_events WHERE tenant_id='{a}' AND actor_id='{owner}' "
               f"AND resource_id='{partner['id']}' AND action IN "
               "('application.created','application.updated','application.deleted');").stdout.strip() == "4"
    print("PASS: application types, one-time secrets, third-party rules and grant revocation, name validation and audit")

    # The plan limit counts live applications across every environment of the tenant.
    status, summary = call(dev, owner_session, path="summary")
    assert status == 200 and summary["application_limit"] == 10 and summary["trial_ends_at"] is None
    used = int(sql(f"SELECT count(*) FROM oauth_clients c JOIN realms r ON r.id=c.realm_id "
                   f"WHERE r.tenant_id='{a}' AND c.buyer_deleted_at IS NULL AND c.builtin IS NULL;").stdout.strip())
    fillers = []
    for index in range(9 - used):
        status, filler = create_app(dev if index % 2 else second, f"Filler {index}", "spa")
        assert status == 201, status
        fillers.append(filler)
    # One slot left: concurrent creations are serialized, so exactly one succeeds.
    with ThreadPoolExecutor(max_workers=4) as pool:
        racing = list(pool.map(lambda index: create_app(dev, f"Race {index}", "spa"), range(4)))
    assert sorted(status for status, _ in racing) == [201, 409, 409, 409], racing
    fillers.extend(body for status, body in racing if status == 201)
    limited = create_app(dev, "Over limit", "spa")
    assert limited[0] == 409 and "application limit reached" in limited[1], limited
    assert call(dev, owner_session, path="summary")[1]["applications"] == 10
    sql(f"INSERT INTO tenant_subscriptions(tenant_id,effective_plan) VALUES('{a}','essentials') "
        "ON CONFLICT (tenant_id) DO UPDATE SET effective_plan=EXCLUDED.effective_plan;")
    status, upgraded = create_app(dev, "Upgraded", "spa")
    assert status == 201
    assert call(dev, owner_session, path="summary")[1]["application_limit"] == 50
    sql(f"UPDATE tenant_subscriptions SET effective_plan='free', trial_ends_at=now()+interval '3 days' WHERE tenant_id='{a}';")
    assert call(dev, owner_session, path="summary")[1]["trial_ends_at"].endswith("Z")
    sql(f"UPDATE tenant_subscriptions SET trial_ends_at=NULL WHERE tenant_id='{a}';")
    for item in [upgraded, *fillers]:
        realm_of = sql(f"SELECT realm_id FROM oauth_clients WHERE id='{item['id']}';").stdout.strip()
        assert call(realm_of, owner_session, {"action": "delete", "expected_revision": 0,
                                              "confirm_client_id": item["client_id"]},
                    path=f"applications/{item['id']}/lifecycle")[0] == 204
    assert sql(f"SELECT count(*) FROM audit_events WHERE tenant_id='{a}' AND action='application.created' "
               "AND details->>'name' LIKE 'Race %';").stdout.strip() == "1"
    print("PASS: server-side plan application limit, concurrent creation, upgrade and trial summary")

    for target in ["http://client.example.test/metadata.json", "https://127.0.0.1/metadata.json",
                   "https://169.254.169.254/latest/meta-data"]:
        assert call(dev, owner_session, {"url": target}, path="application-metadata")[0] == 400, target
    assert call(dev, other_session, {"url": "https://client.example.test/m.json"},
                path="application-metadata")[0] == 403
    metadata_url = provider_issuer.removesuffix("/tenant") + "/client-metadata.json"
    before = sql(f"SELECT count(*) FROM oauth_clients WHERE realm_id='{dev}';").stdout.strip()
    status, prefill = call(dev, owner_session, {"url": metadata_url}, path="application-metadata")
    assert status == 200 and prefill == {
        "name": "Imported Partner", "application_type": "spa",
        "redirect_uris": [provider_issuer.removesuffix("/tenant") + "/callback"],
        "post_logout_redirect_uris": [],
    }, prefill
    # Import only prefills the form; nothing is created until the owner submits it.
    assert sql(f"SELECT count(*) FROM oauth_clients WHERE realm_id='{dev}';").stdout.strip() == before
    print("PASS: metadata import prefills from a guarded HTTPS fetch, refuses insecure and internal URLs, and requires application management")

    assert call(dev, owner_session, path="activity?days=3")[0] == 400
    assert call(dev, reader_session, path="activity")[0] == 403
    assert call(dev, other_session, path="activity")[0] == 403
    assert call(foreign, other_session, path="activity?action=application.deleted") == (200, [])
    status, events = call(dev, owner_session, path="activity?days=1&action=application.deleted")
    assert status == 200 and all(event["action"] == "application.deleted" for event in events)
    events = [event for event in events if event["resource_id"] == app["id"]]
    assert len(events) == 1 and events[0]["actor_id"] == owner
    assert events[0]["recorded_at"].endswith("Z") and "details" not in events[0]
    print("PASS: bounded Activity filter, tenant and delegated permission isolation, and metadata-only response")


    def org_change(target, payload, session=owner_session):
        return call(dev, session, payload, path=f"/admin-api/orgs/{target}/lifecycle")
    assert org_change(other_org, {"action": "create", "name": "Foreign"})[0] == 403
    assert org_change(org, {"action": "create", "name": "No permission"}, reader_session)[0] == 403
    status, branch = org_change(org, {"action": "create", "name": "Branch"})
    assert status == 201
    status, leaf = org_change(branch["id"], {"action": "create", "name": "Leaf"})
    assert status == 201
    assert org_change(branch["id"], {"action": "move", "parent_id": leaf["id"]})[0] == 400
    assert org_change(branch["id"], {"action": "delete", "confirm_name": "Branch"})[0] == 409
    assert org_change(leaf["id"], {"action": "rename", "name": "Renamed"})[0] == 200
    assert org_change(leaf["id"], {"action": "move", "parent_id": org})[0] == 200
    assert org_change(leaf["id"], {"action": "delete", "confirm_name": "Leaf"})[0] == 409
    assert org_change(leaf["id"], {"action": "delete", "confirm_name": "Renamed"})[0] == 200
    assert sql(f"SELECT count(*) FROM audit_events WHERE tenant_id='{a}' AND actor_id='{owner}' "
               f"AND resource_id='{leaf['id']}' AND action LIKE 'organization.%';").stdout.strip() == "4"
    directory = sql(f"SELECT id FROM roles WHERE tenant_id='{a}' AND name='Workspace directory viewer';").stdout.strip()
    assignment = {"role_id": directory, "user_id": reader, "organization_id": org, "scope": "local"}
    assert call(dev, owner_session, {**assignment, "role_id": promoter}, path="/admin-api/role-assignments")[0] == 403
    status, grant = call(dev, owner_session, assignment, path="/admin-api/role-assignments")
    assert status == 201
    assert call(dev, owner_session, path="/admin-api/role-assignments/" + grant["id"], method="DELETE")[0] == 204
    transfer_status = call(dev, owner_session, {
        "expected_source_organization_id": org, "destination_organization_id": child,
    }, path=f"/admin-api/orgs/{org}/users/{reader}/transfer")
    assert transfer_status[0] == 204, transfer_status
    assert sql(f"SELECT count(*) FROM memberships WHERE tenant_id='{a}' AND user_id='{reader}' "
               f"AND organization_id='{org}' AND active;").stdout.strip() == "0"
    assert sql(f"SELECT count(*) FROM memberships WHERE tenant_id='{a}' AND user_id='{reader}' "
               f"AND organization_id='{child}' AND active;").stdout.strip() == "1"
    assert call(dev, owner_session, {
        "expected_source_organization_id": org, "destination_organization_id": other_org,
    }, path=f"/admin-api/orgs/{org}/users/{reader}/transfer")[0] == 403
    print("PASS: organization lifecycle, tenant denial, scoped role grant/revoke, and membership transfer")
    policy_path = "/buyer-api/authentication-policy"
    roles_path = "/buyer-api/authentication-roles"
    role_status, available_roles = call(dev, owner_session, path=roles_path)
    assert role_status == 200 and {role["id"] for role in available_roles} >= {promoter, viewer}
    assert other_role not in {role["id"] for role in available_roles}
    assert call(dev, reader_session, path=roles_path)[0] == 403
    assert call(foreign, owner_session, path=roles_path)[0] == 403
    policy = {"otp": "role", "otp_roles": [viewer], "verify_email": False,
              "terms_required": False, "reset_password_allowed": True, "passwordless_email": True}
    assert call(dev, reader_session, path=policy_path)[0] == 403
    assert call(foreign, owner_session, path=policy_path)[0] == 403
    assert call(dev, owner_session, {**policy, "otp": "broken"}, path=policy_path, method="PUT")[0] == 400
    assert call(dev, owner_session, {**policy, "otp_roles": [other_role]},
                path=policy_path, method="PUT")[0] == 400
    assert call(dev, owner_session, policy, path=policy_path, method="PUT")[0] == 204
    status, stored = call(dev, owner_session, path=policy_path)
    assert status == 200 and stored == policy
    assert sql(f"SELECT count(*) FROM audit_events WHERE tenant_id='{a}' AND actor_id='{owner}' "
               "AND action='realm.authentication_policy.updated';").stdout.strip() == "1"
    print("PASS: role-based MFA options are authorized, tenant-bound, selectable, and audited")
    security_path = "/buyer-api/security-policy"
    default_security_policy = {
        "password_min_bytes": 12,
        "session_lifetime_minutes": 60,
        "login_max_attempts": 5,
        "login_window_minutes": 15,
        "login_lockout_minutes": 15,
        "password_min_character_classes": 1,
        "password_history": 0,
        "breached_password_check": "off",
    }
    assert call(dev, owner_session, path=security_path) == (200, default_security_policy)
    assert call(dev, reader_session, path=security_path)[0] == 403
    assert call(foreign, owner_session, path=security_path)[0] == 403
    assert call(dev, owner_session, {**default_security_policy, "password_min_bytes": 11},
                path=security_path, method="PUT")[0] == 400
    configured_security_policy = {
        "password_min_bytes": 14,
        "session_lifetime_minutes": 20,
        "login_max_attempts": 3,
        "login_window_minutes": 2,
        "login_lockout_minutes": 3,
    }
    assert call(dev, owner_session, configured_security_policy,
                path=security_path, method="PUT")[0] == 204
    # Older clients omit the password-rule fields; they take their defaults.
    assert call(dev, owner_session, path=security_path) == (200, {
        **configured_security_policy, "password_min_character_classes": 1, "password_history": 0,
        "breached_password_check": "off"})
    too_short_password = call(dev, owner_session, {"new_password": "Password123!"},
                              path="/account-api/password", method="POST")
    assert too_short_password[0] == 400, too_short_password
    assert sql(f"SELECT bool_and(expires_at <= created_at + interval '20 minutes') "
               f"FROM user_sessions WHERE tenant_id='{a}' AND expires_at>now();").stdout.strip() == "t"
    limited_token = hashlib.sha256(secrets.token_hex(48).encode()).hexdigest()
    sql(f"INSERT INTO user_sessions(tenant_id,user_id,token_hash,expires_at) "
        f"VALUES('{a}','{owner}',decode('{limited_token}','hex'),now()+interval '1 hour');")
    assert int(sql(f"SELECT round(extract(epoch FROM expires_at-created_at)) "
                   f"FROM user_sessions WHERE token_hash=decode('{limited_token}','hex');").stdout.strip()) <= 1200
    failure_date_sql = "(now() AT TIME ZONE 'UTC')::date"
    login_failures_before_lockout = int(sql(
        f"SELECT COALESCE((SELECT failures FROM tenant_daily_login_failures "
        f"WHERE tenant_id='{a}' AND activity_date={failure_date_sql}),0);"
    ).stdout.strip())
    for attempt in range(4):
        body = json.dumps({"tenant_id": a, "username": "lockout-probe", "password": "not-the-password"}).encode()
        request = Request(f"{base}/v1/login", body, {"Content-Type": "application/json"})
        try:
            with urlopen(request, timeout=5) as response:
                status = response.status
        except HTTPError as error:
            status = error.code
            error.read()
        assert status == (401 if attempt < 3 else 429), (attempt, status)
    assert sql(f"SELECT blocked_until>now() FROM login_throttle "
               f"WHERE tenant_id='{a}' AND account_hash=decode('{hashlib.sha256(b'lockout-probe').hexdigest()}','hex');").stdout.strip() == "t"
    assert int(sql(f"SELECT failures FROM tenant_daily_login_failures "
                   f"WHERE tenant_id='{a}' AND activity_date={failure_date_sql};").stdout.strip()) == login_failures_before_lockout + 3
    assert call(dev, owner_session, default_security_policy,
                path=security_path, method="PUT")[0] == 204
    assert sql(f"SELECT count(*) FROM audit_events WHERE tenant_id='{a}' AND actor_id='{owner}' "
               "AND action='tenant.security_policy.updated';").stdout.strip() == "2"
    print("PASS: tenant security policy authorization, validation, password enforcement, session expiry, account lockout and audit")
    connections_path = "/buyer-api/connections"
    assert call(dev, reader_session, path=connections_path)[0] == 403
    assert call(foreign, owner_session, path=connections_path)[0] == 403
    assert call(dev, owner_session, path=connections_path)[1] == []
    assert call(dev, owner_session, {"alias": "bad-issuer", "display_name": "Bad",
                "issuer": "https://127.0.0.1/private", "client_id": "bad"},
                path=connections_path, method="POST")[0] == 400
    connection_payload = {"alias": "test-oidc", "display_name": "Test OIDC",
                          "issuer": provider_issuer, "client_id": "buyer-client"}
    status, connection = call(dev, owner_session, connection_payload,
                              path=connections_path, method="POST")
    assert status == 201 and not connection["secret_configured"]
    assert call(dev, owner_session, connection_payload,
                path=connections_path, method="POST")[0] == 409
    connection_id = connection["id"]
    connection_path = f"/buyer-api/connections/{connection_id}"
    secret_path = connection_path + "/secret"
    assert call(second, owner_session, {"application_ids": []},
                path=connection_path + "/applications", method="PUT")[0] == 404
    assert call(foreign, owner_session, {"client_secret": "test-client-secret-123"},
                path=secret_path, method="PUT")[0] == 403
    assert call(dev, owner_session, {"enabled": True},
                path=connection_path, method="PATCH")[0] == 400
    assert call(dev, owner_session, path=connection_path + "/validate",
                method="POST")[0] == 204
    test_secret = "disposable-client-secret-123"
    assert call(dev, owner_session, {"client_secret": test_secret},
                path=secret_path, method="PUT")[0] == 204
    encrypted_secret = sql(f"SELECT encode(encrypted_client_secret,'hex') FROM external_identity_provider_secrets WHERE provider_id='{connection_id}';").stdout.strip()
    assert test_secret.encode().hex() not in encrypted_secret and len(encrypted_secret) > 60
    status, connection_app = call(dev, owner_session, {
        "name": "connection-app", "application_type": "spa",
        "redirect_uris": ["https://connection.example.test/callback"],
    }, path="applications")
    assert status == 201
    status, foreign_app = call(second, owner_session, {
        "name": "foreign-connection-app", "application_type": "spa",
        "redirect_uris": ["https://connection.example.test/callback"],
    }, path="applications")
    assert status == 201
    assignments_path = connection_path + "/applications"
    assert call(dev, owner_session, {"application_ids": [foreign_app["id"]]},
                path=assignments_path, method="PUT")[0] == 400
    assert call(dev, owner_session, {"application_ids": [connection_app["id"], connection_app["id"]]},
                path=assignments_path, method="PUT")[0] == 204
    status, listed_connections = call(dev, owner_session, path=connections_path)
    assert status == 200 and len(listed_connections) == 1
    listed_connection = listed_connections[0]
    assert listed_connection["secret_configured"] and listed_connection["validated"]
    assert connection_id == listed_connection["id"] and test_secret not in json.dumps(listed_connection)
    status, activity_totals = call(dev, owner_session, path="activity-summary")
    assert status == 200 and activity_totals == {
        "users": 2, "applications": 2, "api_clients": 2, "connections": 1,
    }, activity_totals
    assert call(dev, reader_session, path="activity-summary")[0] == 403
    assert call(dev, other_session, path="activity-summary")[0] == 403
    sql(f"UPDATE users SET created_at=((now() AT TIME ZONE 'UTC')::date - 8)::timestamp AT TIME ZONE 'UTC' "
        f"WHERE tenant_id='{a}' AND id='{owner}';")
    sql(f"INSERT INTO audit_events(tenant_id,actor_kind,actor_id,action,recorded_at) VALUES "
        f"('{a}','user','{owner}','session.started',(((now() AT TIME ZONE 'UTC')::date - 7)::timestamp AT TIME ZONE 'UTC')), "
        f"('{a}','user','{owner}','session.started',(((now() AT TIME ZONE 'UTC')::date - 1)::timestamp AT TIME ZONE 'UTC'));")
    status, activity_analytics = call(dev, owner_session, path="activity-analytics")
    assert status == 200 and len(activity_analytics["daily"]) == 30
    assert len(activity_analytics["retention"]) == 30
    today = datetime.now(timezone.utc).date().isoformat()
    today_metrics = next(row for row in activity_analytics["daily"] if row["day"] == today)
    assert today_metrics["signups"] == 1, today_metrics
    assert today_metrics["daily_active_users"] >= 1, today_metrics
    assert today_metrics["failed_logins"] == login_failures_before_lockout + 3, today_metrics
    today_cohort = next(row for row in activity_analytics["retention"] if row["cohort"] == today)
    assert today_cohort["signups"] == 1 and today_cohort["day_1_percent"] is None
    assert today_cohort["day_7_percent"] is None
    mature_cohort_date = (datetime.now(timezone.utc).date() - timedelta(days=8)).isoformat()
    mature_cohort = next(row for row in activity_analytics["retention"] if row["cohort"] == mature_cohort_date)
    assert mature_cohort == {
        "cohort": mature_cohort_date, "signups": 1,
        "day_1_percent": 100.0, "day_7_percent": 100.0,
    }, mature_cohort
    assert call(dev, reader_session, path="activity-analytics")[0] == 403
    assert call(other, owner_session, path="activity-analytics")[0] == 403
    status, foreign_totals = call(foreign, other_session, path="activity-summary")
    assert status == 200 and foreign_totals == {
        "users": 1, "applications": 0, "api_clients": 0, "connections": 0,
    }, foreign_totals
    status, foreign_analytics = call(foreign, other_session, path="activity-analytics")
    assert status == 200 and len(foreign_analytics["daily"]) == 30
    foreign_today = next(row for row in foreign_analytics["daily"] if row["day"] == today)
    assert foreign_today == {"day": today, "daily_active_users": 0, "signups": 1, "failed_logins": 0}
    print("PASS: activity totals and DAU, D1/D7 retention, signups, failed password logins are tenant-scoped; audit permission required")
    assert call(dev, owner_session, {"enabled": True},
                path=connection_path, method="PATCH")[0] == 204
    unauthorized_return = urlencode({"return_to": f"/realms/{dev}/protocol/openid-connect/auth?client_id=branding-app"})
    try:
        urlopen(f"{base}/realms/{dev}/broker/test-oidc/login?{unauthorized_return}", timeout=5)
        raise AssertionError("unassigned application used the buyer OIDC connection")
    except HTTPError as error:
        assert error.code == 403
        error.read()
    assigned_return = urlencode({"return_to": f"/realms/{dev}/protocol/openid-connect/auth?client_id={connection_app['client_id']}"})
    class StopRedirect(HTTPRedirectHandler):
        def redirect_request(self, *_args, **_kwargs):
            return None
    broker = build_opener(StopRedirect)
    try:
        broker.open(f"{base}/realms/{dev}/broker/test-oidc/login?{assigned_return}", timeout=5)
        raise AssertionError("OIDC broker login did not redirect to the provider")
    except HTTPError as error:
        assert error.code in (302, 303)
        assert error.headers.get("Location", "").startswith(provider_issuer + "/authorize?")
        error.read()
    assert call(dev, owner_session, path=secret_path, method="DELETE")[0] == 409
    assert call(dev, owner_session, {"enabled": False},
                path=connection_path, method="PATCH")[0] == 204
    assert call(dev, owner_session, path=secret_path, method="DELETE")[0] == 204
    assert call(dev, owner_session, {"application_ids": []},
                path=assignments_path, method="PUT")[0] == 204
    assert call(dev, owner_session, {
        "action": "disable", "expected_revision": 0, "confirm_client_id": connection_app["client_id"],
    }, path=f"applications/{connection_app['id']}/lifecycle")[0] == 204
    assert call(dev, owner_session, {
        "action": "delete", "expected_revision": 1, "confirm_client_id": connection_app["client_id"],
    }, path=f"applications/{connection_app['id']}/lifecycle")[0] == 204
    assert call(second, owner_session, {
        "action": "disable", "expected_revision": 0, "confirm_client_id": foreign_app["client_id"],
    }, path=f"applications/{foreign_app['id']}/lifecycle")[0] == 204
    assert call(second, owner_session, {
        "action": "delete", "expected_revision": 1, "confirm_client_id": foreign_app["client_id"],
    }, path=f"applications/{foreign_app['id']}/lifecycle")[0] == 204
    assert sql(f"SELECT count(*) FROM audit_events WHERE tenant_id='{a}' AND actor_id='{owner}' "
               f"AND resource_id='{connection_id}' AND action LIKE 'identity_provider.%';").stdout.strip() == "8"
    print("PASS: buyer OIDC connection authorization, discovery, encrypted secret, per-app isolation, broker login and audit")
    branding_path = "/buyer-api/branding"
    branding = {"brand_name": "Northstar", "welcome_message": "Welcome to Northstar.",
                "primary_color": "#105A80"}
    assert call(dev, reader_session, path=branding_path)[0] == 403
    assert call(foreign, owner_session, path=branding_path)[0] == 403
    invalid_branding = call(dev, owner_session,
                            {**branding, "primary_color": "url(javascript:alert(1))"},
                            path=branding_path, method="PUT")
    assert invalid_branding[0] == 400, invalid_branding
    assert call(dev, owner_session, {**branding, "brand_name": " "},
                path=branding_path, method="PUT")[0] == 400
    assert call(dev, owner_session, branding, path=branding_path, method="PUT")[0] == 204
    status, saved_branding = call(dev, owner_session, path=branding_path)
    assert status == 200 and saved_branding == {**branding, "logo_url": None}
    query = urlencode({"return_to": f"/dashboard?realm={dev}"})
    with urlopen(f"{base}/browser/login-config?{query}", timeout=5) as response:
        login_config = json.loads(response.read())
    assert login_config["branding"] == saved_branding
    logo_path = "/buyer-api/branding/logo"
    logo_data = base64.b64encode(test_png()).decode("ascii")
    assert call(dev, reader_session, {"data_base64": logo_data}, path=logo_path, method="PUT")[0] == 403
    assert call(foreign, owner_session, {"data_base64": logo_data}, path=logo_path, method="PUT")[0] == 403
    invalid_logo = base64.b64encode(b"<svg xmlns='http://www.w3.org/2000/svg'/>").decode("ascii")
    assert call(dev, owner_session, {"data_base64": invalid_logo}, path=logo_path, method="PUT")[0] == 400
    corrupt_png = bytearray(test_png())
    corrupt_png[29] ^= 1
    assert call(dev, owner_session, {"data_base64": base64.b64encode(corrupt_png).decode("ascii")},
                path=logo_path, method="PUT")[0] == 400
    large_png = base64.b64encode(test_png(width=2049)).decode("ascii")
    assert call(dev, owner_session, {"data_base64": large_png}, path=logo_path, method="PUT")[0] == 400
    status, uploaded_logo = call(dev, owner_session, {"data_base64": logo_data}, path=logo_path, method="PUT")
    assert status == 201 and uploaded_logo["logo_url"].startswith("/browser/login-assets/")
    logo_url = uploaded_logo["logo_url"]
    with urlopen(base + logo_url, timeout=5) as response:
        assert response.headers["Content-Type"] == "image/png"
        assert response.headers["X-Content-Type-Options"] == "nosniff"
        assert response.headers["Content-Security-Policy"] == "default-src 'none'; sandbox"
        assert response.read() == test_png()
    with urlopen(f"{base}/browser/login-config?{query}", timeout=5) as response:
        assert json.loads(response.read())["branding"]["logo_url"] == logo_url
    domains_path = "/buyer-api/domains"
    assert call(dev, reader_session, path=domains_path)[0] == 403
    assert call(foreign, owner_session, path=domains_path)[0] == 403
    assert call(dev, owner_session, path=domains_path)[1] == []
    for bad_domain in ["https://localhost", "127.0.0.1", "login.example.com/path", "local.test"]:
        assert call(dev, owner_session, {"domain": bad_domain}, path=domains_path, method="POST")[0] == 400
    status, custom_domain = call(dev, owner_session, {"domain": "localhost"},
                                 path=domains_path, method="POST")
    assert status == 201 and not custom_domain["verified"]
    assert custom_domain["challenge_url"].startswith(
        f"https://localhost:{provider_port}/.well-known/identity-domain-verification/")
    domain_id = custom_domain["id"]
    domain_path = f"/buyer-api/domains/{domain_id}"
    assert call(second, owner_session, path=domain_path + "/verify", method="POST")[0] == 404
    assert call(foreign, owner_session, path=domain_path + "/verify", method="POST")[0] == 403
    assert call(dev, owner_session, path=domain_path + "/verify", method="POST")[0] == 400
    assert sql(f"SELECT verified_at IS NULL FROM realm_custom_domains WHERE id='{domain_id}';").stdout.strip() == "t"
    provider_state["challenge_matches"] = True
    assert call(dev, owner_session, path=domain_path + "/verify", method="POST")[0] == 204
    status, configured_domains = call(dev, owner_session, path=domains_path)
    assert status == 200 and len(configured_domains) == 1 and configured_domains[0]["verified"]
    assert call(second, owner_session, {"domain": "localhost"}, path=domains_path, method="POST")[0] == 409
    assert sql(f"SELECT count(*) FROM audit_events WHERE tenant_id='{a}' AND actor_id='{owner}' "
               f"AND resource_id='{domain_id}' AND action LIKE 'realm.custom_domain.%';").stdout.strip() == "2"
    assert call(dev, owner_session, path=domain_path, method="DELETE")[0] == 204
    assert call(dev, owner_session, path=domains_path)[1] == []
    assert sql(f"SELECT count(*) FROM audit_events WHERE tenant_id='{a}' AND actor_id='{owner}' "
               f"AND resource_id='{domain_id}' AND action LIKE 'realm.custom_domain.%';").stdout.strip() == "3"
    print("PASS: custom-domain tenant isolation, challenge mismatch, guarded DNS/TLS verification, global uniqueness, deletion and audit")
    assert sql(f"SELECT count(*) FROM audit_events WHERE tenant_id='{a}' AND actor_id='{owner}' "
               "AND action='realm.login_branding.updated';").stdout.strip() == "1"
    print("PASS: realm branding authorization, validation, login-config integration, and audit attribution")
    assert call(dev, reader_session, path="branding/scopes")[0] == 403
    assert call(foreign, owner_session, path="branding/scopes")[0] == 403
    status, targets = call(dev, owner_session, path="branding/scopes")
    assert status == 200 and any(item["id"] == org for item in targets["organizations"])
    status, branding_app = call(dev, owner_session, {
        "name": "branding-app", "application_type": "spa",
        "redirect_uris": ["https://branding.example.test/callback"],
    }, path="applications")
    assert status == 201
    app_branding = {"brand_name": "Branding App", "welcome_message": "Welcome to App.",
                    "primary_color": "#227744"}
    org_branding = {"brand_name": "Northstar Org", "welcome_message": "Welcome to Northstar.",
                    "primary_color": "#884422"}
    app_override_path = f"branding/application/{branding_app['id']}"
    org_override_path = f"branding/organization/{org}"
    assert call(dev, reader_session, app_branding, path=app_override_path, method="PUT")[0] == 403
    assert call(second, owner_session, app_branding, path=app_override_path, method="PUT")[0] == 404
    assert call(dev, owner_session, {**app_branding, "primary_color": "red"},
                path=app_override_path, method="PUT")[0] == 400
    assert call(dev, owner_session, app_branding, path=app_override_path, method="PUT")[0] == 204
    assert call(dev, owner_session, org_branding, path=org_override_path, method="PUT")[0] == 204

    def branding_config(return_to):
        query = urlencode({"return_to": return_to})
        with urlopen(f"{base}/browser/login-config?{query}", timeout=5) as response:
            return json.loads(response.read())

    authorize_url = f"/realms/{dev}/protocol/openid-connect/auth?client_id={branding_app['client_id']}"
    assert branding_config(authorize_url)["branding"] == {**app_branding, "logo_url": logo_url}
    organization_authorize_url = f"{authorize_url}&organization_id={org}"
    selected_branding = branding_config(organization_authorize_url)
    assert selected_branding["branding"] == {**org_branding, "logo_url": logo_url}
    assert selected_branding["branding_scope"] == "organization"
    assert call(dev, owner_session, org_branding,
                path=f"branding/organization/{other_org}", method="PUT")[0] == 404
    assert call(dev, owner_session, path=org_override_path, method="DELETE")[0] == 204
    assert branding_config(organization_authorize_url)["branding"] == {**app_branding, "logo_url": logo_url}
    assert call(dev, owner_session, path=app_override_path, method="DELETE")[0] == 204
    assert branding_config(authorize_url)["branding"] == {**branding, "logo_url": logo_url}
    assert call(dev, owner_session, path=branding_path, method="DELETE")[0] == 204
    assert call(dev, reader_session, path=branding_path, method="DELETE")[0] == 403
    with urlopen(f"{base}/browser/login-config?{query}", timeout=5) as response:
        assert json.loads(response.read())["branding"]["logo_url"] is None
    try:
        urlopen(base + logo_url, timeout=5)
        raise AssertionError("cleared branding logo remained public")
    except HTTPError as error:
        assert error.code == 404
        error.read()
    assert sql(f"SELECT count(*) FROM audit_events WHERE tenant_id='{a}' AND actor_id='{owner}' "
               "AND action LIKE 'realm.login_branding.%';").stdout.strip() == "7"
    duplicate_context = f"/realms/{dev}/protocol/openid-connect/auth?client_id={branding_app['client_id']}&client_id={branding_app['client_id']}"
    try:
        branding_config(duplicate_context)
        raise AssertionError("duplicate client_id branding context was accepted")
    except HTTPError as error:
        assert error.code == 400
        error.read()
    assert call(dev, owner_session, {
        "action": "disable", "expected_revision": 0, "confirm_client_id": branding_app["client_id"],
    }, path=f"applications/{branding_app['id']}/lifecycle")[0] == 204
    assert call(dev, owner_session, {
        "action": "delete", "expected_revision": 1, "confirm_client_id": branding_app["client_id"],
    }, path=f"applications/{branding_app['id']}/lifecycle")[0] == 204
    print("PASS: application/organization branding isolation, precedence, reset-to-inherit, duplicate-hint rejection and audit")

    status, live_app = call(dev, owner_session, {
        "name": "live-browser-fixture", "application_type": "spa",
        "redirect_uris": [https_origin + "/dashboard/test-login"],
    }, path="applications")
    assert status == 201
    status, browser_logo = call(dev, owner_session,
        {"data_base64": base64.b64encode(test_png()).decode("ascii")},
        path="/buyer-api/branding/logo", method="PUT")
    assert status == 201
    status, _ = call(dev, owner_session, {"domain": "localhost"},
                     path="/buyer-api/domains", method="POST")
    assert status == 201
    return {"WEB_TEST_REALM": dev, "WEB_TEST_SESSION": owner_session,
            "WEB_TEST_CLIENT_ID": live_app["client_id"]}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--web", action="store_true", help="also run Playwright against the live API proxy")
    run(parser.parse_args().web)
