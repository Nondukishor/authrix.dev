#!/usr/bin/env python3
"""GAP-HOOKS and ACTIONS-01: signed extensibility hooks, durable webhook delivery and versioned code
actions against a disposable PostgreSQL cluster, the real API binary and a local HTTPS hook receiver.

Requires PG_BIN (directory with initdb/pg_ctl/psql), a built `backend/target/debug/identity-api`, and
ACTION_RUNNER_PATH: an absolute path to a Linux `identity-action-runner` (on macOS use
`scripts/action-runner-docker.sh` after building the `action-runner` Docker target).
The receiver verifies every delivery's HMAC signature, timestamp window and unique (delivery id,
attempt). Never prints passwords, secrets, codes or tokens.
"""
import base64
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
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
CALLBACK = "https://app.example/cb"
WINDOW = 300
# (module (import "env" "fetch" (func)) (memory (export "memory") 1)
#   (func (export "alloc") (param i32) (result i32) i32.const 0)
#   (func (export "run") (param i32 i32) (result i64) i64.const 0))
IMPORT_MODULE_HEX = "0061736d01000000010f0360000060017f017f60027f7f017e020d0103656e76056665746368000003030201020503010001071803066d656d6f7279020005616c6c6f6300010372756e00020a0b02040041000b040042000b"


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_args, **_kwargs):
        return None


HTTP = urllib.request.build_opener(NoRedirect)


class Receiver:
    """Scriptable hook endpoint. `modes[path]` picks the answer; deliveries are verified."""

    def __init__(self, cert, key):
        self.lock = threading.Lock()
        self.secrets = {}
        self.modes = {}
        self.seen_ids = set()
        self.deliveries = []
        self.failures = []
        receiver = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                body = self.rfile.read(int(self.headers.get("Content-Length", "0")))
                receiver.handle(self, body)

            def log_message(self, *_args):
                pass

        self.port = free_port()
        self.server = ThreadingHTTPServer(("127.0.0.1", self.port), Handler)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(cert, key)
        self.server.socket = context.wrap_socket(self.server.socket, server_side=True)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def url(self, path):
        return f"https://localhost:{self.port}{path}"

    @staticmethod
    def verify(secret, header, body, now):
        try:
            fields = dict(part.split("=", 1) for part in header.split(","))
            timestamp = int(fields["t"])
            mac = bytes.fromhex(fields["v1"])
        except (KeyError, ValueError):
            return False
        expected = hmac.new(secret.encode(), f"{timestamp}.".encode() + body, hashlib.sha256).digest()
        return abs(now - timestamp) <= WINDOW and hmac.compare_digest(mac, expected)

    def handle(self, request, body):
        path = request.path
        with self.lock:
            secret = self.secrets.get(path)
            mode = self.modes.get(path, "allow")
            payload = json.loads(body)
            attempt = request.headers.get("Identity-Delivery-Attempt", "")
            ok = (secret is not None
                  and self.verify(secret, request.headers.get("Identity-Signature", ""), body, int(time.time()))
                  and payload["id"] == request.headers.get("Identity-Delivery-Id")
                  and payload["hook_id"] == request.headers.get("Identity-Hook-Id")
                  and attempt.isdigit()
                  # Retries and redeliveries reuse the delivery id (receivers deduplicate on it),
                  # but a signature must never be replayed.
                  and request.headers.get("Identity-Signature", "") not in self.seen_ids)
            self.seen_ids.add(request.headers.get("Identity-Signature", ""))
            self.deliveries.append({"path": path, "payload": payload, "verified": ok, "raw": body,
                                    "attempt": int(attempt) if attempt.isdigit() else None,
                                    "signature": request.headers.get("Identity-Signature", "")})
            if not ok:
                self.failures.append(path)
        if mode == "slow":
            time.sleep(1.5)
        answers = {
            "allow": (200, {"allow": True}),
            "deny": (200, {"allow": False, "reason": "blocked by policy"}),
            "claims": (200, {"allow": True, "claims": {"plan": "gold", "https://example.test/roles": ["editor"]}}),
            "exchange_claims": (200, {"allow": True, "claims": {"delegated": True}}),
            "reserved": (200, {"allow": True, "claims": {"sub": "attacker"}}),
            "tier_claim": (200, {"allow": True, "claims": {"tier": "from-webhook"}}),
            "error": (500, {"allow": True}),
            "garbage": (200, "not json"),
            "slow": (200, {"allow": True}),
        }
        status, answer = answers[mode]
        data = answer.encode() if isinstance(answer, str) else json.dumps(answer).encode()
        try:
            request.send_response(status)
            request.send_header("Content-Type", "application/json")
            request.send_header("Content-Length", str(len(data)))
            request.end_headers()
            request.wfile.write(data)
        except OSError:
            pass  # the API gave up first (timeout)

    def count(self, path):
        with self.lock:
            return sum(1 for d in self.deliveries if d["path"] == path)

    def last(self, path):
        with self.lock:
            return [d for d in self.deliveries if d["path"] == path][-1]

    def wait(self, path, count, label):
        for _ in range(50):
            if self.count(path) >= count:
                return self.last(path)
            time.sleep(0.1)
        raise AssertionError(f"{label}: expected {count} deliveries to {path}, got {self.count(path)}")


def main():
    pg_bin = Path(os.environ["PG_BIN"])
    pg_port, api_port = free_port(), free_port()
    admin_token = secrets.token_hex(32)
    with tempfile.TemporaryDirectory(prefix="identity-hooks-") as tmp:
        tmp = Path(tmp)
        cert, key = tmp / "hook.crt", tmp / "hook.key"
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                        "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost",
                        # OpenSSL 3 marks self-signed certificates CA:TRUE, which rustls refuses as a server certificate.
                        "-addext", "basicConstraints=critical,CA:FALSE",
                        "-keyout", key, "-out", cert], check=True, capture_output=True)
        receiver = Receiver(cert, key)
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
            "ACTION_RUNNER_PATH": os.environ["ACTION_RUNNER_PATH"],
            "HOME": os.environ.get("HOME", ""),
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
            exercise(tmp, pg_bin, pg_port, api_port, admin_token, receiver, start, stop, env)
        finally:
            stop()
            receiver.server.shutdown()
            subprocess.run(pg_ctl + ["-m", "fast", "-w", "stop"], check=True, stdout=subprocess.DEVNULL)


