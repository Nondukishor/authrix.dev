#!/usr/bin/env python3
"""GAP-EMAIL-TPL: Per-tenant email templates and email provider regression suite.

Runs against a disposable PostgreSQL cluster, the real `identity-api` binary, a local global
SMTP sink, a local TLS SMTPS server (verifying AUTH PLAIN + TLS), and a local HTTPS email API
receiver. Never prints secrets, tokens, or passwords.
"""
import base64
from email import message_from_bytes
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from uuid import uuid4

sys.path.insert(0, os.path.dirname(__file__))
from passwordless_regression import HTTP, SmtpSink, free_port  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "http://localhost:3000"


class HttpsEmailApiReceiver:
    """Local HTTPS email API provider receiver."""

    def __init__(self, cert: Path, key: Path):
        self.lock = threading.Lock()
        self.requests = []
        self.next_status = 202
        receiver = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length)
                auth = self.headers.get("Authorization", "")
                ctype = self.headers.get("Content-Type", "")
                try:
                    payload = json.loads(raw.decode("utf-8"))
                except ValueError:
                    payload = None
                with receiver.lock:
                    status = receiver.next_status
                    receiver.requests.append(
                        {
                            "path": self.path,
                            "auth": auth,
                            "content_type": ctype,
                            "json": payload,
                        }
                    )
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"accepted":true}')

            def log_message(self, *_args):
                pass

        self.port = free_port()
        self.server = ThreadingHTTPServer(("127.0.0.1", self.port), Handler)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(cert, key)
        self.server.socket = context.wrap_socket(self.server.socket, server_side=True)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def url(self, path="/v1/email/send") -> str:
        return f"https://localhost:{self.port}{path}"

    def wait_for(self, count: int, seconds: int = 10):
        for _ in range(seconds * 20):
            with self.lock:
                if len(self.requests) >= count:
                    return list(self.requests)
            time.sleep(0.05)
        raise AssertionError(f"Expected {count} API email deliveries, got {len(self.requests)}")


class SmtpsTlsSink:
    """Minimal implicit-TLS (SMTPS) sink supporting AUTH PLAIN and capturing MIME messages."""

    def __init__(self, cert: Path, key: Path):
        self.port = free_port()
        self.lock = threading.Lock()
        self.messages = []
        self._stop = False
        self.context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        self.context.load_cert_chain(cert, key)
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.sock.bind(("127.0.0.1", self.port))
        self.sock.listen(16)
        threading.Thread(target=self._accept_loop, daemon=True).start()

    def shutdown(self):
        self._stop = True
        try:
            self.sock.close()
        except OSError:
            pass

    def _accept_loop(self):
        while not self._stop:
            try:
                conn, _ = self.sock.accept()
            except OSError:
                break
            threading.Thread(target=self._handle_client, args=(conn,), daemon=True).start()

    def _handle_client(self, raw_conn: socket.socket):
        try:
            with self.context.wrap_socket(raw_conn, server_side=True) as tls_conn:
                tls_conn.settimeout(10)
                reader = tls_conn.makefile("rb")
                tls_conn.sendall(b"220 localhost ESMTP Ready\r\n")
                auth_plain = None
                mail_from = None
                rcpt_to = []
                while True:
                    line = reader.readline()
                    if not line:
                        break
                    cmd = line.decode("utf-8", errors="replace").strip()
                    upper = cmd.upper()
                    if upper.startswith("EHLO") or upper.startswith("HELO"):
                        tls_conn.sendall(
                            b"250-localhost\r\n250-AUTH PLAIN LOGIN\r\n250 8BITMIME\r\n"
                        )
                    elif upper.startswith("AUTH PLAIN"):
                        parts = cmd.split(" ", 2)
                        if len(parts) == 3 and parts[2]:
                            token_b64 = parts[2]
                        else:
                            tls_conn.sendall(b"334 \r\n")
                            token_b64 = reader.readline().decode("utf-8", errors="replace").strip()
                        raw_auth = base64.b64decode(token_b64)
                        segments = [s.decode("utf-8", errors="replace") for s in raw_auth.split(b"\x00")]
                        auth_plain = segments
                        tls_conn.sendall(b"235 2.7.0 Authentication successful\r\n")
                    elif upper.startswith("MAIL FROM:"):
                        mail_from = cmd.split(":", 1)[1].strip()
                        tls_conn.sendall(b"250 2.1.0 Ok\r\n")
                    elif upper.startswith("RCPT TO:"):
                        rcpt_to.append(cmd.split(":", 1)[1].strip())
                        tls_conn.sendall(b"250 2.1.5 Ok\r\n")
                    elif upper == "DATA":
                        tls_conn.sendall(b"354 End data with <CR><LF>.<CR><LF>\r\n")
                        data_lines = []
                        while True:
                            dline = reader.readline()
                            if not dline or dline in (b".\r\n", b".\n"):
                                break
                            if dline.startswith(b".."):
                                dline = dline[1:]
                            data_lines.append(dline)
                        raw_msg = b"".join(data_lines)
                        parsed = message_from_bytes(raw_msg)
                        plain, html_part = "", ""
                        for part in parsed.walk():
                            if part.get_content_maintype() == "multipart":
                                continue
                            payload = part.get_payload(decode=True).decode("utf-8", errors="replace")
                            if part.get_content_type() == "text/html":
                                html_part = payload
                            else:
                                plain = payload
                        with self.lock:
                            self.messages.append(
                                {
                                    "auth": auth_plain,
                                    "mail_from": mail_from,
                                    "rcpt_to": list(rcpt_to),
                                    "from": parsed.get("From", ""),
                                    "to": parsed.get("To", ""),
                                    "subject": parsed.get("Subject", ""),
                                    "text": plain,
                                    "html": html_part,
                                }
                            )
                        tls_conn.sendall(b"250 2.0.0 Queued\r\n")
                    elif upper == "QUIT":
                        tls_conn.sendall(b"221 2.0.0 Bye\r\n")
                        break
                    elif upper == "RSET" or upper == "NOOP":
                        tls_conn.sendall(b"250 2.0.0 Ok\r\n")
                    else:
                        tls_conn.sendall(b"250 Ok\r\n")
        except Exception:
            pass

    def wait_for(self, count: int, seconds: int = 10):
        for _ in range(seconds * 20):
            with self.lock:
                if len(self.messages) >= count:
                    return list(self.messages)
            time.sleep(0.05)
        raise AssertionError(f"Expected {count} SMTPS messages, got {len(self.messages)}")


