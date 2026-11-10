#!/usr/bin/env python3
"""GAP-PASSWORDLESS: passwordless email sign-in (code and link) against a disposable PostgreSQL
cluster, the real API binary and an in-process SMTP sink.

Requires PG_BIN, a built `backend/target/debug/identity-api`, and the `cryptography` and `PyJWT`
packages (use the project .venv). Never prints codes, links, sessions or tokens.
"""
import base64
import email
import email.policy
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import socket
import socketserver
import struct
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from uuid import uuid4

import jwt
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "http://localhost:3000"
CALLBACK = "https://app.example/cb"
IP_HEADER = "X-Test-Client-IP"


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_args, **_kwargs):
        return None


HTTP = urllib.request.build_opener(NoRedirect)


class SmtpSink:
    """Minimal plaintext SMTP server on loopback that keeps every message."""

    def __init__(self):
        self.messages = []
        sink = self

        class Handler(socketserver.StreamRequestHandler):
            def handle(self):
                self.wfile.write(b"220 sink ESMTP\r\n")
                recipients = []
                while True:
                    line = self.rfile.readline()
                    if not line:
                        return
                    verb = line[:4].upper()
                    if verb == b"EHLO":
                        self.wfile.write(b"250-sink\r\n250 OK\r\n")
                    elif verb == b"RCPT":
                        recipients.append(re.search(rb"<([^>]*)>", line).group(1).decode())
                        self.wfile.write(b"250 OK\r\n")
                    elif verb == b"DATA":
                        self.wfile.write(b"354 go\r\n")
                        data = b""
                        while not data.endswith(b"\r\n.\r\n"):
                            chunk = self.rfile.readline()
                            if not chunk:
                                return
                            data += chunk
                        message = email.message_from_bytes(data[:-5].replace(b"\r\n..", b"\r\n."),
                                                           policy=email.policy.default)
                        sink.messages.append({"to": list(recipients), "message": message})
                        recipients = []
                        self.wfile.write(b"250 OK\r\n")
                    elif verb == b"QUIT":
                        self.wfile.write(b"221 bye\r\n")
                        return
                    else:
                        self.wfile.write(b"250 OK\r\n")

        self.port = free_port()
        self.server = socketserver.ThreadingTCPServer(("127.0.0.1", self.port), Handler)
        self.server.daemon_threads = True
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def to(self, address):
        return [m for m in self.messages if address in m["to"]]

    def wait(self, address, count, label):
        for _ in range(60):
            found = self.to(address)
            if len(found) >= count:
                text = found[count - 1]["message"].get_body(("plain",)).get_content()
                code = re.search(r"code is (\d{6})", text).group(1)
                link = re.search(r"https?://\S+/browser/passwordless/link\?token=([0-9a-f]{64})", text).group(1)
                return code, link
            time.sleep(0.1)
        raise AssertionError(f"{label}: expected {count} message(s), got {len(self.to(address))}")


def totp(seed, offset=0):
    counter = int(time.time()) // 30 + offset
    digest = hmac.new(seed, struct.pack(">Q", counter), hashlib.sha1).digest()
    start = digest[19] & 0xF
    return f"{(int.from_bytes(digest[start:start + 4], 'big') & 0x7FFFFFFF) % 1_000_000:06d}"


