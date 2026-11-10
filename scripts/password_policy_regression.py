#!/usr/bin/env python3
"""GAP-BREACHED-PW: password complexity, reuse history and breached-password checks against a
disposable PostgreSQL cluster, the real API binary and a local HTTPS mock of the Have I Been Pwned
range API. Requires PG_BIN and a built `backend/target/debug/identity-api`.
Fixture passwords are random or synthetic; nothing secret is printed.
"""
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

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "http://localhost:3000"
BREACHED = "Breached-Password-2024!"


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_args, **_kwargs):
        return None


HTTP = urllib.request.build_opener(NoRedirect)


def sha1_hex(value):
    return hashlib.sha1(value.encode()).hexdigest().upper()


class RangeMock:
    """Serves /range/<prefix> like the HIBP API: padded, counts after a colon."""

    def __init__(self, cert, key):
        self.mode = "ok"
        self.requests = []
        mock = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                mock.requests.append({"path": self.path, "headers": dict(self.headers)})
                if mock.mode == "slow":
                    time.sleep(4)
                if mock.mode == "down":
                    self.send_response(503)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                prefix = self.path.rsplit("/", 1)[-1]
                lines = [f"{secrets.token_hex(17).upper()[:35]}:0" for _ in range(20)]
                breached = sha1_hex(BREACHED)
                if prefix == breached[:5]:
                    lines.insert(7, f"{breached[5:]}:42")
                body = "\r\n".join(lines).encode()
                try:
                    self.send_response(200)
                    self.send_header("Content-Type", "text/plain")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                except OSError:
                    pass

            def log_message(self, *_args):
                pass

        self.port = free_port()
        self.server = ThreadingHTTPServer(("127.0.0.1", self.port), Handler)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(cert, key)
        self.server.socket = context.wrap_socket(self.server.socket, server_side=True)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()


def main():
    pg_bin = Path(os.environ["PG_BIN"])
    pg_port, api_port = free_port(), free_port()
    admin_token = secrets.token_hex(32)
    with tempfile.TemporaryDirectory(prefix="identity-password-policy-") as tmp:
        tmp = Path(tmp)
        cert, key = tmp / "range.crt", tmp / "range.key"
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                        "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost",
                        # OpenSSL 3 marks self-signed certificates CA:TRUE, which rustls refuses as a server certificate.
                        "-addext", "basicConstraints=critical,CA:FALSE",
                        "-keyout", key, "-out", cert], check=True, capture_output=True)
        mock = RangeMock(cert, key)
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
            "BREACHED_PASSWORD_RANGE_URL": f"https://localhost:{mock.port}/range/",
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
            exercise(tmp, pg_bin, pg_port, api_port, admin_token, mock, start, stop)
        finally:
            stop()
            mock.server.shutdown()
            subprocess.run(pg_ctl + ["-m", "fast", "-w", "stop"], check=True, stdout=subprocess.DEVNULL)