def main():
    pg_bin = Path(
        os.environ.get("PG_BIN", "/Applications/Postgres.app/Contents/Versions/latest/bin")
    )
    pg_port, api_port = free_port(), free_port()
    admin_token = secrets.token_hex(32)
    with tempfile.TemporaryDirectory(prefix="identity-email-tpl-") as tmp:
        tmp = Path(tmp)
        cert, key = tmp / "tls.crt", tmp / "tls.key"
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
                "subjectAltName=DNS:localhost,IP:127.0.0.1",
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
        global_sink = SmtpsTlsSink(cert, key)
        api_receiver = HttpsEmailApiReceiver(cert, key)
        smtps_sink = SmtpsTlsSink(cert, key)
        data = tmp / "pg"
        subprocess.run(
            [pg_bin / "initdb", "-D", data, "-U", "identity", "-A", "trust", "--no-locale"],
            check=True,
            stdout=subprocess.DEVNULL,
        )
        pg_ctl = [pg_bin / "pg_ctl", "-D", data]
        subprocess.run(
            pg_ctl
            + ["-l", str(tmp / "pg.log"), "-o", f"-p {pg_port} -k {tmp} -h 127.0.0.1", "-w", "start"],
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
            "SMTP_URL": f"smtps://127.0.0.1:{global_sink.port}",
            "SMTP_FROM": "Identity <no-reply@identity.test>",
            "SMTP_CA_CERT_PATH": str(cert),
            "FEDERATION_ALLOW_PRIVATE_HOSTS": "localhost",
            "FEDERATION_CA_FILE": str(cert),
            "HOME": os.environ.get("HOME", ""),
        }
        process = None

        def start():
            nonlocal process
            log = (tmp / "api.log").open("a")
            process = subprocess.Popen(
                [ROOT / "backend/target/debug/identity-api"],
                cwd=tmp,
                stdout=log,
                stderr=subprocess.STDOUT,
                env=env,
            )
            for _ in range(150):
                if process.poll() is not None:
                    raise RuntimeError(
                        "API exited:\n" + (tmp / "api.log").read_text(errors="replace")[-3000:]
                    )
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
            summary = exercise(
                tmp,
                pg_bin,
                pg_port,
                f"http://127.0.0.1:{api_port}",
                admin_token,
                global_sink,
                smtps_sink,
                api_receiver,
            )
            print(json.dumps(summary, indent=2))
        finally:
            stop()
            global_sink.shutdown()
            smtps_sink.shutdown()
            api_receiver.server.shutdown()
            subprocess.run(pg_ctl + ["-m", "fast", "-w", "stop"], check=True, stdout=subprocess.DEVNULL)