def main():
    pg_bin = Path(os.environ["PG_BIN"])
    pg_port, api_port = free_port(), free_port()
    admin_token = secrets.token_hex(32)
    mfa_key = secrets.token_hex(32)
    sink = SmtpSink()
    with tempfile.TemporaryDirectory(prefix="identity-passwordless-") as tmp:
        tmp = Path(tmp)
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
            "MFA_ENCRYPTION_KEY_HEX": mfa_key,
            "SMTP_URL": f"smtp://127.0.0.1:{sink.port}",
            "SMTP_FROM": "Identity <no-reply@identity.test>",
            "TRUSTED_CLIENT_IP_HEADER": IP_HEADER,
        }
        log = (tmp / "api.log").open("w")
        process = subprocess.Popen([ROOT / "backend/target/debug/identity-api"], cwd=tmp, stdout=log,
                                   stderr=subprocess.STDOUT, env=env)
        try:
            for _ in range(150):
                if process.poll() is not None:
                    raise RuntimeError("API exited:\n" + (tmp / "api.log").read_text(errors="replace")[-3000:])
                try:
                    with urllib.request.urlopen(f"http://127.0.0.1:{api_port}/health", timeout=1):
                        break
                except OSError:
                    time.sleep(0.2)
            exercise(tmp, pg_bin, pg_port, f"http://127.0.0.1:{api_port}", admin_token, mfa_key, sink)
        finally:
            process.terminate()
            process.wait(timeout=10)
            sink.server.shutdown()
            subprocess.run(pg_ctl + ["-m", "fast", "-w", "stop"], check=True, stdout=subprocess.DEVNULL)


