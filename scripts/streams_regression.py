#!/usr/bin/env python3
"""GAP-LOGSTREAM: tenant- and environment-scoped HTTPS log streams and user lifecycle event streams
against a disposable PostgreSQL cluster, the real API binary, and a local HTTPS webhook receiver.

Requires PG_BIN (directory with initdb/pg_ctl/psql) and a built `backend/target/debug/identity-api`.
The receiver verifies every delivery's HMAC-SHA256 signature, timestamp window, headers, and redaction.
Never prints passwords, secrets, codes, or tokens.
"""
import hashlib
import hmac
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
WINDOW = 300


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_args, **_kwargs):
        return None


HTTP = urllib.request.build_opener(NoRedirect)


class Receiver:
    """Scriptable HTTPS stream sink. `modes[path]` picks the HTTP response; every request is verified."""

    def __init__(self, cert, key):
        self.lock = threading.Lock()
        self.secrets = {}
        self.modes = {}
        self.seen_signatures = set()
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
            mode = self.modes.get(path, "ok")
            payload = json.loads(body)
            attempt = request.headers.get("Identity-Delivery-Attempt", "")
            signature = request.headers.get("Identity-Signature", "")
            ok = (
                secret is not None
                and self.verify(secret, signature, body, int(time.time()))
                and payload["id"] == request.headers.get("Identity-Delivery-Id")
                and payload["stream_id"] == request.headers.get("Identity-Stream-Id")
                and attempt.isdigit()
                and signature not in self.seen_signatures
            )
            self.seen_signatures.add(signature)
            self.deliveries.append(
                {
                    "path": path,
                    "payload": payload,
                    "verified": ok,
                    "raw": body,
                    "attempt": int(attempt) if attempt.isdigit() else None,
                    "signature": signature,
                }
            )
            if not ok:
                self.failures.append(path)
        if mode == "slow":
            time.sleep(1.5)
        status = 500 if mode == "error" else 204
        try:
            request.send_response(status)
            request.send_header("Content-Length", "0")
            request.end_headers()
        except OSError:
            pass

    def count(self, path):
        with self.lock:
            return sum(1 for d in self.deliveries if d["path"] == path)

    def by_path(self, path):
        with self.lock:
            return [d for d in self.deliveries if d["path"] == path]

    def wait(self, path, count, label, seconds=20):
        for _ in range(seconds * 10):
            if self.count(path) >= count:
                return self.by_path(path)[-1]
            time.sleep(0.1)
        raise AssertionError(f"{label}: expected {count} deliveries to {path}, got {self.count(path)}")


def main():
    pg_bin = Path(os.environ.get("PG_BIN", "/Applications/Postgres.app/Contents/Versions/latest/bin"))
    pg_port, api_port = free_port(), free_port()
    admin_token = secrets.token_hex(32)
    with tempfile.TemporaryDirectory(prefix="identity-streams-") as tmp:
        tmp = Path(tmp)
        cert, key = tmp / "stream.crt", tmp / "stream.key"
        subprocess.run(
            [
                "openssl",
                "req",
                "-x509",
                "-newkey",
                "rsa:2048",
                "-nodes",
                "-days",
                "1",
                "-subj",
                "/CN=localhost",
                "-addext",
                "subjectAltName=DNS:localhost",
                "-addext",
                "basicConstraints=critical,CA:FALSE",
                "-keyout",
                key,
                "-out",
                cert,
            ],
            check=True,
            capture_output=True,
        )
        receiver = Receiver(cert, key)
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
        process = None

        def start(extra=None):
            nonlocal process
            log = (tmp / "api.log").open("a")
            process = subprocess.Popen(
                [ROOT / "backend/target/debug/identity-api"],
                cwd=tmp,
                stdout=log,
                stderr=subprocess.STDOUT,
                env={**env, **(extra or {})},
            )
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
            exercise(tmp, pg_bin, pg_port, api_port, admin_token, receiver, env)
        finally:
            stop()
            receiver.server.shutdown()
            subprocess.run(pg_ctl + ["-m", "fast", "-w", "stop"], check=True, stdout=subprocess.DEVNULL)