def exercise(tmp, pg_bin, pg_port, base, admin_token, global_sink, smtps_sink, api_receiver):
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

    def call(method, path, data=None, headers=None, form=False):
        headers = dict(headers or {})
        body = None
        if data is not None:
            headers["Content-Type"] = (
                "application/x-www-form-urlencoded" if form else "application/json"
            )
            body = (urllib.parse.urlencode(data) if form else json.dumps(data)).encode()
        request = urllib.request.Request(base + path, data=body, headers=headers, method=method)
        try:
            response = HTTP.open(request, timeout=20)
        except urllib.error.HTTPError as error:
            response = error
        raw = response.read().decode("utf-8", errors="replace")
        try:
            return response.code, json.loads(raw)
        except ValueError:
            return response.code, raw

    def expect(response, status, label):
        assert response[0] == status, (
            f"{label}: expected {status}, got {response[0]} {str(response[1])[:300]}"
        )
        return response[1]

    def make_tenant_with_owner(slug_prefix: str, brand_name: str):
        tenant_id = expect(
            call("POST", "/v1/tenants", {"slug": f"{slug_prefix}-{uuid4().hex[:8]}"}, admin),
            201,
            "create tenant",
        )["id"]
        realm_id = expect(
            call("POST", "/v1/realms", {"tenant_id": tenant_id, "name": f"{slug_prefix}-dev"}, admin),
            201,
            "create realm",
        )["id"]
        org_id = expect(
            call(
                "POST",
                "/v1/organizations",
                {"tenant_id": tenant_id, "realm_id": realm_id, "name": f"{brand_name} <Root & Co>"},
                admin,
            ),
            201,
            "create root org",
        )["id"]
        owner_id = expect(
            call(
                "POST",
                "/v1/users",
                {"tenant_id": tenant_id, "realm_id": realm_id, "username": "owner"},
                admin,
            ),
            201,
            "create owner",
        )["id"]
        pw = "Owner-Password-" + secrets.token_hex(8)
        expect(
            call(
                "POST",
                "/v1/credentials/password",
                {"tenant_id": tenant_id, "user_id": owner_id, "password": pw},
                admin,
            ),
            204,
            "owner password",
        )
        expect(
            call(
                "PUT",
                f"/v1/tenants/{tenant_id}/users/{owner_id}/profile",
                {
                    "email": f"owner@{slug_prefix}.example",
                    "email_verified": True,
                    "full_name": "Workspace Owner",
                },
                admin,
            ),
            204,
            "owner profile",
        )
        expect(
            call(
                "POST",
                "/v1/memberships",
                {"tenant_id": tenant_id, "user_id": owner_id, "organization_id": org_id},
                admin,
            ),
            201,
            "owner membership",
        )
        role_id = expect(
            call(
                "POST",
                "/v1/roles",
                {
                    "tenant_id": tenant_id,
                    "realm_id": realm_id,
                    "name": "owner-role",
                    "permissions": [
                        "admin:branding:manage",
                        "admin:users:manage",
                        "admin:roles:assign",
                        "admin:subscriptions:read",
                        "admin:audit:read",
                    ],
                },
                admin,
            ),
            201,
            "owner role",
        )["id"]
        expect(
            call(
                "POST",
                "/v1/role-assignments",
                {
                    "tenant_id": tenant_id,
                    "user_id": owner_id,
                    "role_id": role_id,
                    "organization_id": org_id,
                    "scope": "subtree",
                },
                admin,
            ),
            201,
            "owner grant",
        )
        token = expect(
            call(
                "POST",
                "/v1/login",
                {"tenant_id": tenant_id, "username": "owner", "password": pw},
            ),
            200,
            "owner login",
        )["access_token"]
        headers = {
            "Cookie": f"identity_session={token}",
            "Origin": ORIGIN,
        }
        expect(
            call(
                "PUT",
                f"/realms/{realm_id}/buyer-api/branding",
                {
                    "brand_name": brand_name,
                    "welcome_message": f"Welcome to {brand_name}.",
                    "primary_color": "#087A4E",
                },
                headers,
            ),
            204,
            "set brand name",
        )
        return tenant_id, realm_id, org_id, owner_id, role_id, headers

    tenant_a, realm_a, org_a, _owner_a, role_a, owner_headers_a = make_tenant_with_owner("alpha", "Northstar")
    tenant_b, realm_b, _org_b, _owner_b, _role_b, owner_headers_b = make_tenant_with_owner("beta", "Southwind")

    # Create an unprivileged member in tenant A to test RBAC.
    viewer_id = expect(
        call(
            "POST",
            "/v1/users",
            {"tenant_id": tenant_a, "realm_id": realm_a, "username": "viewer"},
            admin,
        ),
        201,
        "create viewer",
    )["id"]
    viewer_pw = "Viewer-Password-" + secrets.token_hex(8)
    expect(
        call(
            "POST",
            "/v1/credentials/password",
            {"tenant_id": tenant_a, "user_id": viewer_id, "password": viewer_pw},
            admin,
        ),
        204,
        "viewer password",
    )
    expect(
        call(
            "POST",
            "/v1/memberships",
            {"tenant_id": tenant_a, "user_id": viewer_id, "organization_id": org_a},
            admin,
        ),
        201,
        "viewer membership",
    )
    viewer_token = expect(
        call("POST", "/v1/login", {"tenant_id": tenant_a, "username": "viewer", "password": viewer_pw}),
        200,
        "viewer login",
    )["access_token"]
    viewer_headers = {"Cookie": f"identity_session={viewer_token}", "Origin": ORIGIN}

    # 1. Default templates & provider status
    provider_initial = expect(
        call("GET", f"/realms/{realm_a}/buyer-api/email-provider", headers=owner_headers_a),
        200,
        "get initial provider",
    )
    assert provider_initial["configured"] is False
    assert provider_initial["fallback_available"] is True
    assert provider_initial["has_credential"] is False

    templates_initial = expect(
        call("GET", f"/realms/{realm_a}/buyer-api/email-templates", headers=owner_headers_a),
        200,
        "list initial templates",
    )
    kinds = [t["kind"] for t in templates_initial]
    assert kinds == ["verify_email", "reset_password", "welcome", "invite", "mfa"], kinds
    by_kind = {t["kind"]: t for t in templates_initial}
    assert by_kind["verify_email"]["enabled"] is True
    assert by_kind["welcome"]["enabled"] is False
    assert by_kind["mfa"]["button_label"] == ""
    assert "code" in by_kind["mfa"]["allowed_variables"]
    assert "organization_name" in by_kind["invite"]["allowed_variables"]

    # 2. Negative tests: template injection, unknown variables, raw HTML, CRLF, MFA link restrictions
    negative_template_cases = [
        (
            "verify_email",
            {
                "enabled": True,
                "subject": "Verify {{{brand_name}}}",
                "intro": "Confirm {{user_email}}",
                "button_label": "Verify",
                "closing": "Expires in {{expires_minutes}}",
            },
            "triple brace",
        ),
        (
            "verify_email",
            {
                "enabled": True,
                "subject": "Verify {% if admin %}now{% endif %}",
                "intro": "Confirm {{user_email}}",
                "button_label": "Verify",
                "closing": "Expires in {{expires_minutes}}",
            },
            "jinja tag",
        ),
        (
            "verify_email",
            {
                "enabled": True,
                "subject": "Verify ${user_email}",
                "intro": "Confirm {{user_email}}",
                "button_label": "Verify",
                "closing": "Expires in {{expires_minutes}}",
            },
            "js template expr",
        ),
        (
            "verify_email",
            {
                "enabled": True,
                "subject": "Verify {{secret_token}}",
                "intro": "Confirm {{user_email}}",
                "button_label": "Verify",
                "closing": "Expires in {{expires_minutes}}",
            },
            "disallowed variable",
        ),
        (
            "verify_email",
            {
                "enabled": True,
                "subject": "Verify {{code}}",
                "intro": "Confirm {{user_email}}",
                "button_label": "Verify",
                "closing": "Expires in {{expires_minutes}}",
            },
            "mfa variable in verify_email",
        ),
        (
            "verify_email",
            {
                "enabled": True,
                "subject": "Verify your account",
                "intro": "Hello <script>alert(1)</script> {{user_email}}",
                "button_label": "Verify",
                "closing": "Expires in {{expires_minutes}}",
            },
            "raw HTML script in intro",
        ),
        (
            "verify_email",
            {
                "enabled": True,
                "subject": "Verify\r\nBcc: attacker@evil.test",
                "intro": "Confirm {{user_email}}",
                "button_label": "Verify",
                "closing": "Expires in {{expires_minutes}}",
            },
            "CRLF header injection in subject",
        ),
        (
            "mfa",
            {
                "enabled": True,
                "subject": "Your code",
                "intro": "Sign in without code placeholder",
                "button_label": "",
                "closing": "Ignore if not requested.",
            },
            "mfa missing {{code}}",
        ),
        (
            "mfa",
            {
                "enabled": True,
                "subject": "Your code",
                "intro": "Code: {{code}}",
                "button_label": "Click here",
                "closing": "Ignore if not requested.",
            },
            "mfa with button_label",
        ),
        (
            "mfa",
            {
                "enabled": True,
                "subject": "Your code",
                "intro": "Code: {{code}} at https://phish.example.test",
                "button_label": "",
                "closing": "Ignore if not requested.",
            },
            "mfa with URL in body",
        ),
    ]
    for kind, bad_spec, reason in negative_template_cases:
        expect(
            call(
                "PUT",
                f"/realms/{realm_a}/buyer-api/email-templates/{kind}",
                bad_spec,
                owner_headers_a,
            ),
            400,
            f"reject template ({reason})",
        )
        preview_spec = {k: v for k, v in bad_spec.items() if k != "enabled"}
        expect(
            call(
                "POST",
                f"/realms/{realm_a}/buyer-api/email-templates/{kind}/preview",
                preview_spec,
                owner_headers_a,
            ),
            400,
            f"reject preview ({reason})",
        )

    # 3. Preview escaping test: XSS & header injection in sample variable values
    preview = expect(
        call(
            "POST",
            f"/realms/{realm_a}/buyer-api/email-templates/invite/preview",
            {
                "subject": "Join {{organization_name}} on {{brand_name}}",
                "intro": "Hello {{user_email}}, join {{organization_name}}.",
                "button_label": "Join {{organization_name}}",
                "closing": "Expires in {{expires_days}} days.",
                "variables": {
                    "organization_name": "<script>alert('xss')</script>\r\nBcc:bad@evil.test",
                },
            },
            owner_headers_a,
        ),
        200,
        "preview invite with XSS variable",
    )
    assert "\r" not in preview["subject"] and "\n" not in preview["subject"]
    assert "<script>" not in preview["html"]
    assert "&lt;script&gt;alert(&#39;xss&#39;)&lt;/script&gt;" in preview["html"]

    # 4. Negative tests for email provider (TLS, SSRF, embedded password, invalid sender)
    negative_provider_cases = [
        (
            {
                "kind": "smtp",
                "enabled": True,
                "from_address": "no-reply@northstar.example",
                "smtp_url": "smtp://mail.northstar.example:25",
                "credential": "secret-pass",
            },
            "plaintext smtp without tls=required",
        ),
        (
            {
                "kind": "smtp",
                "enabled": True,
                "from_address": "no-reply@northstar.example",
                "smtp_url": "smtp://mail.northstar.example:587?tls=opportunistic",
                "credential": "secret-pass",
            },
            "opportunistic smtp tls",
        ),
        (
            {
                "kind": "smtp",
                "enabled": True,
                "from_address": "no-reply@northstar.example",
                "smtp_url": "smtps://mailer:embedded-secret@mail.northstar.example:465",
                "credential": "secret-pass",
            },
            "password embedded in smtp_url",
        ),
        (
            {
                "kind": "smtp",
                "enabled": True,
                "from_address": "no-reply@northstar.example",
                "smtp_url": "smtps://127.0.0.1:465",
                "credential": "secret-pass",
            },
            "loopback IP smtp_url SSRF",
        ),
        (
            {
                "kind": "smtp",
                "enabled": True,
                "from_address": "no-reply@northstar.example",
                "smtp_url": "smtps://169.254.169.254:465",
                "credential": "secret-pass",
            },
            "link-local metadata smtp_url SSRF",
        ),
        (
            {
                "kind": "api",
                "enabled": True,
                "from_address": "no-reply@northstar.example",
                "api_url": "http://api.northstar.example/v1/send",
                "credential": "api-secret-key",
            },
            "non-HTTPS api_url",
        ),
        (
            {
                "kind": "api",
                "enabled": True,
                "from_address": "no-reply@northstar.example",
                "api_url": "https://127.0.0.1/v1/send",
                "credential": "api-secret-key",
            },
            "loopback IP api_url SSRF",
        ),
        (
            {
                "kind": "api",
                "enabled": True,
                "from_address": "no-reply@northstar.example",
                "api_url": "https://169.254.169.254/latest/meta-data",
                "credential": "api-secret-key",
            },
            "metadata IP api_url SSRF",
        ),
        (
            {
                "kind": "api",
                "enabled": True,
                "from_address": "bad\r\n@northstar.example",
                "api_url": "https://api.northstar.example/v1/send",
                "credential": "api-secret-key",
            },
            "header injection in from_address",
        ),
        (
            {
                "kind": "api",
                "enabled": True,
                "from_address": "no-reply@northstar.example",
                "from_name": "Northstar <Evil>",
                "api_url": "https://api.northstar.example/v1/send",
                "credential": "api-secret-key",
            },
            "angle brackets in from_name",
        ),
    ]
    for bad_provider, reason in negative_provider_cases:
        expect(
            call(
                "PUT",
                f"/realms/{realm_a}/buyer-api/email-provider",
                bad_provider,
                owner_headers_a,
            ),
            400,
            f"reject provider ({reason})",
        )

    # 5. CSRF, RBAC, and cross-tenant isolation negative tests
    valid_verify_spec = {
        "enabled": True,
        "subject": by_kind["verify_email"]["subject"],
        "intro": by_kind["verify_email"]["intro"],
        "button_label": by_kind["verify_email"]["button_label"],
        "closing": by_kind["verify_email"]["closing"],
    }
    no_origin_headers = {"Cookie": owner_headers_a["Cookie"]}
    expect(
        call(
            "PUT",
            f"/realms/{realm_a}/buyer-api/email-templates/verify_email",
            valid_verify_spec,
            no_origin_headers,
        ),
        403,
        "missing CSRF Origin rejected",
    )
    expect(
        call("GET", f"/realms/{realm_a}/buyer-api/email-templates", headers=viewer_headers),
        403,
        "unprivileged viewer cannot read email templates",
    )
    expect(
        call(
            "PUT",
            f"/realms/{realm_a}/buyer-api/email-templates/verify_email",
            valid_verify_spec,
            viewer_headers,
        ),
        403,
        "unprivileged viewer cannot update email templates",
    )
    expect(
        call("GET", f"/realms/{realm_a}/buyer-api/email-provider", headers=owner_headers_b),
        403,
        "tenant B owner cannot read tenant A email provider",
    )
    expect(
        call(
            "PUT",
            f"/realms/{realm_a}/buyer-api/email-templates/verify_email",
            valid_verify_spec,
            owner_headers_b,
        ),
        403,
        "tenant B owner cannot modify tenant A email template",
    )

    # 6. Configure per-tenant HTTPS API provider & verify encryption at rest + secret redaction
    api_secret = "mailapi_live_" + secrets.token_hex(16)
    saved_api_provider = expect(
        call(
            "PUT",
            f"/realms/{realm_a}/buyer-api/email-provider",
            {
                "kind": "api",
                "enabled": True,
                "from_address": "security@northstar.example",
                "from_name": "Northstar Security",
                "api_url": api_receiver.url("/v1/send"),
                "credential": api_secret,
            },
            owner_headers_a,
        ),
        200,
        "save HTTPS API email provider",
    )
    assert saved_api_provider["configured"] is True
    assert saved_api_provider["kind"] == "api"
    assert saved_api_provider["has_credential"] is True
    assert api_secret not in json.dumps(saved_api_provider)

    # Verify DB ciphertext is encrypted and bound to tenant_a
    raw_hex = sql(
        f"SELECT encode(encrypted_credential, 'hex') FROM tenant_email_providers WHERE tenant_id = '{tenant_a}'"
    )
    assert raw_hex, "encrypted_credential must be stored"
    assert api_secret.encode("utf-8").hex() not in raw_hex.lower()

    # Tamper with ciphertext -> test send fails closed (503)
    sql(
        f"UPDATE tenant_email_providers SET encrypted_credential = decode('{'00' * 32}', 'hex') WHERE tenant_id = '{tenant_a}'"
    )
    expect(
        call(
            "POST",
            f"/realms/{realm_a}/buyer-api/email-provider/test",
            {"to": "ops@northstar.example"},
            owner_headers_a,
        ),
        503,
        "tampered credential fails closed",
    )
    # Restore valid provider without resending credential after re-saving with credential
    expect(
        call(
            "PUT",
            f"/realms/{realm_a}/buyer-api/email-provider",
            {
                "kind": "api",
                "enabled": True,
                "from_address": "security@northstar.example",
                "from_name": "Northstar Security",
                "api_url": api_receiver.url("/v1/send"),
                "credential": api_secret,
            },
            owner_headers_a,
        ),
        200,
        "restore HTTPS API provider",
    )
    # Updating from_name with credential=None preserves existing encrypted credential
    expect(
        call(
            "PUT",
            f"/realms/{realm_a}/buyer-api/email-provider",
            {
                "kind": "api",
                "enabled": True,
                "from_address": "security@northstar.example",
                "from_name": "Northstar Identity",
                "api_url": api_receiver.url("/v1/send"),
                "credential": None,
            },
            owner_headers_a,
        ),
        200,
        "update provider keeping existing credential",
    )
    expect(
        call(
            "POST",
            f"/realms/{realm_a}/buyer-api/email-provider/test",
            {"to": "ops@northstar.example"},
            owner_headers_a,
        ),
        204,
        "send provider test via HTTPS API",
    )
    api_deliveries = api_receiver.wait_for(1)
    assert api_deliveries[-1]["auth"] == f"Bearer {api_secret}"
    assert api_deliveries[-1]["json"]["from"] == {
        "email": "security@northstar.example",
        "name": "Northstar Identity",
    }
    assert api_deliveries[-1]["json"]["to"] == [{"email": "ops@northstar.example"}]
    assert "Northstar" in api_deliveries[-1]["json"]["subject"]

    # 7. Customize all 5 templates in Tenant A and test-send each via API provider
    custom_templates = {
        "verify_email": {
            "enabled": True,
            "subject": "[{{brand_name}}] Confirm {{user_email}}",
            "intro": "Welcome to {{brand_name}}, {{user_email}}. Confirm your email below:",
            "button_label": "Confirm {{brand_name}} Email",
            "closing": "Link valid for {{expires_minutes}} minutes.",
        },
        "reset_password": {
            "enabled": True,
            "subject": "[{{brand_name}}] Password reset for {{user_email}}",
            "intro": "Reset the {{brand_name}} password for {{user_email}}:",
            "button_label": "Choose New Password",
            "closing": "Reset link expires in {{expires_minutes}} minutes.",
        },
        "welcome": {
            "enabled": True,
            "subject": "Welcome to {{brand_name}}, {{user_email}}!",
            "intro": "Your {{brand_name}} account ({{user_email}}) is now verified.",
            "button_label": "Continue to {{brand_name}}",
            "closing": "Thank you for verifying your account.",
        },
        "invite": {
            "enabled": True,
            "subject": "[{{brand_name}}] Invitation to {{organization_name}}",
            "intro": "{{user_email}}, you were invited to {{organization_name}} on {{brand_name}}.",
            "button_label": "Join {{organization_name}}",
            "closing": "Invitation expires in {{expires_days}} days.",
        },
        "mfa": {
            "enabled": True,
            "subject": "[{{brand_name}}] Verification code for {{user_email}}",
            "intro": "Enter this {{brand_name}} code to sign in:\n\n{{code}}\n\nValid for {{expires_minutes}} minutes.",
            "button_label": "",
            "closing": "If you did not request this code, ignore this message.",
        },
    }
    for kind, spec in custom_templates.items():
        saved = expect(
            call(
                "PUT",
                f"/realms/{realm_a}/buyer-api/email-templates/{kind}",
                spec,
                owner_headers_a,
            ),
            200,
            f"save custom {kind} template",
        )
        assert saved["customized"] is True
        assert saved["enabled"] is True
        expect(
            call(
                "POST",
                f"/realms/{realm_a}/buyer-api/email-templates/{kind}/test-send",
                {"to": f"test-{kind}@northstar.example"},
                owner_headers_a,
            ),
            204,
            f"test-send {kind} template",
        )
    api_deliveries = api_receiver.wait_for(6)
    assert len(api_deliveries) == 6

    # 8. Switch Tenant A to per-tenant TLS SMTPS provider and exercise live runtime flows!
    smtp_password = "smtps_secret_" + secrets.token_hex(12)
    saved_smtp_provider = expect(
        call(
            "PUT",
            f"/realms/{realm_a}/buyer-api/email-provider",
            {
                "kind": "smtp",
                "enabled": True,
                "from_address": "mailer@northstar.example",
                "from_name": "Northstar Mailer",
                "smtp_url": f"smtps://northstar-smtp-user@localhost:{smtps_sink.port}",
                "credential": smtp_password,
            },
            owner_headers_a,
        ),
        200,
        "save SMTPS email provider",
    )
    assert saved_smtp_provider["kind"] == "smtp"
    assert saved_smtp_provider["has_credential"] is True
    assert smtp_password not in json.dumps(saved_smtp_provider)

    # 8a. Live flow: Admin creates user & sends verification -> custom `verify_email` via SMTPS,
    # then user confirms verification -> custom `welcome` email sent via SMTPS!
    expect(
        call(
            "POST",
            f"/realms/{realm_a}/admin-api/orgs/{org_a}/users",
            {
                "username": "alice",
                "email": "alice@northstar.example",
                "full_name": "Alice Northstar",
                "password": "Alice-Initial-Password-123!",
            },
            owner_headers_a,
        ),
        201,
        "create user alice with verification email",
    )
    smtps_msgs = smtps_sink.wait_for(1)
    verify_msg = smtps_msgs[-1]
    assert verify_msg["auth"] == ["", "northstar-smtp-user", smtp_password]
    assert verify_msg["subject"] == "[Northstar] Confirm alice@northstar.example"
    assert "Welcome to Northstar, alice@northstar.example." in verify_msg["text"]
    assert "Confirm Northstar Email" in verify_msg["html"]
    match = re.search(r"https?://[^\s\"<>]+/browser/verify-email\?[^\s\"<>]+", verify_msg["text"])
    assert match, verify_msg["text"]
    verify_url = urllib.parse.urlparse(match.group(0))
    verify_key = urllib.parse.parse_qs(verify_url.query)["key"][0]
    expect(
        call(
            "POST",
            "/browser/verify-email",
            {"key": verify_key, "source": "account"},
            {"Origin": ORIGIN},
            form=True,
        ),
        303,
        "confirm alice email",
    )
    smtps_msgs = smtps_sink.wait_for(2)
    welcome_msg = smtps_msgs[-1]
    assert welcome_msg["subject"] == "Welcome to Northstar, alice@northstar.example!"
    assert "Your Northstar account (alice@northstar.example) is now verified." in welcome_msg["text"]

    # 8b. Live flow: Password reset request -> custom `reset_password` template via SMTPS
    expect(
        call(
            "PUT",
            f"/v1/realms/{realm_a}/authentication-policy",
            {
                "otp": "conditional",
                "otp_roles": [],
                "verify_email": False,
                "terms_required": False,
                "reset_password_allowed": True,
                "passwordless_email": False,
            },
            admin,
        ),
        204,
        "enable reset_password_allowed on realm_a",
    )
    expect(
        call(
            "POST",
            "/browser/reset-password",
            {
                "username": "alice@northstar.example",
                "return_to": f"/realms/{realm_a}/console/account",
            },
            {"Origin": ORIGIN},
            form=True,
        ),
        200,
        "request password reset for alice",
    )
    smtps_msgs = smtps_sink.wait_for(3)
    reset_msg = smtps_msgs[-1]
    assert reset_msg["subject"] == "[Northstar] Password reset for alice@northstar.example"
    assert "Reset the Northstar password for alice@northstar.example:" in reset_msg["text"]
    assert "Choose New Password" in reset_msg["html"]

    # 8c. Live flow: Organization invitation -> custom `invite` template with HTML-escaped org name
    expect(
        call(
            "POST",
            f"/realms/{realm_a}/admin-api/orgs/{org_a}/invitations",
            {
                "email": "bob@northstar.example",
                "username": "bob",
                "role_id": role_a,
                "scope": "local",
            },
            owner_headers_a,
        ),
        201,
        "invite bob to org_a",
    )
    smtps_msgs = smtps_sink.wait_for(4)
    invite_msg = smtps_msgs[-1]
    assert invite_msg["subject"] == "[Northstar] Invitation to Northstar <Root & Co>"
    assert "bob@northstar.example, you were invited to Northstar <Root & Co> on Northstar." in invite_msg["text"]
    assert "Northstar &lt;Root &amp; Co&gt;" in invite_msg["html"]

    # 8d. Live flow: Email MFA code -> custom `mfa` template via SMTPS
    alice_session = expect(
        call(
            "POST",
            "/v1/login",
            {
                "tenant_id": tenant_a,
                "username": "alice",
                "password": "Alice-Initial-Password-123!",
            },
        ),
        200,
        "alice login before enabling email mfa",
    )["access_token"]
    expect(
        call(
            "POST",
            f"/realms/{realm_a}/account-api/email-mfa",
            headers={"Cookie": f"identity_session={alice_session}", "Origin": ORIGIN},
        ),
        204,
        "enable email mfa for alice",
    )
    mfa_login = expect(
        call(
            "POST",
            "/v1/login",
            {
                "tenant_id": tenant_a,
                "username": "alice",
                "password": "Alice-Initial-Password-123!",
            },
        ),
        200,
        "alice login returns MFAChallenge",
    )
    assert mfa_login["token_type"] == "MFAChallenge"
    expect(
        call("POST", "/v1/mfa/email/send", {"challenge": mfa_login["access_token"]}),
        204,
        "send email MFA code to alice",
    )
    smtps_msgs = smtps_sink.wait_for(5)
    mfa_msg = smtps_msgs[-1]
    assert mfa_msg["subject"] == "[Northstar] Verification code for alice@northstar.example"
    code_match = re.search(r"\b(\d{6})\b", mfa_msg["text"])
    assert code_match, mfa_msg["text"]
    expect(
        call(
            "POST",
            "/v1/mfa/totp/verify-login",
            {"challenge": mfa_login["access_token"], "code": code_match.group(1)},
        ),
        200,
        "verify alice email MFA code",
    )

    # 9. Tenant B isolation check: Tenant B still has default templates and uses global fallback SMTP
    b_templates = expect(
        call("GET", f"/realms/{realm_b}/buyer-api/email-templates", headers=owner_headers_b),
        200,
        "tenant B templates remain default",
    )
    assert all(not t["customized"] for t in b_templates)
    before_global = len(global_sink.messages)
    expect(
        call(
            "POST",
            f"/realms/{realm_b}/buyer-api/email-templates/verify_email/test-send",
            {"to": "check@southwind.example"},
            owner_headers_b,
        ),
        204,
        "tenant B test-send uses global fallback",
    )
    global_msgs = global_sink.wait_for(before_global + 1)
    assert global_msgs[-1]["subject"] == "Verify your email address"

    # 10. Reset template & delete custom provider in Tenant A, verify audit log actions & no leaked secrets
    reset_tpl = expect(
        call(
            "DELETE",
            f"/realms/{realm_a}/buyer-api/email-templates/verify_email",
            headers=owner_headers_a,
        ),
        200,
        "reset verify_email template to default",
    )
    assert reset_tpl["customized"] is False
    assert reset_tpl["subject"] == "Verify your email address"

    expect(
        call("DELETE", f"/realms/{realm_a}/buyer-api/email-provider", headers=owner_headers_a),
        204,
        "delete tenant A custom provider",
    )
    after_delete = expect(
        call("GET", f"/realms/{realm_a}/buyer-api/email-provider", headers=owner_headers_a),
        200,
        "get provider after delete",
    )
    assert after_delete["configured"] is False

    audit_actions = sql(
        f"SELECT string_agg(DISTINCT action, ',' ORDER BY action) FROM audit_events WHERE tenant_id = '{tenant_a}' AND action LIKE 'tenant.email_%'"
    ).split(",")
    expected_actions = [
        "tenant.email_provider.deleted",
        "tenant.email_provider.tested",
        "tenant.email_provider.updated",
        "tenant.email_template.reset",
        "tenant.email_template.test_sent",
        "tenant.email_template.updated",
    ]
    assert audit_actions == expected_actions, f"unexpected audit actions: {audit_actions}"

    api_log_text = (tmp / "api.log").read_text(errors="replace")
    assert api_secret not in api_log_text, "API secret leaked in logs"
    assert smtp_password not in api_log_text, "SMTP password leaked in logs"

    return {
        "status": "ok",
        "templates_tested": kinds,
        "api_deliveries": len(api_deliveries),
        "smtps_deliveries": len(smtps_msgs),
        "negative_template_cases": len(negative_template_cases),
        "negative_provider_cases": len(negative_provider_cases),
        "audit_actions": audit_actions,
    }


if __name__ == "__main__":
    main()