def exercise(tmp, pg_bin, pg_port, base, admin_token, mfa_key, sink):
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
        return response

    class Browser:
        def __init__(self, ip="198.51.100.7"):
            self.jar, self.ip = {}, ip

        def req(self, method, path, data=None, origin=True):
            headers = {IP_HEADER: self.ip}
            if self.jar:
                headers["Cookie"] = "; ".join(f"{k}={v}" for k, v in self.jar.items())
            if method == "POST" and origin:
                headers["Origin"] = ORIGIN
            response = call(method, path, data, headers, form=data is not None)
            for line in response[2].get_all("Set-Cookie") or []:
                name, _, rest = line.partition("=")
                value = rest.split(";", 1)[0]
                if value:
                    self.jar[name.strip()] = value
                else:
                    self.jar.pop(name.strip(), None)
            return response

    # ------------------------------------------------------------ fixture
    tenant = expect(call("POST", "/v1/tenants", {"slug": "pl-" + uuid4().hex[:8]}, admin), 201, "tenant")[1]["id"]
    realm = expect(call("POST", "/v1/realms", {"tenant_id": tenant, "name": "pl"}, admin), 201, "realm")[1]["id"]
    other_tenant = expect(call("POST", "/v1/tenants", {"slug": "pl-other-" + uuid4().hex[:8]}, admin), 201, "tenant")[1]["id"]
    # Users live in an environment, so the other tenant needs one before it can hold an account.
    expect(call("POST", "/v1/realms", {"tenant_id": other_tenant, "name": "pl-other"}, admin), 201, "other realm")
    expect(call("POST", "/v1/clients", {"realm_id": realm, "client_id": "pl-app", "redirect_uris": [CALLBACK]}, admin),
           201, "client")

    def user(name, address, verified=True, in_tenant=None):
        owner_tenant = in_tenant or tenant
        uid = expect(call("POST", "/v1/users", {"tenant_id": owner_tenant, "username": name}, admin), 201, "user")[1]["id"]
        sql(f"UPDATE users SET email='{address}',email_verified={'true' if verified else 'false'} "
            f"WHERE tenant_id='{owner_tenant}' AND id='{uid}';")
        return uid

    alice = user("alice", "alice@example.test")
    bob = user("bob", "bob@example.test")
    user("carol", "carol@example.test", verified=False)
    dave = user("dave", "dave@example.test")
    user("zed", "zed@example.test", in_tenant=other_tenant)
    seed = secrets.token_bytes(20)
    nonce = secrets.token_bytes(12)
    sealed = nonce + AESGCM(bytes.fromhex(mfa_key)).encrypt(nonce, seed, None)
    sql(f"INSERT INTO user_totp(tenant_id,user_id,seed_encrypted,enabled) VALUES ('{tenant}','{bob}',decode('{sealed.hex()}','hex'),true);"
        f"INSERT INTO user_email_mfa(tenant_id,user_id,address) VALUES ('{tenant}','{dave}','dave@example.test');")

    def authorize():
        verifier = secrets.token_urlsafe(48)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
        query = {"client_id": "pl-app", "redirect_uri": CALLBACK, "response_type": "code", "scope": "openid",
                 "code_challenge": challenge, "code_challenge_method": "S256", "state": secrets.token_hex(8)}
        return f"/realms/{realm}/protocol/openid-connect/auth?" + urllib.parse.urlencode(query), verifier

    def start(browser, address, return_to):
        return browser.req("POST", "/browser/passwordless", {"return_to": return_to, "email": address})

    def finish(browser, location, verifier):
        """Follows the authorization request to its code and exchanges it with the PKCE verifier."""
        path = location
        for _ in range(8):
            response = browser.req("GET", path)
            if response[0] in (302, 303):
                path = response[2]["Location"]
                if path.startswith(CALLBACK):
                    code = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(path).query))["code"]
                    tokens = expect(call("POST", f"/realms/{realm}/protocol/openid-connect/token",
                                         {"client_id": "pl-app", "grant_type": "authorization_code", "code": code,
                                          "redirect_uri": CALLBACK, "code_verifier": verifier}, form=True),
                                    200, "token exchange")[1]
                    return jwt.decode(tokens["id_token"], options={"verify_signature": False})
                continue
            if path.startswith("/browser/consent"):
                csrf = re.search(r"name='csrf' value='([0-9a-f]+)'", response[1]).group(1)
                path = browser.req("POST", "/browser/consent", {"csrf": csrf, "decision": "approve"})[2]["Location"]
                continue
            raise AssertionError(f"unexpected {path} {response[0]}")
        raise AssertionError("redirect loop")

    def reset_limits():
        sql("DELETE FROM passwordless_throttle;")

    # ------------------------------------------------------------ availability
    return_to, verifier = authorize()
    config = expect(call("GET", "/browser/login-config?" + urllib.parse.urlencode({"return_to": return_to})), 200, "config")[1]
    assert config["passwordless_email"] is False
    assert call("GET", "/browser/passwordless?" + urllib.parse.urlencode({"return_to": return_to}))[0] == 404
    assert start(Browser(), "alice@example.test", return_to)[0] == 404
    expect(call("PUT", f"/v1/realms/{realm}/authentication-policy", {"passwordless_email": True}, admin), 204, "enable")
    config = expect(call("GET", "/browser/login-config?" + urllib.parse.urlencode({"return_to": return_to})), 200, "config")[1]
    assert config["passwordless_email"] is True
    assert call("GET", "/browser/passwordless?" + urllib.parse.urlencode({"return_to": return_to}))[0] == 200
    no_pkce = f"/realms/{realm}/protocol/openid-connect/auth?client_id=pl-app&response_type=code&redirect_uri={CALLBACK}"
    assert start(Browser(), "alice@example.test", no_pkce)[0] == 404
    unknown_client = return_to.replace("client_id=pl-app", "client_id=nope")
    assert start(Browser(), "alice@example.test", unknown_client)[0] == 404
    assert Browser().req("POST", "/browser/passwordless", {"return_to": return_to, "email": "alice@example.test"},
                         origin=False)[0] == 403
    assert sink.messages == []
    print("PASS: passwordless is opt-in per realm, offered only for PKCE S256 authorization requests of an enabled client, and requires a same-origin POST")

    # ------------------------------------------------------------ uniform response
    shapes = []
    for address in ("alice@example.test", "nobody@example.test", "carol@example.test", "zed@example.test", "ALICE@Example.test "):
        browser = Browser()
        response = start(browser, address, return_to)
        shapes.append((response[0], response[2]["Location"], sorted(browser.jar)))
    assert len(set(map(str, shapes))) == 1 and shapes[0][:2] == (303, "/browser/passwordless/code"), shapes
    time.sleep(0.5)
    assert len(sink.to("alice@example.test")) == 2 and not sink.to("nobody@example.test")
    assert not sink.to("carol@example.test") and not sink.to("zed@example.test"), "unverified or other-tenant addresses get nothing"
    print("PASS: the response is identical for known, unknown, unverified and other-tenant addresses; only the verified account in this tenant is mailed")

    # ------------------------------------------------------------ code: success, amr, replay, binding
    reset_limits()
    browser = Browser()
    return_to, verifier = authorize()
    start(browser, "alice@example.test", return_to)
    code, link = sink.wait("alice@example.test", 3, "code mail")
    row = sql(f"SELECT client_id||'|'||code_challenge||'|'||(return_to='{return_to}')||'|'||(expires_at<=now()+interval '5 minutes') "
              f"FROM passwordless_logins WHERE tenant_id='{tenant}' AND user_id='{alice}' AND consumed_at IS NULL;")
    assert row.startswith("pl-app|") and row.endswith("|true|true"), row
    wrong = "000000" if code != "000000" else "111111"
    assert browser.req("POST", "/browser/passwordless/code", {"code": wrong})[0] == 400
    assert Browser().req("POST", "/browser/passwordless/code", {"code": code})[0] == 400, "another browser cannot use the code"
    response = browser.req("POST", "/browser/passwordless/code", {"code": code})
    assert response[0] == 303 and response[2]["Location"] == return_to, "continues exactly the bound authorization request"
    assert "identity_session" in browser.jar and "identity_passwordless" not in browser.jar
    claims = finish(browser, return_to, verifier)
    assert claims["amr"] == ["otp"] and claims["acr"] == "urn:identity:loa:1" and claims["sub"] == alice
    assert browser.req("POST", "/browser/passwordless/code", {"code": code})[0] == 400, "code replay"
    assert browser.req("POST", "/browser/passwordless/link", {"token": link})[0] == 400, "link is spent with the code"
    print("PASS: code sign-in is browser-bound, continues the stored PKCE authorization request, yields amr [otp] at loa1, and cannot be replayed")

    # ------------------------------------------------------------ link: scanner-safe GET, cross-session, success
    reset_limits()
    browser = Browser()
    return_to, verifier = authorize()
    start(browser, "alice@example.test", return_to)
    _, link = sink.wait("alice@example.test", 4, "link mail")
    page = expect(call("GET", f"/browser/passwordless/link?token={link}"), 200, "link page")[1]
    assert "method='post'" in page
    assert Browser().req("POST", "/browser/passwordless/link", {"token": link})[0] == 403, "other browser refused"
    assert Browser().req("POST", "/browser/passwordless/link", {"token": link}, origin=False)[0] == 403
    response = browser.req("POST", "/browser/passwordless/link", {"token": link})
    assert response[0] == 303 and response[2]["Location"] == return_to
    assert finish(browser, return_to, verifier)["amr"] == ["otp"]
    assert browser.req("POST", "/browser/passwordless/link", {"token": link})[0] == 400, "link replay"
    print("PASS: link GET only shows a confirmation; another browser cannot use or spend it; the owner's browser completes once")

    # ------------------------------------------------------------ expiry, lockout, superseding
    reset_limits()
    browser = Browser()
    start(browser, "alice@example.test", authorize()[0])
    code, _ = sink.wait("alice@example.test", 5, "expiry mail")
    sql(f"UPDATE passwordless_logins SET expires_at=now()-interval '1 second' WHERE user_id='{alice}' AND consumed_at IS NULL;")
    assert browser.req("POST", "/browser/passwordless/code", {"code": code})[0] == 400, "expired"
    browser = Browser()
    start(browser, "alice@example.test", authorize()[0])
    code, _ = sink.wait("alice@example.test", 6, "lockout mail")
    for _ in range(5):
        assert browser.req("POST", "/browser/passwordless/code", {"code": wrong if wrong != code else "222222"})[0] == 400
    assert browser.req("POST", "/browser/passwordless/code", {"code": code})[0] == 400, "locked after 5 wrong codes"
    reset_limits()
    first, second = Browser(), Browser()
    start(first, "alice@example.test", authorize()[0])
    first_code, _ = sink.wait("alice@example.test", 7, "first mail")
    assert start(second, "alice@example.test", authorize()[0])[0] == 303
    assert first.req("POST", "/browser/passwordless/code", {"code": first_code})[0] == 400, "superseded by a newer request"
    print("PASS: expired, locked (5 attempts) and superseded sign-ins cannot be redeemed")

    # ------------------------------------------------------------ rate limits
    reset_limits()
    browser = Browser(ip="203.0.113.9")
    statuses = [start(browser, "nobody@example.test", authorize()[0])[0] for _ in range(4)]
    assert statuses == [303, 303, 303, 429], statuses
    statuses = [start(Browser(ip="203.0.113.9"), "alice@example.test", authorize()[0])[0] for _ in range(4)]
    assert statuses == [303, 303, 303, 429], "known and unknown addresses are limited alike"
    reset_limits()
    statuses = [start(Browser(ip="203.0.113.10"), f"user{i}@example.test", authorize()[0])[0] for i in range(11)]
    assert statuses == [303] * 10 + [429], statuses
    assert start(Browser(ip="203.0.113.11"), "user0@example.test", authorize()[0])[0] == 303, "other IPs unaffected"
    assert sql("SELECT count(*) FROM passwordless_throttle WHERE position(convert_to('example.test','UTF8') in key_hash)>0;") == "0"
    print("PASS: sends are limited per email fingerprint (3/15 min) and per trusted client IP (10/15 min), identically for unknown addresses")

    # ------------------------------------------------------------ second factors
    reset_limits()
    browser = Browser()
    return_to, verifier = authorize()
    start(browser, "bob@example.test", return_to)
    code, _ = sink.wait("bob@example.test", 1, "bob mail")
    response = browser.req("POST", "/browser/passwordless/code", {"code": code})
    assert response[0] == 303 and response[2]["Location"] == "/browser/mfa" and "identity_session" not in browser.jar
    assert browser.req("POST", "/browser/mfa/email", {})[0] in (401, 404), "email code cannot be the second factor"
    response = browser.req("POST", "/browser/mfa", {"code": totp(seed)})
    assert response[0] == 303 and response[2]["Location"] == return_to
    claims = finish(browser, return_to, verifier)
    assert claims["amr"] == ["otp", "mfa"] and claims["acr"] == "urn:identity:loa:2"
    browser = Browser()
    start(browser, "dave@example.test", authorize()[0])
    code, _ = sink.wait("dave@example.test", 1, "dave mail")
    assert browser.req("POST", "/browser/passwordless/code", {"code": code})[0] == 403
    assert "identity_session" not in browser.jar
    print("PASS: accounts with an authenticator must pass it after the email factor (amr [otp, mfa], loa2); email-code-only MFA accounts are refused")

    # ------------------------------------------------------------ audit
    events = sql(f"SELECT action||'|'||details::text FROM audit_events WHERE tenant_id='{tenant}' "
                 f"AND action LIKE 'passwordless.%' ORDER BY recorded_at;").splitlines()
    assert any(e.startswith("passwordless.requested|") for e in events)
    assert {json.loads(e.split("|", 1)[1])["method"] for e in events if e.startswith("passwordless.verified|")} == {"code", "link"}
    stored = sql(f"SELECT string_agg(details::text, ' ') FROM audit_events WHERE tenant_id='{tenant}';")
    assert not re.search(r"\b\d{6}\b", stored.replace(tenant, "")) and not re.search(r"[0-9a-f]{64}", stored)
    assert sql("SELECT count(*) FROM passwordless_logins WHERE user_id IS NULL;") != "0", "unknown addresses still create inert rows"
    print("PASS: requests and verifications are audited without codes or link tokens")


if __name__ == "__main__":
    main()