def exercise(tmp, pg_bin, pg_port, api_port, admin_token, mock, start, stop):
    base = f"http://127.0.0.1:{api_port}"
    admin = {"Authorization": f"Bearer {admin_token}"}

    def sql(statement):
        result = subprocess.run([pg_bin / "psql", "-XAtq", "-h", str(tmp), "-p", str(pg_port), "-U", "identity",
                                 "-d", "postgres", "-v", "ON_ERROR_STOP=1"],
                                input=statement, text=True, capture_output=True)
        assert result.returncode == 0, result.stderr
        return result.stdout.strip()

    def call(method, path, data=None, headers=None, form=False):
        headers = dict(headers or {})
        body = None
        if data is not None:
            headers["Content-Type"] = "application/x-www-form-urlencoded" if form else "application/json"
            body = (urllib.parse.urlencode(data) if form else json.dumps(data)).encode()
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
        return response.code, parsed

    def expect(response, status, label):
        assert response[0] == status, f"{label}: expected {status}, got {response[0]} {str(response[1])[:300]}"
        return response[1]

    tenant = expect(call("POST", "/v1/tenants", {"slug": "pw-" + uuid4().hex[:8]}, admin), 201, "tenant")["id"]
    realm = expect(call("POST", "/v1/realms", {"tenant_id": tenant, "name": "pw"}, admin), 201, "realm")["id"]
    expect(call("POST", "/v1/clients", {"realm_id": realm, "client_id": "pw-app",
                                        "redirect_uris": ["https://app.example/cb"]}, admin), 201, "client")
    owner, reader, member, org, role = (str(uuid4()) for _ in range(5))
    owner_session, reader_session, member_session = (secrets.token_hex(48) for _ in range(3))
    digest = {t: hashlib.sha256(t.encode()).hexdigest() for t in (owner_session, reader_session, member_session)}
    sql(f"""
        INSERT INTO users(id,tenant_id,username) VALUES ('{owner}','{tenant}','owner'),('{reader}','{tenant}','reader'),
          ('{member}','{tenant}','member');
        INSERT INTO organizations(id,tenant_id,name) VALUES ('{org}','{tenant}','Root');
        INSERT INTO memberships(tenant_id,user_id,organization_id) VALUES ('{tenant}','{owner}','{org}'),('{tenant}','{reader}','{org}');
        INSERT INTO roles(id,tenant_id,name,workspace_operator) VALUES ('{role}','{tenant}','Workspace owner',true);
        INSERT INTO role_permissions(tenant_id,role_id,permission) VALUES ('{tenant}','{role}','admin:authentication:manage');
        INSERT INTO role_assignments(tenant_id,role_id,user_id,organization_id,scope) VALUES ('{tenant}','{role}','{owner}','{org}','subtree');
        INSERT INTO user_sessions(tenant_id,user_id,token_hash,expires_at) VALUES
          ('{tenant}','{owner}',decode('{digest[owner_session]}','hex'),now()+interval '1 hour'),
          ('{tenant}','{reader}',decode('{digest[reader_session]}','hex'),now()+interval '1 hour');
    """)

    def policy_call(method, data=None, session=owner_session, origin=True):
        headers = {"Cookie": f"identity_session={session}"}
        if origin:
            headers["Origin"] = ORIGIN
        return call(method, f"/realms/{realm}/buyer-api/security-policy", data, headers)

    # ------------------------------------------------------------ policy API
    current = expect(policy_call("GET"), 200, "policy")
    assert current["password_min_character_classes"] == 1 and current["password_history"] == 0
    assert current["breached_password_check"] == "off"
    legacy = {k: current[k] for k in ("password_min_bytes", "session_lifetime_minutes", "login_max_attempts",
                                      "login_window_minutes", "login_lockout_minutes")}
    expect(policy_call("PUT", legacy), 204, "policy written by an older client")
    assert expect(policy_call("GET"), 200, "policy")["breached_password_check"] == "off"
    for bad, status in [({**current, "password_min_character_classes": 5}, 400),
                        ({**current, "password_min_character_classes": 0}, 400),
                        ({**current, "password_history": 13}, 400),
                        ({**current, "password_history": -1}, 400),
                        ({**current, "breached_password_check": "sometimes"}, 422)]:
        assert policy_call("PUT", bad)[0] == status, bad
    strict = {**current, "password_min_character_classes": 3, "password_history": 3,
              "breached_password_check": "fail_closed"}
    assert policy_call("PUT", strict, session=reader_session)[0] == 403
    assert policy_call("PUT", strict, origin=False)[0] == 403
    expect(policy_call("PUT", strict), 204, "strict policy")
    assert expect(policy_call("GET"), 200, "policy") == strict
    audited = sql(f"SELECT details FROM audit_events WHERE tenant_id='{tenant}' AND action='tenant.security_policy.updated' "
                  f"ORDER BY recorded_at DESC, id DESC LIMIT 1;")
    assert json.loads(audited) == strict
    print("PASS: tenant password policy API validates complexity, history and breach mode; older clients default the new fields; permission, CSRF and audit enforced")

    # ------------------------------------------------------------ sign-up: complexity and breach
    stop()
    start({"SELF_SIGNUP_REALM": realm})
    return_to = f"/realms/{realm}/protocol/openid-connect/auth?client_id=pw-app&response_type=code"

    def signup(username, password):
        return call("POST", "/browser/signup", {"return_to": return_to, "username": username, "password": password,
                                                "password_confirm": password}, {"Origin": ORIGIN}, form=True)[0]

    def exists(username):
        return sql(f"SELECT count(*) FROM users WHERE tenant_id='{tenant}' AND username='{username}';") == "1"

    def last_check():
        return sql(f"SELECT actor_kind||'|'||(details->>'source')||'|'||(details->>'outcome') FROM audit_events "
                   f"WHERE tenant_id='{tenant}' AND action='password.breach_check' ORDER BY recorded_at DESC, id DESC LIMIT 1;")

    assert signup("simple", "onlylowercaseletters") == 400 and not exists("simple")
    assert mock.requests == [], "complexity failures never reach the breach service"
    assert signup("breached", BREACHED) == 400 and not exists("breached")
    assert last_check() == "system|sign_up|breached"
    request = mock.requests[-1]
    full = sha1_hex(BREACHED)
    assert request["path"] == f"/range/{full[:5]}", "only the 5-character SHA-1 prefix is sent"
    assert full[5:] not in json.dumps(request) and BREACHED not in json.dumps(request)
    assert {k.lower(): v for k, v in request["headers"].items()}.get("add-padding") == "true"
    assert signup("clean", "Clean-Password-" + secrets.token_hex(6)) == 303 and exists("clean")
    assert last_check() == "system|sign_up|clean"
    for mode in ("down", "slow"):
        mock.mode = mode
        assert signup(f"closed-{mode}", "Another-Password-" + secrets.token_hex(6)) == 503, mode
        assert not exists(f"closed-{mode}") and last_check() == "system|sign_up|unavailable_denied"
    expect(policy_call("PUT", {**strict, "breached_password_check": "fail_open"}), 204, "fail open")
    mock.mode = "down"
    assert signup("open", "Open-Password-" + secrets.token_hex(6)) == 303 and exists("open")
    assert last_check() == "system|sign_up|unavailable_allowed"
    mock.mode = "ok"
    assert signup("breached-open", BREACHED) == 400 and not exists("breached-open"), "breached is refused in either mode"
    print("PASS: sign-up enforces character classes, refuses breached passwords using only a 5-character SHA-1 prefix, fails closed or open per policy, and audits each check")

    # ------------------------------------------------------------ change: history and breach
    passwords = ["First-Password-" + secrets.token_hex(4), "Second-Password-" + secrets.token_hex(4),
                 "Third-Password-" + secrets.token_hex(4), "Fourth-Password-" + secrets.token_hex(4)]
    expect(call("POST", "/v1/credentials/password", {"tenant_id": tenant, "user_id": member, "password": passwords[0]},
                admin), 204, "initial password")
    # Setting a password ends existing sessions, so the member signs in afterwards.
    sql(f"INSERT INTO user_sessions(tenant_id,user_id,token_hash,expires_at) VALUES "
        f"('{tenant}','{member}',decode('{digest[member_session]}','hex'),now()+interval '1 hour');")

    def change(current_password, new_password):
        return call("POST", f"/realms/{realm}/account-api/password",
                    {"current_password": current_password, "new_password": new_password},
                    {"Cookie": f"identity_session={member_session}", "Origin": ORIGIN})[0]

    first = call("POST", f"/realms/{realm}/account-api/password",
                 {"current_password": passwords[0], "new_password": passwords[0]},
                 {"Cookie": f"identity_session={member_session}", "Origin": ORIGIN})
    assert first[0] == 400, f"current password is part of history: {first}"
    assert change(passwords[0], passwords[1]) == 204
    assert change(passwords[1], passwords[0]) == 400, "previous password is refused"
    assert change(passwords[1], BREACHED) == 400 and last_check() == f"user|change|breached"
    assert change(passwords[1], passwords[2]) == 204
    assert change(passwords[2], passwords[3]) == 204
    assert change(passwords[3], passwords[1]) == 400, "second-to-last previous password is still within 3"
    stored = sql(f"SELECT count(*), bool_and(password_hash LIKE '$argon2%') FROM user_password_history "
                 f"WHERE tenant_id='{tenant}' AND user_id='{member}';")
    assert stored == "2|t", stored
    assert change(passwords[3], passwords[0]) == 204, "passwords older than the last 3 may be reused"
    assert sql(f"SELECT count(*) FROM user_password_history WHERE tenant_id='{tenant}' AND user_id='{member}';") == "2"
    expect(policy_call("PUT", {**strict, "password_history": 0}), 204, "history off")
    assert sql(f"SELECT count(*) FROM user_password_history WHERE tenant_id='{tenant}';") == "0", "lowering history prunes at once"
    assert change(passwords[0], passwords[3]) == 204
    assert sql(f"SELECT count(*) FROM user_password_history WHERE tenant_id='{tenant}';") == "0", "history 0 stores nothing"
    print("PASS: password change refuses the last N passwords (current included), stores only Argon2 hashes, prunes when the policy is lowered, and refuses breached passwords")

    # ------------------------------------------------------------ email reset
    expect(policy_call("PUT", strict), 204, "strict policy again")
    sql(f"UPDATE users SET email='member@example.test',email_verified=true WHERE tenant_id='{tenant}' AND id='{member}';")

    def reset(password):
        key = secrets.token_hex(32)
        sql(f"INSERT INTO action_tokens(token_hash,kind,tenant_id,user_id,realm_id,email,expires_at) VALUES "
            f"(sha256(convert_to('{key}','UTF8')),'reset_password','{tenant}','{member}','{realm}','member@example.test',"
            f"now()+interval '10 minutes');")
        return call("POST", "/browser/reset-password/confirm", {"key": key, "password": password,
                                                                 "password_confirm": password},
                    {"Origin": ORIGIN}, form=True)[0]

    assert reset("lowercaseonlypassword") == 400
    assert reset(BREACHED) == 400 and last_check() == "user|reset|breached"
    assert reset(passwords[3]) == 400, "reset refuses the current password"
    mock.mode = "down"
    expect(policy_call("PUT", strict), 204, "fail closed")
    assert reset("Reset-Password-" + secrets.token_hex(4)) == 503 and last_check() == "user|reset|unavailable_denied"
    mock.mode = "ok"
    assert reset("Reset-Password-" + secrets.token_hex(4)) == 200 and last_check() == "user|reset|clean"
    assert sql(f"SELECT count(*) FROM user_password_history WHERE tenant_id='{tenant}' AND user_id='{member}';") == "1"
    assert sql(f"SELECT count(*) FROM audit_events WHERE tenant_id='{tenant}' AND action='password.breach_check' "
               f"AND (details::text LIKE '%{sha1_hex(BREACHED)[:5]}%' OR details::text LIKE '%-Password-%');") == "0"
    print("PASS: email reset applies complexity, breach and history rules; breach-check audit records hold no password, hash or prefix")


if __name__ == "__main__":
    main()