def exercise(tmp, pg_bin, pg_port, api_port, admin_token, receiver, env):
    base = f"http://127.0.0.1:{api_port}"
    admin = {"Authorization": f"Bearer {admin_token}"}

    def sql(statement):
        result = subprocess.run(
            [
                pg_bin / "psql",
                "-XAtq",
                "-h",
                str(tmp),
                "-p",
                str(pg_port),
                "-U",
                "identity",
                "-d",
                "postgres",
                "-v",
                "ON_ERROR_STOP=1",
            ],
            input=statement,
            text=True,
            capture_output=True,
        )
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

    def wait_for(predicate, label, seconds=20):
        for _ in range(seconds * 10):
            value = predicate()
            if value:
                return value
            time.sleep(0.1)
        raise AssertionError(label)

    # ------------------------------------------------------------ fixture
    tenant = expect(call("POST", "/v1/tenants", {"slug": "streams-" + uuid4().hex[:8]}, admin), 201, "tenant")["id"]
    realm = expect(call("POST", "/v1/realms", {"tenant_id": tenant, "name": "dev"}, admin), 201, "realm")["id"]
    staging_realm = expect(
        call("POST", "/v1/realms", {"tenant_id": tenant, "name": "staging"}, admin), 201, "staging realm"
    )["id"]
    other_tenant = expect(
        call("POST", "/v1/tenants", {"slug": "streams-other-" + uuid4().hex[:8]}, admin), 201, "other tenant"
    )["id"]
    other_realm = expect(
        call("POST", "/v1/realms", {"tenant_id": other_tenant, "name": "other"}, admin), 201, "other realm"
    )["id"]

    owner, no_perm_user, other_owner, org, other_org, role, other_role = (str(uuid4()) for _ in range(7))
    owner_session, no_perm_session, other_session = (secrets.token_hex(48) for _ in range(3))
    digest = {t: hashlib.sha256(t.encode()).hexdigest() for t in (owner_session, no_perm_session, other_session)}
    sql(
        f"""
        INSERT INTO users(id,tenant_id,username) VALUES
          ('{owner}','{tenant}','owner'),
          ('{no_perm_user}','{tenant}','noperm'),
          ('{other_owner}','{other_tenant}','other-owner');
        INSERT INTO organizations(id,tenant_id,name) VALUES
          ('{org}','{tenant}','Root'),
          ('{other_org}','{other_tenant}','Root');
        INSERT INTO memberships(tenant_id,user_id,organization_id) VALUES
          ('{tenant}','{owner}','{org}'),
          ('{tenant}','{no_perm_user}','{org}'),
          ('{other_tenant}','{other_owner}','{other_org}');
        INSERT INTO roles(id,tenant_id,name,workspace_operator) VALUES
          ('{role}','{tenant}','Audit owner',true),
          ('{other_role}','{other_tenant}','Audit owner',true);
        INSERT INTO role_permissions(tenant_id,role_id,permission) VALUES
          ('{tenant}','{role}','admin:audit:read'),
          ('{tenant}','{role}','admin:subscription:read'),
          ('{other_tenant}','{other_role}','admin:audit:read'),
          ('{other_tenant}','{other_role}','admin:subscription:read');
        INSERT INTO role_assignments(tenant_id,role_id,user_id,organization_id,scope) VALUES
          ('{tenant}','{role}','{owner}','{org}','subtree'),
          ('{other_tenant}','{other_role}','{other_owner}','{other_org}','subtree');
        INSERT INTO user_sessions(tenant_id,user_id,token_hash,expires_at) VALUES
          ('{tenant}','{owner}',decode('{digest[owner_session]}','hex'),now()+interval '1 hour'),
          ('{tenant}','{no_perm_user}',decode('{digest[no_perm_session]}','hex'),now()+interval '1 hour'),
          ('{other_tenant}','{other_owner}',decode('{digest[other_session]}','hex'),now()+interval '1 hour');
        """
    )

    def streams(method, path="", data=None, session=owner_session, on_realm=realm, origin=True):
        headers = {"Cookie": f"identity_session={session}"} if session else {}
        if origin:
            headers["Origin"] = ORIGIN
        return call(method, f"/realms/{on_realm}/buyer-api/streams{path}", data, headers)

    # ------------------------------------------------------------ 1. management authz, SSRF & secret hygiene
    assert streams("GET", session=None)[0] == 401
    assert streams("GET", session=no_perm_session)[0] == 403
    assert streams("GET", on_realm=other_realm)[0] == 403
    assert (
        streams(
            "POST",
            data={"name": "SIEM", "url": receiver.url("/siem"), "categories": ["authentication"]},
            origin=False,
        )[0]
        == 403
    )
    assert (
        streams(
            "POST",
            data={"name": "SIEM", "url": receiver.url("/siem"), "categories": ["authentication"]},
            session=no_perm_session,
        )[0]
        == 403
    )
    for bad, status in [
        ({"name": "", "url": receiver.url("/siem"), "categories": ["authentication"]}, 400),
        ({"name": "SIEM", "url": "http://localhost/siem", "categories": ["authentication"]}, 400),
        ({"name": "SIEM", "url": "https://127.0.0.1/siem", "categories": ["authentication"]}, 400),
        ({"name": "SIEM", "url": "https://169.254.169.254/latest/meta-data", "categories": ["authentication"]}, 400),
        ({"name": "SIEM", "url": "https://user:pw@localhost/siem", "categories": ["authentication"]}, 400),
        ({"name": "SIEM", "url": receiver.url("/siem"), "categories": []}, 400),
        ({"name": "SIEM", "url": receiver.url("/siem"), "categories": ["unknown"]}, 400),
        ({"name": "SIEM", "url": receiver.url("/siem"), "categories": ["authentication"], "timeout_ms": 50}, 400),
        ({"name": "SIEM", "url": receiver.url("/siem"), "categories": ["authentication"], "timeout_ms": 60000}, 400),
        ({"name": "SIEM", "url": receiver.url("/siem"), "categories": ["authentication"], "secret": "mine"}, 422),
    ]:
        assert streams("POST", data=bad)[0] == status, bad

    lifecycle_created = expect(
        streams(
            "POST",
            data={
                "name": "Lifecycle Sink",
                "url": receiver.url("/lifecycle"),
                "categories": ["user_lifecycle"],
                "timeout_ms": 2000,
            },
        ),
        201,
        "create lifecycle stream",
    )
    assert lifecycle_created["secret"].startswith("stsec_")
    assert lifecycle_created["stream"]["categories"] == ["user_lifecycle"]
    assert lifecycle_created["stream"]["enabled"] and not lifecycle_created["stream"]["paused"]
    receiver.secrets["/lifecycle"] = lifecycle_created["secret"]
    lifecycle_id = lifecycle_created["stream"]["id"]

    siem_created = expect(
        streams(
            "POST",
            data={
                "name": "Security SIEM",
                "url": receiver.url("/siem"),
                "categories": ["authentication", "security"],
                "timeout_ms": 2000,
            },
        ),
        201,
        "create siem stream",
    )
    receiver.secrets["/siem"] = siem_created["secret"]
    siem_id = siem_created["stream"]["id"]

    staging_created = expect(
        streams(
            "POST",
            data={
                "name": "Staging Sink",
                "url": receiver.url("/staging"),
                "categories": ["authentication", "user_lifecycle", "security", "management"],
            },
            on_realm=staging_realm,
        ),
        201,
        "create staging stream",
    )
    receiver.secrets["/staging"] = staging_created["secret"]

    other_created = expect(
        streams(
            "POST",
            data={
                "name": "Other Tenant Sink",
                "url": receiver.url("/other"),
                "categories": ["authentication", "user_lifecycle", "security", "management"],
            },
            session=other_session,
            on_realm=other_realm,
        ),
        201,
        "create other tenant stream",
    )
    receiver.secrets["/other"] = other_created["secret"]
    other_id = other_created["stream"]["id"]

    # Duplicate name in same realm is 409
    assert (
        streams(
            "POST",
            data={"name": "Security SIEM", "url": receiver.url("/dup"), "categories": ["authentication"]},
        )[0]
        == 409
    )

    listed = expect(streams("GET"), 200, "list streams")
    assert {s["name"] for s in listed} == {"Lifecycle Sink", "Security SIEM"}
    assert "stsec_" not in json.dumps(listed) and "secret" not in json.dumps(listed)
    for secret in receiver.secrets.values():
        assert (
            sql(
                f"SELECT count(*) FROM realm_event_streams "
                f"WHERE position(convert_to('{secret}','UTF8') in encrypted_secret)>0;"
            )
            == "0"
        )
    # Cross-tenant / cross-environment isolation on stream IDs
    assert streams("DELETE", f"/{other_id}")[0] == 404
    assert streams("GET", f"/{other_id}/deliveries")[0] == 404
    assert streams("GET", f"/{other_id}/queue")[0] == 404
    assert streams("POST", f"/{other_id}/rotate-secret")[0] == 404
    assert streams("POST", f"/{other_id}/test")[0] == 404
    assert streams("DELETE", f"/{staging_created['stream']['id']}")[0] == 404
    print(
        "PASS: stream management requires session, CSRF Origin, admin:audit:read and tenant/environment; "
        "validates public HTTPS targets, categories and timeouts; secrets shown once and encrypted at rest"
    )

    # ------------------------------------------------------------ 2. user lifecycle & audit category routing
    before_lc = receiver.count("/lifecycle")
    tracked_user = expect(
        call("POST", "/v1/users", {"tenant_id": tenant, "realm_id": realm, "username": "alice@example.com"}, admin),
        201,
        "create user",
    )["id"]
    lc_create = receiver.wait("/lifecycle", before_lc + 1, "user.created")
    assert lc_create["verified"]
    assert lc_create["payload"]["category"] == "user_lifecycle"
    assert lc_create["payload"]["event_type"] == "user.created"
    assert lc_create["payload"]["data"]["user"]["id"] == tracked_user
    assert lc_create["payload"]["data"]["user"]["username"] == "alice@example.com"

    # Update user profile -> user.updated
    sql(f"UPDATE users SET first_name='Alice', last_name='Smith', email='alice@example.com' WHERE id='{tracked_user}';")
    lc_update = receiver.wait("/lifecycle", before_lc + 2, "user.updated")
    assert lc_update["verified"] and lc_update["payload"]["event_type"] == "user.updated"
    assert lc_update["payload"]["data"]["user"]["first_name"] == "Alice"
    assert lc_update["payload"]["data"]["user"]["last_name"] == "Smith"

    # Soft-delete (SCIM tombstone) -> user.deleted
    sql(f"UPDATE users SET enabled=false, scim_deleted_at=now() WHERE id='{tracked_user}';")
    lc_soft_del = receiver.wait("/lifecycle", before_lc + 3, "user.deleted soft")
    assert lc_soft_del["verified"] and lc_soft_del["payload"]["event_type"] == "user.deleted"
    assert lc_soft_del["payload"]["data"]["user"]["deleted"] is True

    # Hard delete -> user.deleted
    sql(f"DELETE FROM users WHERE id='{tracked_user}';")
    lc_hard_del = receiver.wait("/lifecycle", before_lc + 4, "user.deleted hard")
    assert lc_hard_del["verified"] and lc_hard_del["payload"]["event_type"] == "user.deleted"
    assert lc_hard_del["payload"]["data"]["user"]["deleted"] is True

    # SIEM stream is subscribed to authentication + security, not user_lifecycle or management
    assert receiver.count("/siem") == 0
    assert receiver.count("/other") == 0
    print("PASS: user.created, user.updated and user.deleted (soft and hard) stream to user_lifecycle sinks only")

    # ------------------------------------------------------------ 3. redaction at rest & in transit
    leaked_password = "Super-Secret-Password-" + secrets.token_hex(8)
    leaked_jwt = "eyJhbGciOiJFZERTQSJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJl"
    leaked_bearer = "Bearer secret-oauth-access-token-" + secrets.token_hex(8)
    leaked_whsec = "whsec_" + secrets.token_hex(24)
    leaked_hash = "$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2g"

    # Pause SIEM temporarily so we can inspect the stored payload in PostgreSQL before delivery
    expect(
        streams(
            "PATCH",
            f"/{siem_id}",
            {"paused": True},
        ),
        200,
        "pause siem",
    )

    details_json = json.dumps(
        {
            "realm_id": realm,
            "ip": "198.51.100.42",
            "outcome": "failed",
            "password": leaked_password,
            "client_secret": "client-secret-value-123",
            "access_token": leaked_jwt,
            "authorization": leaked_bearer,
            "nested": {
                "recovery_code": "ABCD-EFGH-1234",
                "note": leaked_whsec,
                "hash": leaked_hash,
                "safe_field": "kept-value",
            },
        }
    ).replace("'", "''")
    sql(
        f"""
        INSERT INTO audit_events(tenant_id,actor_id,actor_kind,action,resource_id,details)
        VALUES ('{tenant}','{owner}','user','session.login_failed','{owner}','{details_json}'::jsonb);
        """
    )
    stored_payload = sql(
        f"SELECT payload::text FROM stream_deliveries WHERE stream_id='{siem_id}' ORDER BY created_at DESC LIMIT 1;"
    )
    for secret_marker in [
        leaked_password,
        "client-secret-value-123",
        leaked_jwt,
        leaked_bearer,
        "ABCD-EFGH-1234",
        leaked_whsec,
        leaked_hash,
    ]:
        assert secret_marker not in stored_payload, f"unredacted marker in DB queue: {secret_marker}"
    stored_doc = json.loads(stored_payload)
    det = stored_doc["details"]
    assert det["password"] == "[REDACTED]"
    assert det["client_secret"] == "[REDACTED]"
    assert det["access_token"] == "[REDACTED]"
    assert det["authorization"] == "[REDACTED]"
    assert det["nested"]["recovery_code"] == "[REDACTED]"
    assert det["nested"]["note"] == "[REDACTED]"
    assert det["nested"]["hash"] == "[REDACTED]"
    assert det["nested"]["safe_field"] == "kept-value"
    assert det["ip"] == "198.51.100.42"

    # Resume SIEM and verify delivered webhook payload + test endpoint
    expect(
        streams(
            "PATCH",
            f"/{siem_id}",
            {"paused": False},
        ),
        200,
        "resume siem",
    )
    siem_delivery = receiver.wait("/siem", 1, "siem redacted delivery")
    assert siem_delivery["verified"]
    assert siem_delivery["payload"]["category"] == "authentication"
    assert siem_delivery["payload"]["event_type"] == "session.login_failed"
    raw_text = siem_delivery["raw"].decode()
    for secret_marker in [
        leaked_password,
        "client-secret-value-123",
        leaked_jwt,
        leaked_bearer,
        "ABCD-EFGH-1234",
        leaked_whsec,
        leaked_hash,
    ]:
        assert secret_marker not in raw_text
    assert siem_delivery["payload"]["data"]["details"]["nested"]["safe_field"] == "kept-value"
    assert receiver.count("/staging") == 0, "realm-scoped event must not leak to staging realm"
    assert receiver.count("/other") == 0, "tenant-scoped event must not leak to another tenant"

    # Synthetic test event
    test_queued = expect(streams("POST", f"/{siem_id}/test"), 202, "send test event")
    assert test_queued["status"] == "pending" and test_queued["event_type"] == "stream.test"
    test_delivery = receiver.wait("/siem", 2, "stream.test delivery")
    assert test_delivery["verified"] and test_delivery["payload"]["event_type"] == "stream.test"
    assert test_delivery["payload"]["data"]["sample_token"] == "[REDACTED]"
    print(
        "PASS: sensitive keys and token/secret/hash patterns are redacted both at rest in PostgreSQL and in "
        "delivered webhooks; environment-scoped events stay in their realm; synthetic test events verify end-to-end"
    )

    # ------------------------------------------------------------ 4. secret rotation, tamper & runtime SSRF
    old_secret = receiver.secrets["/siem"]
    rotated = expect(streams("POST", f"/{siem_id}/rotate-secret"), 200, "rotate secret")
    assert rotated["secret"].startswith("stsec_") and rotated["secret"] != old_secret
    receiver.secrets["/siem"] = rotated["secret"]
    expect(streams("POST", f"/{siem_id}/test"), 202, "test after rotation")
    after_rot = receiver.wait("/siem", 3, "delivery after rotation")
    assert after_rot["verified"]
    assert not Receiver.verify(old_secret, after_rot["signature"], after_rot["raw"], int(time.time()))
    assert not Receiver.verify(
        rotated["secret"], after_rot["signature"], after_rot["raw"], int(time.time()) + WINDOW + 5
    )

    # Corrupt encrypted_secret in DB -> secret_unavailable without HTTP call
    sql(
        f"UPDATE realm_event_streams "
        f"SET encrypted_secret=set_byte(encrypted_secret,20,get_byte(encrypted_secret,20)#1) "
        f"WHERE id='{siem_id}';"
    )
    bad_sec_id = expect(streams("POST", f"/{siem_id}/test"), 202, "test with corrupted secret")["id"]
    wait_for(
        lambda: sql(f"SELECT last_outcome FROM stream_deliveries WHERE id='{bad_sec_id}';") == "secret_unavailable",
        "secret_unavailable recorded",
    )
    assert receiver.count("/siem") == 3
    sql(f"DELETE FROM stream_deliveries WHERE id='{bad_sec_id}';")
    rotated = expect(streams("POST", f"/{siem_id}/rotate-secret"), 200, "restore secret")
    receiver.secrets["/siem"] = rotated["secret"]

    # Tamper URL in DB to private IP literal -> insecure_url without HTTP call
    sql(f"UPDATE realm_event_streams SET url='https://127.0.0.1:{receiver.port}/siem' WHERE id='{siem_id}';")
    bad_url_id = expect(streams("POST", f"/{siem_id}/test"), 202, "test with insecure url")["id"]
    wait_for(
        lambda: sql(f"SELECT last_outcome FROM stream_deliveries WHERE id='{bad_url_id}';") == "insecure_url",
        "insecure_url recorded",
    )
    assert receiver.count("/siem") == 3
    sql(f"DELETE FROM stream_deliveries WHERE id='{bad_url_id}';")
    expect(
        streams(
            "PATCH",
            f"/{siem_id}",
            {"url": receiver.url("/siem"), "paused": False},
        ),
        200,
        "restore url",
    )
    print(
        "PASS: secret rotation replaces signing secret; old secret and stale timestamps fail verification; "
        "tampered secret or internal IP target fails closed without contacting receiver"
    )

    # ------------------------------------------------------------ 5. retry, backoff, dead-letter, auto-pause & multi-instance
    def queue(stream_id=siem_id):
        return expect(streams("GET", f"/{stream_id}/queue"), 200, "queue")

    def fast_forward(stream_id=siem_id):
        sql(
            f"UPDATE stream_deliveries SET next_attempt_at=now(), lease_until=NULL "
            f"WHERE stream_id='{stream_id}' AND status='pending';"
        )

    receiver.modes["/siem"] = "error"
    before_err = receiver.count("/siem")
    failing_id = expect(streams("POST", f"/{siem_id}/test"), 202, "enqueue failing event")["id"]
    receiver.wait("/siem", before_err + 1, "first attempt")
    first = wait_for(
        lambda: next(
            (d for d in queue() if d["id"] == failing_id and d["attempts"] == 1 and d["last_outcome"] == "http_error"),
            None,
        ),
        "first failure settled",
    )
    assert first["status"] == "pending" and first["last_http_status"] == 500 and first["next_attempt_at"]
    assert (
        sql(
            f"SELECT round(extract(epoch FROM next_attempt_at-updated_at)) "
            f"FROM stream_deliveries WHERE id='{failing_id}';"
        )
        == "10"
    )

    for attempt in range(2, 7):
        fast_forward()
        receiver.wait("/siem", before_err + attempt, f"attempt {attempt}")
        wait_for(
            lambda: next(d for d in queue() if d["id"] == failing_id)["attempts"] == attempt
            and (
                next(d for d in queue() if d["id"] == failing_id)["status"] != "pending"
                or sql(f"SELECT lease_until IS NULL FROM stream_deliveries WHERE id='{failing_id}';") == "t"
            ),
            f"attempt {attempt} settled",
        )

    attempts = [d for d in receiver.by_path("/siem") if d["payload"]["id"] == failing_id]
    assert [d["attempt"] for d in attempts] == [1, 2, 3, 4, 5, 6] and all(d["verified"] for d in attempts)
    assert len({d["signature"] for d in attempts}) == 6, "each attempt is signed afresh"

    dead = wait_for(
        lambda: next((d for d in queue() if d["id"] == failing_id and d["status"] == "dead"), None),
        "dead-letter entry visible",
    )
    assert dead["attempts"] == 6 and dead["next_attempt_at"] is None
    stream_view = next(s for s in expect(streams("GET"), 200, "list") if s["id"] == siem_id)
    assert stream_view["paused"] and stream_view["paused_reason"] == "failures"
    assert (
        sql(
            f"SELECT count(*) FROM audit_events "
            f"WHERE action='stream.paused' AND resource_id='{siem_id}' AND actor_kind='system';"
        )
        == "1"
    )

    # Paused stream queues new events without sending
    receiver.modes["/siem"] = "ok"
    held_id = expect(streams("POST", f"/{siem_id}/test"), 202, "held event while paused")["id"]
    time.sleep(1.5)
    assert receiver.count("/siem") == before_err + 6, "paused stream must not send"

    # Retry authz & state checks
    assert streams("POST", f"/{siem_id}/queue/{failing_id}/retry", origin=False)[0] == 403
    assert streams("POST", f"/{siem_id}/queue/{failing_id}/retry", session=no_perm_session)[0] == 403
    assert (
        streams(
            "POST",
            f"/{siem_id}/queue/{failing_id}/retry",
            session=other_session,
            on_realm=other_realm,
        )[0]
        == 404
    )
    assert streams("POST", f"/{siem_id}/queue/{held_id}/retry")[0] == 409, "pending row cannot be retried"
    assert streams("POST", f"/{siem_id}/queue/{failing_id}/retry")[0] == 202
    assert streams("POST", f"/{siem_id}/queue/{failing_id}/retry")[0] == 409, "already requeued"

    resumed = expect(streams("PATCH", f"/{siem_id}", {"paused": False}), 200, "resume stream")
    assert not resumed["paused"] and resumed["paused_reason"] is None

    wait_for(
        lambda: all(
            d["status"] == "delivered" for d in queue() if d["id"] in (failing_id, held_id)
        ),
        "retried and held events delivered",
    )
    assert (
        sql(
            f"SELECT count(*) FROM stream_deliveries "
            f"WHERE stream_id='{siem_id}' AND status='delivered' AND payload IS NOT NULL;"
        )
        == "0"
    )
    assert receiver.failures == [], receiver.failures
    print(
        "PASS: failed deliveries retry with 10s first backoff and fresh signatures; 6th failure dead-letters "
        "and auto-pauses the stream; retry and resume drain dead-letter and held events once; delivered payloads dropped"
    )

    # Multi-instance SKIP LOCKED concurrency check
    second_port = free_port()
    second_log = (tmp / "api-second.log").open("a")
    second = subprocess.Popen(
        [ROOT / "backend/target/debug/identity-api"],
        cwd=tmp,
        stdout=second_log,
        stderr=subprocess.STDOUT,
        env={**env, "LISTEN_ADDR": f"127.0.0.1:{second_port}"},
    )
    try:
        def second_healthy():
            assert second.poll() is None, "second API exited"
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{second_port}/health", timeout=1):
                    return True
            except OSError:
                return False

        wait_for(second_healthy, "second API healthy", 60)
        sql(f"UPDATE realm_event_streams SET paused_at=now(), paused_reason='manual' WHERE id='{siem_id}';")
        burst_before = len(receiver.by_path("/siem"))
        for _ in range(12):
            expect(streams("POST", f"/{siem_id}/test"), 202, "burst test")
        wait_for(
            lambda: sql(
                f"SELECT count(*) FROM stream_deliveries WHERE stream_id='{siem_id}' AND status='pending';"
            )
            == "12",
            "12 queued",
        )
        sql(f"UPDATE realm_event_streams SET paused_at=NULL, paused_reason=NULL WHERE id='{siem_id}';")
        wait_for(
            lambda: sql(
                f"SELECT count(*) FROM stream_deliveries WHERE stream_id='{siem_id}' AND status='pending';"
            )
            == "0",
            "12 delivered",
        )
        time.sleep(1.5)
        burst = receiver.by_path("/siem")[burst_before:]
        assert len(burst) == 12 and len({d["payload"]["id"] for d in burst}) == 12
    finally:
        second.terminate()
        second.wait(timeout=10)

    # Delete stream & audit hygiene check
    history = expect(streams("GET", f"/{siem_id}/deliveries"), 200, "delivery history")
    assert len(history) >= 15 and all("stsec_" not in json.dumps(d) for d in history)
    expect(streams("DELETE", f"/{lifecycle_id}"), 204, "delete stream")
    assert streams("DELETE", f"/{lifecycle_id}")[0] == 404
    audit_actions = sql(
        f"SELECT DISTINCT action FROM audit_events WHERE tenant_id='{tenant}' AND action LIKE 'stream.%' ORDER BY action;"
    ).splitlines()
    assert set(audit_actions) >= {
        "stream.created",
        "stream.deleted",
        "stream.delivered",
        "stream.delivery_retried",
        "stream.paused",
        "stream.secret_rotated",
        "stream.tested",
        "stream.updated",
    }, audit_actions
    assert (
        sql(
            f"SELECT count(*) FROM audit_events WHERE tenant_id='{tenant}' "
            f"AND details::text LIKE '%stsec_%';"
        )
        == "0"
    )
    print("PASS: two API instances never double-send; stream lifecycle and delivery audits contain no secrets")


if __name__ == "__main__":
    main()