def exercise(tmp, pg_bin, pg_port, api_port, admin_token, receiver, start, stop, env):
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
            response = HTTP.open(request, timeout=15)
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

    def jwt_claims(token):
        payload = token.split(".")[1]
        return json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))

    def outcomes(hook):
        return sql(f"SELECT string_agg(details->>'outcome', ',' ORDER BY recorded_at, id) FROM audit_events "
                   f"WHERE action='hook.delivered' AND resource_id='{hook}';").split(",")

    # ------------------------------------------------------------ fixture
    tenant = expect(call("POST", "/v1/tenants", {"slug": "hooks-" + uuid4().hex[:8]}, admin), 201, "tenant")["id"]
    realm = expect(call("POST", "/v1/realms", {"tenant_id": tenant, "name": "hooks"}, admin), 201, "realm")["id"]
    other_tenant = expect(call("POST", "/v1/tenants", {"slug": "hooks-other-" + uuid4().hex[:8]}, admin), 201, "tenant")["id"]
    other_realm = expect(call("POST", "/v1/realms", {"tenant_id": other_tenant, "name": "other"}, admin), 201, "realm")["id"]
    app = expect(call("POST", "/v1/clients", {"realm_id": realm, "client_id": "hooks-app", "redirect_uris": [CALLBACK],
                                              "confidential": True}, admin), 201, "client")
    target = expect(call("POST", "/v1/clients", {"realm_id": realm, "client_id": "hooks-api", "redirect_uris": [CALLBACK],
                                                 "confidential": True}, admin), 201, "target client")
    expect(call("POST", f"/v1/realms/{realm}/exchange-permissions",
                {"source_client": app["id"], "target_client": target["id"]}, admin), 201, "exchange permission")

    owner, reader, other_owner, org, other_org, role, other_role = (str(uuid4()) for _ in range(7))
    owner_session, reader_session, other_session = (secrets.token_hex(48) for _ in range(3))
    digest = {t: hashlib.sha256(t.encode()).hexdigest() for t in (owner_session, reader_session, other_session)}
    sql(f"""
        INSERT INTO users(id,tenant_id,username) VALUES ('{owner}','{tenant}','owner'),('{reader}','{tenant}','reader'),
          ('{other_owner}','{other_tenant}','other-owner');
        INSERT INTO organizations(id,tenant_id,name) VALUES ('{org}','{tenant}','Root'),('{other_org}','{other_tenant}','Root');
        INSERT INTO memberships(tenant_id,user_id,organization_id) VALUES ('{tenant}','{owner}','{org}'),
          ('{tenant}','{reader}','{org}'),('{other_tenant}','{other_owner}','{other_org}');
        INSERT INTO roles(id,tenant_id,name,workspace_operator) VALUES ('{role}','{tenant}','Workspace owner',true),('{other_role}','{other_tenant}','Workspace owner',true);
        INSERT INTO role_permissions(tenant_id,role_id,permission) VALUES
          ('{tenant}','{role}','admin:authentication:manage'),('{other_tenant}','{other_role}','admin:authentication:manage');
        INSERT INTO role_assignments(tenant_id,role_id,user_id,organization_id,scope) VALUES
          ('{tenant}','{role}','{owner}','{org}','subtree'),('{other_tenant}','{other_role}','{other_owner}','{other_org}','subtree');
        INSERT INTO user_sessions(tenant_id,user_id,token_hash,expires_at) VALUES
          ('{tenant}','{owner}',decode('{digest[owner_session]}','hex'),now()+interval '1 hour'),
          ('{tenant}','{reader}',decode('{digest[reader_session]}','hex'),now()+interval '1 hour'),
          ('{other_tenant}','{other_owner}',decode('{digest[other_session]}','hex'),now()+interval '1 hour');
    """)

    def manage(method, path, data=None, session=owner_session, on_realm=realm, origin=True):
        headers = {"Cookie": f"identity_session={session}"} if session else {}
        if origin:
            headers["Origin"] = ORIGIN
        return call(method, f"/realms/{on_realm}/buyer-api/hooks{path}", data, headers)

    # ------------------------------------------------------------ management API
    assert manage("GET", "", session=None)[0] == 401
    assert manage("GET", "", session=reader_session)[0] == 403
    assert manage("GET", "", on_realm=other_realm)[0] == 403
    assert manage("POST", "", {"trigger": "post_login", "url": receiver.url("/login")}, origin=False)[0] == 403
    assert manage("POST", "", {"trigger": "post_login", "url": receiver.url("/login")}, session=reader_session)[0] == 403
    for bad, status in [
        ({"trigger": "post_login", "url": "http://localhost/login"}, 400),
        ({"trigger": "post_login", "url": "https://127.0.0.1/login"}, 400),
        ({"trigger": "post_login", "url": "https://169.254.169.254/latest/meta-data"}, 400),
        ({"trigger": "post_login", "url": "https://user:pw@localhost/login"}, 400),
        ({"trigger": "post_login", "url": receiver.url("/login"), "timeout_ms": 50}, 400),
        ({"trigger": "post_login", "url": receiver.url("/login"), "timeout_ms": 60000}, 400),
        ({"trigger": "on_anything", "url": receiver.url("/login")}, 422),
        ({"trigger": "post_login", "url": receiver.url("/login"), "secret": "mine"}, 422),
    ]:
        assert manage("POST", "", bad)[0] == status, bad
    created = {}
    for trigger, path, timeout in [("pre_registration", "/pre", 1000), ("post_registration", "/post-reg", 1000),
                                   ("post_login", "/login", 400), ("post_change_password", "/post-pw", 1000),
                                   ("credentials_exchange", "/exchange", 1000)]:
        body = expect(manage("POST", "", {"trigger": trigger, "url": receiver.url(path), "timeout_ms": timeout}),
                      201, f"create {trigger}")
        assert body["secret"].startswith("whsec_") and body["hook"]["trigger"] == trigger and body["hook"]["enabled"]
        receiver.secrets[path] = body["secret"]
        created[trigger] = body["hook"]["id"]
    assert manage("POST", "", {"trigger": "post_login", "url": receiver.url("/again")})[0] == 409
    listed = expect(manage("GET", ""), 200, "list")
    assert {h["trigger"] for h in listed} == set(created) and "secret" not in json.dumps(listed)
    for secret in receiver.secrets.values():
        assert sql(f"SELECT count(*) FROM realm_hooks WHERE position(convert_to('{secret}','UTF8') in encrypted_secret)>0;") == "0"
    other_hook = expect(manage("POST", "", {"trigger": "post_change_password", "url": receiver.url("/other-pw")},
                               session=other_session, on_realm=other_realm), 201, "other tenant hook")
    receiver.secrets["/other-pw"] = other_hook["secret"]
    assert manage("PATCH", f"/{other_hook['hook']['id']}", {"enabled": False})[0] == 404
    assert manage("DELETE", f"/{other_hook['hook']['id']}")[0] == 404
    assert manage("GET", f"/{other_hook['hook']['id']}/deliveries")[0] == 404
    assert manage("PATCH", f"/{created['post_login']}", {"trigger": "pre_registration"})[0] == 422
    print("PASS: hook management requires session, CSRF origin, permission and tenant; validates HTTPS public targets and timeouts; one hook per trigger; secrets shown once and stored encrypted")

    # ------------------------------------------------------------ pre/post registration
    start_env = {"SELF_SIGNUP_REALM": realm}
    stop()
    start(start_env)

    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")

    def auth_path():
        query = {"client_id": "hooks-app", "redirect_uri": CALLBACK, "response_type": "code", "scope": "openid",
                 "code_challenge": challenge, "code_challenge_method": "S256", "state": secrets.token_hex(8)}
        return f"/realms/{realm}/protocol/openid-connect/auth?" + urllib.parse.urlencode(query)

    def signup(username):
        password = "Hook-fixture-password-" + secrets.token_hex(8)
        response = call("POST", "/browser/signup", {"return_to": auth_path(), "username": username, "password": password,
                                                  "password_confirm": password}, {"Origin": ORIGIN}, form=True)
        if os.environ.get("HOOKS_DEBUG"):
            print("signup", username, response[0], str(response[1])[:200])
        return response[0], password

    def user_exists(username):
        return sql(f"SELECT count(*) FROM users WHERE tenant_id='{tenant}' AND username='{username}';") == "1"

    receiver.modes["/pre"] = "deny"
    assert signup("denied-user")[0] == 403 and not user_exists("denied-user")
    pre = receiver.last("/pre")
    assert pre["verified"] and pre["payload"]["trigger"] == "pre_registration"
    assert pre["payload"]["event"]["user"] == {"username": "denied-user"} and pre["payload"]["realm_id"] == realm
    assert "password" not in pre["raw"].decode().lower()
    for mode in ("slow", "error", "garbage"):
        receiver.modes["/pre"] = mode
        assert signup(f"{mode}-user")[0] == 403 and not user_exists(f"{mode}-user"), mode
    receiver.modes["/pre"] = "allow"
    status, member_password = signup("member")
    assert status == 303 and user_exists("member")
    assert outcomes(created["pre_registration"]) == ["denied", "timeout", "http_error", "invalid_response", "allowed"]
    post = receiver.wait("/post-reg", 1, "post-registration")
    member = sql(f"SELECT id FROM users WHERE tenant_id='{tenant}' AND username='member';")
    assert post["verified"] and post["payload"]["event"]["user"] == {"id": member, "username": "member"}
    assert receiver.count("/post-reg") == 1, "denied sign-ups must not notify"
    print("PASS: pre-registration denies on deny, timeout, HTTP error and malformed answers (no user created); post-registration notifies once after a successful sign-up")

    # ------------------------------------------------------------ post-login
    jar = {}

    def browser(method, path, data=None):
        headers = {"Cookie": "; ".join(f"{k}={v}" for k, v in jar.items())} if jar else {}
        if method == "POST":
            headers["Origin"] = ORIGIN
        response = call(method, path, data, headers, form=data is not None)
        for line in response[2].get_all("Set-Cookie") or []:
            name, _, rest = line.partition("=")
            jar[name.strip()] = rest.split(";", 1)[0]
        return response

    def code():
        path = auth_path()
        for _ in range(12):
            response = browser("GET", path)
            if response[0] in (302, 303):
                location = response[2]["Location"]
                if location.startswith(CALLBACK):
                    return dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(location).query))["code"]
                path = location
                continue
            if path.startswith("/browser/login"):
                return_to = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(path).query))["return_to"]
                path = browser("POST", "/browser/login", {"username": "member", "password": member_password,
                                                          "return_to": return_to})[2]["Location"]
                continue
            if path.startswith("/browser/consent"):
                csrf = re.search(r"name='csrf' value='([0-9a-f]+)'", response[1]).group(1)
                path = browser("POST", "/browser/consent", {"csrf": csrf, "decision": "approve"})[2]["Location"]
                continue
            raise AssertionError(f"unexpected page {path} {response[0]}")
        raise AssertionError("redirect loop")

    def token(data, client=app):
        return call("POST", f"/realms/{realm}/protocol/openid-connect/token",
                    {"client_id": client["client_id"], "client_secret": client["client_secret"], **data}, form=True)

    def exchange_code():
        return token({"grant_type": "authorization_code", "code": code(), "redirect_uri": CALLBACK,
                      "code_verifier": verifier})

    def introspect(value, client=app):
        return expect(call("POST", f"/realms/{realm}/protocol/openid-connect/token/introspect",
                           {"client_id": client["client_id"], "client_secret": client["client_secret"], "token": value},
                           form=True), 200, "introspect")

    login_hook = created["post_login"]
    for mode, outcome in [("deny", "denied"), ("reserved", "reserved_claim"), ("slow", "timeout"),
                          ("error", "http_error"), ("garbage", "invalid_response")]:
        receiver.modes["/login"] = mode
        issued_code = code()
        assert token({"grant_type": "authorization_code", "code": issued_code, "redirect_uri": CALLBACK,
                      "code_verifier": verifier})[0] == 400, mode
        assert outcomes(login_hook)[-1] == outcome, (mode, outcomes(login_hook))
        assert sql(f"SELECT consumed_at IS NOT NULL FROM oauth_codes WHERE code_hash=sha256(convert_to('{issued_code}','UTF8'));") == "t"
    receiver.modes["/login"] = "claims"
    tokens = expect(exchange_code(), 200, "post-login with claims")
    login = receiver.last("/login")
    assert login["verified"]
    event = login["payload"]["event"]
    assert event["user"]["id"] == member and event["client"] == {"client_id": "hooks-app"} and event["scope"] == "openid"
    assert event["authentication"]["amr"] == ["pwd"] and "password" not in login["raw"].decode().lower()
    id_claims = jwt_claims(tokens["id_token"])
    assert id_claims["plan"] == "gold" and id_claims["https://example.test/roles"] == ["editor"]
    assert id_claims["sub"] == member and id_claims["aud"] == "hooks-app"
    access = introspect(tokens["access_token"])
    assert access["active"] and access["plan"] == "gold" and access["sub"] == member
    refreshed = expect(token({"grant_type": "refresh_token", "refresh_token": tokens["refresh_token"]}), 200, "refresh")
    assert introspect(refreshed["access_token"])["plan"] == "gold"
    assert receiver.count("/login") == 6, "refresh rotation does not call the hook"
    print("PASS: post-login denies on deny, reserved claim, timeout, HTTP error and malformed answers (code consumed); custom claims reach the ID token, introspection and refreshed tokens; reserved claims untouched")

    # signature, rotation, tamper and runtime SSRF
    old_secret = receiver.secrets["/login"]
    rotated = expect(manage("POST", f"/{login_hook}/rotate-secret"), 200, "rotate")
    assert rotated["secret"] != old_secret
    receiver.secrets["/login"] = rotated["secret"]
    expect(exchange_code(), 200, "login after rotation")
    after = receiver.last("/login")
    assert after["verified"] and not Receiver.verify(old_secret, after["signature"], after["raw"], int(time.time()))
    assert not Receiver.verify(rotated["secret"], after["signature"], after["raw"], int(time.time()) + WINDOW + 5)
    assert receiver.failures == [], receiver.failures
    sql(f"UPDATE realm_hooks SET encrypted_secret=set_byte(encrypted_secret,20,get_byte(encrypted_secret,20)#1) WHERE id='{login_hook}';")
    deliveries_before = receiver.count("/login")
    assert exchange_code()[0] == 400 and outcomes(login_hook)[-1] == "secret_unavailable"
    assert receiver.count("/login") == deliveries_before
    rotated = expect(manage("POST", f"/{login_hook}/rotate-secret"), 200, "rotate")
    receiver.secrets["/login"] = rotated["secret"]
    sql(f"UPDATE realm_hooks SET url='https://127.0.0.1:{receiver.port}/login' WHERE id='{login_hook}';")
    assert exchange_code()[0] == 400 and outcomes(login_hook)[-1] == "insecure_url"
    assert receiver.count("/login") == deliveries_before
    expect(manage("PATCH", f"/{login_hook}", {"url": receiver.url("/login"), "enabled": False}), 200, "disable")
    tokens = expect(exchange_code(), 200, "disabled hook is skipped")
    assert "plan" not in jwt_claims(tokens["id_token"]) and receiver.count("/login") == deliveries_before
    print("PASS: rotation replaces the signing secret; old secret and stale timestamps fail verification; undecryptable secret and internal target deny without contacting anyone; disabled hooks are skipped")

    # ------------------------------------------------------------ credentials exchange
    def exchange(subject):
        return token({"grant_type": "urn:ietf:params:oauth:grant-type:token-exchange", "subject_token": subject,
                      "subject_token_type": "urn:ietf:params:oauth:token-type:access_token", "audience": "hooks-api"})

    subject = tokens["access_token"]
    receiver.modes["/exchange"] = "deny"
    assert exchange(subject)[0] == 400
    receiver.modes["/exchange"] = "reserved"
    assert exchange(subject)[0] == 400
    receiver.modes["/exchange"] = "exchange_claims"
    exchanged = expect(exchange(subject), 200, "exchange")
    details = introspect(exchanged["access_token"], target)
    assert details["active"] and details["delegated"] is True and details["client_id"] == "hooks-api"
    delivery = receiver.last("/exchange")
    assert delivery["verified"] and delivery["payload"]["event"]["audience"] == "hooks-api"
    assert outcomes(created["credentials_exchange"]) == ["denied", "reserved_claim", "allowed"]
    print("PASS: credentials-exchange hook denies or adds non-reserved claims to exchanged tokens")

    # ------------------------------------------------------------ post-change-password, tenant isolation
    expect(call("POST", "/v1/credentials/password", {"tenant_id": tenant, "user_id": member,
                                                     "password": "Changed-hook-password-" + secrets.token_hex(8)},
                admin), 204, "operator password change")
    changed = receiver.wait("/post-pw", 1, "post-change-password")
    assert changed["verified"] and changed["payload"]["event"] == {"user": {"id": member}, "method": "operator"}
    assert "Changed-hook-password" not in changed["raw"].decode()
    time.sleep(0.5)
    assert receiver.count("/other-pw") == 0, "another tenant's hook must never receive this tenant's events"
    print("PASS: post-change-password notifies the user's tenant only, without credentials")

    # ------------------------------------------------------------ audit
    log = expect(manage("GET", f"/{login_hook}/deliveries"), 200, "deliveries")
    assert log[0]["outcome"] == "insecure_url" and all("whsec_" not in json.dumps(d) for d in log)
    assert {d["trigger"] for d in log} == {"post_login"}
    expect(manage("DELETE", f"/{created['post_registration']}"), 204, "delete")
    assert manage("DELETE", f"/{created['post_registration']}")[0] == 404
    counts = sql(f"SELECT action, count(*) FROM audit_events WHERE tenant_id='{tenant}' AND action LIKE 'hook.%' "
                 f"AND action<>'hook.delivered' GROUP BY action ORDER BY action;")
    assert counts.splitlines() == ["hook.created|5", "hook.deleted|1", "hook.secret_rotated|2", "hook.updated|1"], counts
    assert sql(f"SELECT count(*) FROM audit_events WHERE tenant_id='{tenant}' AND action='hook.delivered' "
               f"AND (details::text LIKE '%whsec_%' OR details::text LIKE '%-password-%');") == "0"
    assert sql(f"SELECT count(DISTINCT actor_kind) FROM audit_events WHERE action='hook.delivered';") == "1"
    print("PASS: every delivery and configuration change is audited per hook without secrets")

    # ------------------------------------------------------------ durable delivery (ACTIONS-01)
    pw_hook = created["post_change_password"]

    def queue(hook=pw_hook, **kw):
        return expect(manage("GET", f"/{hook}/queue", **kw), 200, "queue")

    def change_password():
        nonlocal member_password
        member_password = "Changed-hook-password-" + secrets.token_hex(8)
        expect(call("POST", "/v1/credentials/password", {"tenant_id": tenant, "user_id": member,
                                                         "password": member_password},
                    admin), 204, "operator password change")

    def fast_forward(hook=pw_hook):
        sql(f"UPDATE hook_deliveries SET next_attempt_at=now() WHERE hook_id='{hook}' AND status='pending';")

    def wait_for(predicate, label, seconds=20):
        for _ in range(seconds * 10):
            value = predicate()
            if value:
                return value
            time.sleep(0.1)
        raise AssertionError(label)

    receiver.modes["/post-pw"] = "error"
    before = receiver.count("/post-pw")
    change_password()
    receiver.wait("/post-pw", before + 1, "first attempt")
    first = wait_for(lambda: next((d for d in queue() if d["attempts"] == 1 and d["last_outcome"] == "http_error"), None),
                     "first attempt recorded")
    assert first["status"] == "pending" and first["last_http_status"] == 500 and first["next_attempt_at"]
    assert sql(f"SELECT round(extract(epoch FROM next_attempt_at-updated_at)) FROM hook_deliveries WHERE id='{first['id']}';") == "10"
    for attempt in range(2, 7):
        fast_forward()
        receiver.wait("/post-pw", before + attempt, f"attempt {attempt}")
        wait_for(lambda: next(d for d in queue() if d["id"] == first["id"])["attempts"] == attempt
                 and (next(d for d in queue() if d["id"] == first["id"])["status"] != "pending"
                      or sql(f"SELECT lease_until IS NULL FROM hook_deliveries WHERE id='{first['id']}';") == "t"),
                 f"attempt {attempt} settled")
    attempts = [d for d in receiver.deliveries if d["path"] == "/post-pw" and d["payload"]["id"] == first["id"]]
    assert [d["attempt"] for d in attempts] == [1, 2, 3, 4, 5, 6] and all(d["verified"] for d in attempts)
    assert len({d["signature"] for d in attempts}) == 6, "each attempt is signed afresh"
    assert len({json.dumps(d["payload"], sort_keys=True) for d in attempts}) == 1, "the body is identical across attempts"
    dead = wait_for(lambda: next((d for d in queue() if d["id"] == first["id"] and d["status"] == "dead"), None), "dead letter")
    assert dead["attempts"] == 6 and dead["next_attempt_at"] is None
    hook_view = next(h for h in expect(manage("GET", ""), 200, "list") if h["id"] == pw_hook)
    assert hook_view["paused"] and hook_view["paused_reason"] == "failures"
    assert sql(f"SELECT count(*) FROM audit_events WHERE action='hook.paused' AND resource_id='{pw_hook}' AND actor_kind='system';") == "1"
    fast_forward()
    time.sleep(2)
    assert receiver.count("/post-pw") == before + 6, "no seventh attempt"
    print("PASS: failed notifications retry with a stable delivery id, fresh signatures and 10s first backoff; the sixth failure dead-letters the event and pauses the hook")

    # paused hooks queue but do not send; decision hooks cannot be paused
    receiver.modes["/post-pw"] = "allow"
    change_password()
    held = wait_for(lambda: next((d for d in queue() if d["status"] == "pending" and d["attempts"] == 0), None), "held event")
    time.sleep(2)
    assert receiver.count("/post-pw") == before + 6, "a paused hook must not send"
    assert manage("PATCH", f"/{login_hook}", {"paused": True})[0] == 400
    assert manage("PATCH", f"/{created['credentials_exchange']}", {"paused": True})[0] == 400
    assert manage("GET", f"/{pw_hook}/queue", session=reader_session)[0] == 403
    assert manage("GET", f"/{pw_hook}/queue", origin=False)[0] == 200  # reads need no Origin
    assert manage("POST", f"/{pw_hook}/queue/{first['id']}/retry", {}, origin=False)[0] == 403
    assert manage("POST", f"/{pw_hook}/queue/{first['id']}/retry", {}, session=reader_session)[0] == 403
    other_id = other_hook["hook"]["id"]
    assert manage("GET", f"/{other_id}/queue")[0] == 404
    assert manage("GET", f"/{pw_hook}/queue", session=other_session, on_realm=other_realm)[0] == 404
    assert manage("POST", f"/{pw_hook}/queue/{first['id']}/retry", {}, session=other_session, on_realm=other_realm)[0] == 404
    assert manage("POST", f"/{other_id}/queue/{first['id']}/retry", {})[0] == 404
    assert manage("POST", f"/{pw_hook}/queue/{uuid4()}/retry", {})[0] == 404
    assert manage("POST", f"/{pw_hook}/queue/{held['id']}/retry", {})[0] == 409, "only dead letters can be retried"
    assert manage("POST", f"/{pw_hook}/queue/{first['id']}/retry", {})[0] == 202
    assert manage("POST", f"/{pw_hook}/queue/{first['id']}/retry", {})[0] == 409, "a requeued event is no longer dead"
    print("PASS: a paused hook keeps queuing without sending; blocking hooks cannot be paused; queue and retry require session, Origin, permission and tenant")

    resumed = expect(manage("PATCH", f"/{pw_hook}", {"paused": False}), 200, "resume")
    assert not resumed["paused"] and resumed["paused_reason"] is None
    wait_for(lambda: all(d["status"] == "delivered" for d in queue() if d["id"] in (first["id"], held["id"])), "drained after resume")
    redelivered = [d for d in receiver.deliveries if d["path"] == "/post-pw" and d["payload"]["id"] == first["id"]]
    assert [d["attempt"] for d in redelivered][-1] == 1 and len(redelivered) == 7, "a retried dead letter keeps its delivery id"
    assert sql(f"SELECT count(*) FROM hook_deliveries WHERE hook_id='{pw_hook}' AND status='delivered' AND payload IS NOT NULL;") == "0"
    assert manage("POST", f"/{pw_hook}/queue/{first['id']}/retry", {})[0] == 409, "delivered events cannot be resent"
    assert receiver.failures == [], receiver.failures

    # Two API instances share the queue: SKIP LOCKED leases mean each event is sent exactly once.
    second_port = free_port()
    second_log = (tmp / "api-second.log").open("a")
    second = subprocess.Popen([ROOT / "backend/target/debug/identity-api"], cwd=tmp, stdout=second_log,
                              stderr=subprocess.STDOUT, env={**env, **start_env, "LISTEN_ADDR": f"127.0.0.1:{second_port}"})
    try:
        def second_healthy():
            assert second.poll() is None, "second API exited"
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{second_port}/health", timeout=1):
                    return True
            except OSError:
                return False
        wait_for(second_healthy, "second API healthy", 60)
        sql(f"UPDATE realm_hooks SET paused_at=now(),paused_reason='manual' WHERE id='{pw_hook}';")
        total_before = len(receiver.deliveries)
        for _ in range(12):
            change_password()
        wait_for(lambda: sql(f"SELECT count(*) FROM hook_deliveries WHERE hook_id='{pw_hook}' AND status='pending';") == "12", "12 queued")
        sql(f"UPDATE realm_hooks SET paused_at=NULL,paused_reason=NULL WHERE id='{pw_hook}';")
        wait_for(lambda: sql(f"SELECT count(*) FROM hook_deliveries WHERE hook_id='{pw_hook}' AND status='pending';") == "0", "12 delivered")
        time.sleep(1.5)
        burst = [d for d in receiver.deliveries[total_before:] if d["path"] == "/post-pw"]
        assert len(burst) == 12 and len({d["payload"]["id"] for d in burst}) == 12 and all(d["attempt"] == 1 for d in burst)
    finally:
        second.terminate()
        second.wait(timeout=10)
    queue_text = json.dumps(queue())
    assert "whsec_" not in queue_text and "payload" not in queue_text and "Changed-hook-password" not in queue_text
    assert sql(f"SELECT count(*) FROM audit_events WHERE tenant_id='{tenant}' AND action LIKE 'hook.%' "
               f"AND (details::text LIKE '%whsec_%' OR details::text LIKE '%-password-%');") == "0"
    assert sql(f"SELECT count(*) FROM audit_events WHERE action='hook.delivery_retried' AND resource_id='{pw_hook}' AND actor_kind='user';") == "1"
    print("PASS: resume drains held and retried events once each (same delivery id); bodies are dropped once delivered; two API instances never double-send; queue and audit carry no secrets or bodies")

    # ------------------------------------------------------------ code actions (ACTIONS-01)
    reviewer, reviewer_session = str(uuid4()), secrets.token_hex(48)
    sql(f"""
        INSERT INTO users(id,tenant_id,username) VALUES ('{reviewer}','{tenant}','reviewer');
        INSERT INTO memberships(tenant_id,user_id,organization_id) VALUES ('{tenant}','{reviewer}','{org}');
        INSERT INTO role_assignments(tenant_id,role_id,user_id,organization_id,scope) VALUES ('{tenant}','{role}','{reviewer}','{org}','subtree');
        INSERT INTO user_sessions(tenant_id,user_id,token_hash,expires_at) VALUES
          ('{tenant}','{reviewer}',decode('{hashlib.sha256(reviewer_session.encode()).hexdigest()}','hex'),now()+interval '1 hour');
    """)

    def actions(method, path, data=None, session=owner_session, on_realm=realm, origin=True):
        headers = {"Cookie": f"identity_session={session}"} if session else {}
        if origin:
            headers["Origin"] = ORIGIN
        return call(method, f"/realms/{on_realm}/buyer-api/actions{path}", data, headers)

    def wat_answer(answer):
        data = json.dumps(answer, separators=(",", ":")).encode()
        escaped = "".join(f"\\{b:02x}" for b in data)
        return (f'(module (memory (export "memory") 1) (data (i32.const 1024) "{escaped}")\n'
                f' (func (export "alloc") (param i32) (result i32) i32.const 4096)\n'
                f' (func (export "run") (param i32 i32) (result i64) i64.const {(1024 << 32) | len(data)}))')

    prefix = b'{"allow":true,"claims":{"echo":'
    prefix_escaped = "".join(f"\\{b:02x}" for b in prefix)
    echo_source = (
        '(module (memory (export "memory") 2)\n'
        f' (data (i32.const 0) "{prefix_escaped}") (data (i32.const 64) "}}}}")\n'
        ' (func (export "alloc") (param i32) (result i32) i32.const 4096)\n'
        ' (func (export "run") (param $p i32) (param $n i32) (result i64)\n'
        f'  (memory.copy (i32.const 65536) (i32.const 0) (i32.const {len(prefix)}))\n'
        f'  (memory.copy (i32.const {65536 + len(prefix)}) (local.get $p) (local.get $n))\n'
        f'  (memory.copy (i32.add (i32.const {65536 + len(prefix)}) (local.get $n)) (i32.const 64) (i32.const 2))\n'
        f'  (i64.or (i64.const {65536 << 32}) (i64.extend_i32_u (i32.add (local.get $n) (i32.const {len(prefix) + 2}))))))')
    loop_source = ('(module (memory (export "memory") 1)\n (func (export "alloc") (param i32) (result i32) i32.const 0)\n'
                   ' (func (export "run") (param i32 i32) (result i64) (loop br 0) i64.const 0))')
    import_source = ('(module (import "wasi_snapshot_preview1" "sock_open" (func (param i32) (result i32)))\n'
                     ' (memory (export "memory") 1) (func (export "alloc") (param i32) (result i32) i32.const 0)\n'
                     ' (func (export "run") (param i32 i32) (result i64) i64.const 0))')

    runtime = expect(actions("GET", "/runtime"), 200, "runtime")
    assert runtime["available"] and set(runtime["isolation"]) >= {"no_imports", "fuel", "memory_limit", "rlimits", "seccomp"}, runtime
    assert actions("GET", "", session=None)[0] == 401
    assert actions("GET", "", session=reader_session)[0] == 403
    assert actions("GET", "", on_realm=other_realm)[0] == 403
    assert actions("POST", "", {"name": "Gate", "trigger": "post_login"}, origin=False)[0] == 403
    assert actions("POST", "", {"name": "Gate", "trigger": "post_login"}, session=reader_session)[0] == 403
    for bad, status in [({"name": "Notify", "trigger": "post_registration"}, 400), ({"name": "", "trigger": "post_login"}, 400),
                        ({"name": "Gate", "trigger": "post_login", "timeout_ms": 50}, 400),
                        ({"name": "Gate", "trigger": "post_login", "code": "x"}, 422)]:
        assert actions("POST", "", bad)[0] == status, bad
    action = expect(actions("POST", "", {"name": "Login gate", "trigger": "post_login", "timeout_ms": 10000}), 201, "create action")
    aid = action["id"]
    assert action["active_version"] is None and action["enabled"]
    assert actions("POST", "", {"name": "Again", "trigger": "post_login"})[0] == 409
    other_action = expect(actions("POST", "", {"name": "Theirs", "trigger": "post_login"}, session=other_session, on_realm=other_realm),
                          201, "other tenant action")
    for method, path, data in [("PATCH", f"/{other_action['id']}", {"enabled": False}), ("DELETE", f"/{other_action['id']}", None),
                               ("GET", f"/{other_action['id']}/versions", None),
                               ("POST", f"/{other_action['id']}/versions", {"source": wat_answer({"allow": True})})]:
        assert actions(method, path, data)[0] == 404, (method, path)

    def new_version(source, session=owner_session, expect_status=201):
        response = actions("POST", f"/{aid}/versions", {"source": source}, session=session)
        assert response[0] == expect_status, (response[0], str(response[1])[:200])
        return response[1]

    def step(version, name, session=owner_session, status=200, note=None):
        response = actions("POST", f"/{aid}/versions/{version['id']}/{name}", {"note": note} if note else {}, session=session)
        assert response[0] == status, (name, response[0], str(response[1])[:200])
        return response[1]

    def release(source, author=owner_session, approver=reviewer_session):
        version = new_version(source, author)
        step(version, "submit", author)
        step(version, "approve", approver)
        return step(version, "publish", author)

    def login_claims():
        response = exchange_code()
        return jwt_claims(response[1]["id_token"]) if response[0] == 200 else None

    def executions():
        return sql(f"SELECT string_agg(details->>'outcome', ',' ORDER BY recorded_at, id) FROM audit_events "
                   f"WHERE action='action.executed' AND resource_id='{aid}';").split(",")

    for bad in ["", "(module", import_source, "(module (memory (export \"memory\") 1))"]:
        assert actions("POST", f"/{aid}/versions", {"source": bad})[0] == 400, bad[:40]
    v1 = new_version(wat_answer({"allow": True, "claims": {"tier": "code-v1"}}))
    assert v1["version"] == 1 and v1["status"] == "draft" and len(v1["module_sha256"]) == 64
    assert actions("POST", f"/{aid}/versions/{v1['id']}/deploy", {})[0] == 404
    for name in ("approve", "reject", "publish"):
        step(v1, name, status=409)
    step(v1, "submit")
    step(v1, "submit", status=409)
    step(v1, "approve", status=403)  # the author cannot approve their own version
    step(v1, "reject", status=403)
    step(v1, "approve", session=reader_session, status=403)
    step(v1, "approve", session=other_session, status=403)
    psql_four_eyes = subprocess.run([pg_bin / "psql", "-XAtq", "-h", str(tmp), "-p", str(pg_port), "-U", "identity", "-d", "postgres",
                                     "-c", f"UPDATE realm_action_versions SET status='approved',reviewed_by=created_by,reviewed_at=now() WHERE id='{v1['id']}';"],
                                    capture_output=True, text=True)
    assert psql_four_eyes.returncode != 0 and "four_eyes" in psql_four_eyes.stderr, "the database also enforces a second reviewer"
    approved = step(v1, "approve", session=reviewer_session, note="Reviewed: constant claim only")
    assert approved["status"] == "approved" and approved["reviewed_by"] == reviewer
    published = step(v1, "publish")
    assert published["status"] == "published" and published["published_by"] == owner
    assert expect(actions("GET", ""), 200, "list")[0]["active_version"] == 1
    claims = login_claims()
    assert claims and claims["tier"] == "code-v1" and claims["sub"] == member
    assert executions() == ["allowed"]
    print("PASS: code-action management requires session, Origin, permission and tenant; drafts must be submitted and approved by someone other than the author (API and database) before publishing; a published action adds claims at login")

    # versions, rejection, rollback, disable
    v2 = new_version(wat_answer({"allow": True, "claims": {"tier": "code-v2"}}), reviewer_session)
    step(v2, "submit", reviewer_session)
    step(v2, "reject", reviewer_session, status=403)
    rejected = step(v2, "reject", note="Needs a ticket")
    assert rejected["status"] == "rejected"
    step(v2, "publish", status=409)
    step(v2, "approve", reviewer_session, status=409)
    v3 = release(wat_answer({"allow": True, "claims": {"tier": "code-v2"}}), reviewer_session, owner_session)
    assert v3["version"] == 3 and login_claims()["tier"] == "code-v2"
    statuses = {v["version"]: v["status"] for v in expect(actions("GET", f"/{aid}/versions"), 200, "versions")}
    assert statuses == {1: "retired", 2: "rejected", 3: "published"}, statuses
    step(v1, "publish")  # rollback
    assert login_claims()["tier"] == "code-v1"
    assert {v["version"]: v["status"] for v in actions("GET", f"/{aid}/versions")[1]}[3] == "retired"
    assert sql(f"SELECT details->>'rollback' FROM audit_events WHERE action='action.version_published' AND resource_id='{aid}' "
               f"ORDER BY recorded_at DESC, id DESC LIMIT 1;") == "true"
    expect(actions("PATCH", f"/{aid}", {"enabled": False}), 200, "disable action")
    assert "tier" not in login_claims()
    expect(actions("PATCH", f"/{aid}", {"enabled": True}), 200, "enable action")
    print("PASS: each change is a new version; rejected versions cannot be published; publishing retires the previous version; publishing a retired version rolls back; disabling stops execution")

    # failures deny the login (fail closed)
    for source, outcome in [(wat_answer({"allow": False, "reason": "code says no"}), "denied"),
                            (loop_source, "fuel_exhausted"),
                            (wat_answer({"allow": True, "claims": {"sub": "attacker"}}), "reserved_claim"),
                            (wat_answer({"allow": True, "extra": 1}), "invalid_response")]:
        release(source)
        issued = code()
        assert token({"grant_type": "authorization_code", "code": issued, "redirect_uri": CALLBACK,
                      "code_verifier": verifier})[0] == 400, outcome
        assert executions()[-1] == outcome, (outcome, executions()[-5:])
        assert sql(f"SELECT consumed_at IS NOT NULL FROM oauth_codes WHERE code_hash=sha256(convert_to('{issued}','UTF8'));") == "t"
    step(v1, "publish")
    published_id = v1["id"]
    sql(f"UPDATE realm_action_versions SET module=set_byte(module,10,get_byte(module,10)#1) WHERE id='{published_id}';")
    assert login_claims() is None and executions()[-1] == "integrity_failed"
    sql(f"""UPDATE realm_action_versions SET module=decode('{IMPORT_MODULE_HEX}','hex'),
              module_sha256=sha256(decode('{IMPORT_MODULE_HEX}','hex')) WHERE id='{published_id}';""")
    assert login_claims() is None and executions()[-1] == "imports_forbidden"
    v_ok = release(wat_answer({"allow": True, "claims": {"tier": "code-v1"}}))
    assert login_claims()["tier"] == "code-v1"
    print("PASS: deny, fuel exhaustion (infinite loop), reserved claims and malformed answers deny login with the code consumed; a modified stored module and a module with imports are refused at execution")

    # claim conflicts with the webhook, and what the action sees
    receiver.modes["/login"] = "tier_claim"
    expect(manage("PATCH", f"/{login_hook}", {"enabled": True}), 200, "enable login webhook")
    assert login_claims() is None and outcomes(login_hook)[-1] == "claim_conflict"
    receiver.modes["/login"] = "claims"
    merged = login_claims()
    assert merged["tier"] == "code-v1" and merged["plan"] == "gold"
    expect(manage("PATCH", f"/{login_hook}", {"enabled": False}), 200, "disable login webhook")
    release(echo_source)
    echoed = login_claims()["echo"]
    assert echoed["trigger"] == "post_login" and echoed["realm_id"] == realm
    assert echoed["event"]["user"]["id"] == member and echoed["event"]["client"] == {"client_id": "hooks-app"}
    echoed_text = json.dumps(echoed)
    for secret_value in [member_password, app["client_secret"], admin_token, *receiver.secrets.values(), owner_session]:
        assert secret_value not in echoed_text
    assert not re.search(r"password|secret|token|whsec_", echoed_text, re.I), echoed_text
    print("PASS: a webhook cannot overwrite an action's claim (deny), other claims merge; action input carries the event only, with no passwords, client or signing secrets, sessions or tokens")

    # audit hygiene
    management = sql(f"SELECT action, count(*) FROM audit_events WHERE tenant_id='{tenant}' AND action LIKE 'action.%' "
                     f"AND action<>'action.executed' GROUP BY action ORDER BY action;").splitlines()
    assert management[0] == "action.created|1" and any(line.startswith("action.version_published|") for line in management), management
    assert sql(f"SELECT count(*) FROM audit_events WHERE action LIKE 'action.%' AND (details ? 'source' OR details::text LIKE '%(module%' "
               f"OR details::text LIKE '%echo%' OR details::text LIKE '%code-v%');") == "0"
    assert sql(f"SELECT count(*) FROM audit_events WHERE action='action.executed' AND actor_kind<>'system';") == "0"
    print("PASS: every management step and execution is audited without source code, inputs or answers")

    # runtime unavailable: fail closed
    stop()
    start({**start_env, "ACTION_RUNNER_PATH": ""})
    status = expect(actions("GET", "/runtime"), 200, "runtime off")
    assert not status["available"] and status["reason"]
    assert login_claims() is None and executions()[-1] == "runtime_unavailable"
    v_new = new_version(wat_answer({"allow": True}))
    step(v_new, "submit")
    step(v_new, "approve", reviewer_session)
    step(v_new, "publish", status=409)
    expect(actions("PATCH", f"/{aid}", {"enabled": False}), 200, "disable while runtime is off")
    assert login_claims() is not None, "a disabled action does not block login"
    del v_ok
    print("PASS: without a verified isolated runtime nothing can be published and a published action denies login until it is disabled")


if __name__ == "__main__":
    main()
