#!/usr/bin/env python3
"""GAP-BCL: OpenID Connect Back-Channel Logout 1.0 regression suite against a disposable
PostgreSQL cluster, the real `identity-api` binary, and a local HTTPS Relying Party receiver.

Verifies:
1. OIDC Discovery metadata (`backchannel_logout_supported`, `backchannel_logout_session_supported`).
2. Per-client URI registration (`/v1/clients`, `/realms/{realm_id}/buyer-api/applications`,
   `/realms/{realm_id}/buyer-api/application-metadata`) and SSRF/scheme/fragment/M2M rejections.
3. Signed `logout_token` structure and JWKS RS256 verification (`typ=logout+jwt`, `iss`, `sub`,
   `aud`, `iat`, `exp`, `jti`, `events`, `sid`, and absence of `nonce`).
4. All 5 initiators: `rp_logout`, `idp_logout`, `password_change`, `session_revoke`, `account_delete`.
5. Bounded retries on transient 5xx, non-retry on 400 Bad Request, and delivery-time SSRF guard.
"""
import base64
import hashlib
import html as html_lib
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
from uuid import UUID, uuid4
import hmac

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "http://localhost:3000"
BCL_EVENT = "http://schemas.openid.net/event/backchannel-logout"
SHA256_DIGESTINFO_PREFIX = bytes.fromhex("3031300d060960864801650304020105000420")


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def b64u(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def b64u_decode(text: str) -> bytes:
    pad = "=" * ((4 - len(text) % 4) % 4)
    return base64.urlsafe_b64decode(text + pad)


def jwk_to_public_key(jwk: dict):
    n = int.from_bytes(b64u_decode(jwk["n"]), "big")
    e = int.from_bytes(b64u_decode(jwk["e"]), "big")
    return (n, e)


def decode_and_verify_rs256(token: str, pubkey: tuple[int, int], audience: str, issuer: str) -> tuple[dict, dict]:
    parts = token.split(".")
    assert len(parts) == 3, f"malformed JWT: {token}"
    header_b64, payload_b64, sig_b64 = parts
    header = json.loads(b64u_decode(header_b64))
    claims = json.loads(b64u_decode(payload_b64))
    sig = b64u_decode(sig_b64)
    n, e = pubkey
    k = (n.bit_length() + 7) // 8
    assert len(sig) == k, f"unexpected RSA signature length {len(sig)} != {k}"
    s = int.from_bytes(sig, "big")
    assert 0 < s < n, "signature integer out of range"
    em = pow(s, e, n).to_bytes(k, "big")
    digest_info = SHA256_DIGESTINFO_PREFIX + hashlib.sha256(
        f"{header_b64}.{payload_b64}".encode("ascii")
    ).digest()
    ps_len = k - len(digest_info) - 3
    assert ps_len >= 8, "invalid RSA modulus size"
    expected_em = b"\x00\x01" + (b"\xff" * ps_len) + b"\x00" + digest_info
    assert hmac.compare_digest(em, expected_em), "RS256 signature verification failed"
    assert claims.get("iss") == issuer, f"issuer mismatch: {claims.get('iss')} != {issuer}"
    aud = claims.get("aud")
    if isinstance(aud, list):
        assert audience in aud, f"audience {audience} not in {aud}"
    else:
        assert aud == audience, f"audience mismatch: {aud} != {audience}"
    return header, claims


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_args, **_kwargs):
        return None


HTTP = urllib.request.build_opener(NoRedirect)


class RpLogoutReceiver:
    """Scriptable HTTPS Relying Party Back-Channel Logout endpoint."""

    def __init__(self, cert, key):
        self.lock = threading.Lock()
        self.modes = {}
        self.deliveries = []
        self.seen_jtis = set()
        receiver = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length)
                receiver.handle(self, raw)

            def log_message(self, *_args):
                pass

        self.port = free_port()
        self.server = ThreadingHTTPServer(("127.0.0.1", self.port), Handler)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(cert, key)
        self.server.socket = context.wrap_socket(self.server.socket, server_side=True)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def url(self, path: str) -> str:
        return f"https://localhost:{self.port}{path}"

    def handle(self, request, raw: bytes):
        path = request.path
        ctype = request.headers.get("Content-Type", "")
        cache_control = request.headers.get("Cache-Control", "")
        pragma = request.headers.get("Pragma", "")
        form = urllib.parse.parse_qs(raw.decode("utf-8", errors="replace"), keep_blank_values=True)
        token = form.get("logout_token", [None])[0]

        with self.lock:
            mode = self.modes.get(path, 200)
            if isinstance(mode, list):
                status = mode.pop(0) if len(mode) > 1 else mode[0]
            else:
                status = int(mode)
            self.deliveries.append(
                {
                    "path": path,
                    "content_type": ctype,
                    "cache_control": cache_control,
                    "pragma": pragma,
                    "logout_token": token,
                    "response_status": status,
                }
            )

        try:
            request.send_response(status)
            request.send_header("Cache-Control", "no-store")
            request.send_header("Content-Length", "0")
            request.end_headers()
        except OSError:
            pass

    def by_path(self, path: str):
        with self.lock:
            return [d for d in self.deliveries if d["path"] == path]

    def wait(self, path: str, count: int, label: str, seconds: int = 15):
        for _ in range(seconds * 20):
            items = self.by_path(path)
            if len(items) >= count:
                return items[-1]
            time.sleep(0.05)
        raise AssertionError(
            f"{label}: expected {count} deliveries to {path}, got {len(self.by_path(path))}"
        )


def main():
    pg_bin = Path(
        os.environ.get("PG_BIN", "/Applications/Postgres.app/Contents/Versions/latest/bin")
    )
    pg_port, api_port = free_port(), free_port()
    admin_token = secrets.token_hex(32)
    with tempfile.TemporaryDirectory(prefix="identity-bcl-") as tmp:
        tmp = Path(tmp)
        cert, key = tmp / "rp.crt", tmp / "rp.key"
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
        receiver = RpLogoutReceiver(cert, key)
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
            summary = exercise(tmp, pg_bin, pg_port, api_port, admin_token, receiver)
            out_dir = ROOT / "evidence" / "GAP-BCL"
            out_dir.mkdir(parents=True, exist_ok=True)
            (out_dir / "bcl.json").write_text(json.dumps(summary, indent=2) + "\n")
            print(json.dumps(summary, indent=2))
        finally:
            stop()
            receiver.server.shutdown()
            subprocess.run(
                pg_ctl + ["-m", "fast", "-w", "stop"], check=True, stdout=subprocess.DEVNULL
            )


def exercise(tmp: Path, pg_bin: Path, pg_port: int, api_port: int, admin_token: str, receiver: RpLogoutReceiver):
    base = f"http://127.0.0.1:{api_port}"
    admin = {"Authorization": f"Bearer {admin_token}"}
    issuer_base = "https://identity.example.test"

    def sql(statement: str) -> str:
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

    def call(method: str, path: str, data=None, headers=None, form=None):
        headers = dict(headers or {})
        body = None
        if data is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(data).encode()
        elif form is not None:
            headers["Content-Type"] = "application/x-www-form-urlencoded"
            body = urllib.parse.urlencode(form).encode()
        request = urllib.request.Request(base + path, data=body, headers=headers, method=method)
        try:
            response = HTTP.open(request, timeout=15)
        except urllib.error.HTTPError as error:
            response = error
        raw = response.read().decode("utf-8", errors="replace")
        try:
            parsed = json.loads(raw)
        except ValueError:
            parsed = raw
        return response.code, parsed, response.headers

    def expect(response, status: int, label: str):
        assert response[0] == status, (
            f"{label}: expected {status}, got {response[0]} {str(response[1])[:300]}"
        )
        return response[1]

    def wait_for(predicate, label: str, seconds: int = 15):
        for _ in range(seconds * 20):
            value = predicate()
            if value:
                return value
            time.sleep(0.05)
        raise AssertionError(label)

    # ------------------------------------------------------------ 1. Tenant, Realm & Discovery
    tenant = expect(
        call("POST", "/v1/tenants", {"slug": "bcl-" + uuid4().hex[:8]}, admin), 201, "create tenant"
    )["id"]
    realm = expect(
        call("POST", "/v1/realms", {"tenant_id": tenant, "name": "dev"}, admin), 201, "create realm"
    )["id"]
    issuer = f"{issuer_base}/realms/{realm}"

    disco = expect(
        call("GET", f"/realms/{realm}/.well-known/openid-configuration"), 200, "oidc discovery"
    )
    assert disco.get("backchannel_logout_supported") is True, disco
    assert disco.get("backchannel_logout_session_supported") is True, disco

    jwks_doc = expect(
        call("GET", f"/realms/{realm}/protocol/openid-connect/certs"), 200, "realm jwks"
    )
    jwks_by_kid = {
        k["kid"]: jwk_to_public_key(k) for k in jwks_doc["keys"] if k.get("alg") == "RS256"
    }
    assert jwks_by_kid, "expected active RS256 key in realm JWKS"

    # Setup workspace owner session for buyer-api and admin-api calls
    owner_id, org_id, role_id = str(uuid4()), str(uuid4()), str(uuid4())
    owner_session = secrets.token_hex(48)
    owner_hash = hashlib.sha256(owner_session.encode()).hexdigest()
    sql(
        f"""
        INSERT INTO users(id,tenant_id,realm_id,username,enabled) VALUES
          ('{owner_id}','{tenant}','{realm}','workspace-owner',true);
        INSERT INTO organizations(id,tenant_id,realm_id,name) VALUES
          ('{org_id}','{tenant}','{realm}','Root Org');
        INSERT INTO memberships(tenant_id,user_id,organization_id) VALUES
          ('{tenant}','{owner_id}','{org_id}');
        INSERT INTO roles(id,tenant_id,realm_id,name,workspace_operator) VALUES
          ('{role_id}','{tenant}','{realm}','Workspace Operator',true);
        INSERT INTO role_permissions(tenant_id,role_id,permission) VALUES
          ('{tenant}','{role_id}','admin:applications:manage'),
          ('{tenant}','{role_id}','admin:users:manage'),
          ('{tenant}','{role_id}','admin:sessions:manage'),
          ('{tenant}','{role_id}','admin:subscription:read');
        INSERT INTO role_assignments(tenant_id,role_id,user_id,organization_id,scope) VALUES
          ('{tenant}','{role_id}','{owner_id}','{org_id}','subtree');
        INSERT INTO user_sessions(tenant_id,realm_id,user_id,token_hash,expires_at) VALUES
          ('{tenant}','{realm}','{owner_id}',decode('{owner_hash}','hex'),now()+interval '2 hours');
        """
    )
    owner_headers = {"Cookie": f"identity_session={owner_session}", "Origin": ORIGIN}

    # ------------------------------------------------------------ 2. Client Registration & Negative URI Checks
    for bad_uri in [
        "http://localhost/bcl",
        "https://localhost/bcl#frag",
        "https://user:pass@localhost/bcl",
        "https://*.example.com/bcl",
        "https://127.0.0.1/bcl",
        "https://10.0.0.1/bcl",
        "https://169.254.169.254/latest/meta-data",
    ]:
        code, _, _ = call(
            "POST",
            "/v1/clients",
            {
                "realm_id": realm,
                "client_id": "bad-" + uuid4().hex[:6],
                "redirect_uris": ["https://rp.example.test/cb"],
                "backchannel_logout_uri": bad_uri,
            },
            admin,
        )
        assert code == 400, f"expected 400 for bad backchannel_logout_uri {bad_uri}, got {code}"

    # Machine-to-machine applications must reject backchannel_logout_uri
    m2m_code, _, _ = call(
        "POST",
        f"/realms/{realm}/buyer-api/applications",
        {
            "name": "M2M Invalid BCL",
            "application_type": "machine_to_machine",
            "backchannel_logout_uri": receiver.url("/bcl/m2m"),
        },
        owner_headers,
    )
    assert m2m_code == 400, f"expected M2M with backchannel_logout_uri to fail with 400, got {m2m_code}"

    # Register RP Alpha via operator /v1/clients
    rp_alpha_redirect = "https://alpha.rp.example.test/callback"
    rp_alpha_post_logout = "https://alpha.rp.example.test/logged-out"
    rp_alpha = expect(
        call(
            "POST",
            "/v1/clients",
            {
                "realm_id": realm,
                "client_id": "rp-alpha",
                "redirect_uris": [rp_alpha_redirect],
                "post_logout_redirect_uris": [rp_alpha_post_logout],
                "backchannel_logout_uri": receiver.url("/bcl/alpha"),
                "backchannel_logout_session_required": True,
                "confidential": False,
            },
            admin,
        ),
        201,
        "register rp-alpha",
    )
    assert rp_alpha["backchannel_logout_uri"] == receiver.url("/bcl/alpha")
    assert rp_alpha["backchannel_logout_session_required"] is True

    # Register RP Beta via buyer-api applications and update via PATCH
    rp_beta_redirect = "https://beta.rp.example.test/callback"
    rp_beta = expect(
        call(
            "POST",
            f"/realms/{realm}/buyer-api/applications",
            {
                "name": "RP Beta Web",
                "application_type": "spa",
                "redirect_uris": [rp_beta_redirect],
            },
            owner_headers,
        ),
        201,
        "create rp-beta",
    )
    expect(
        call(
            "PATCH",
            f"/realms/{realm}/buyer-api/applications/{rp_beta['id']}",
            {
                "expected_revision": rp_beta["revision"],
                "redirect_uris": [rp_beta_redirect],
                "post_logout_redirect_uris": ["https://beta.rp.example.test/signed-out"],
                "backchannel_logout_uri": receiver.url("/bcl/beta"),
            },
            owner_headers,
        ),
        204,
        "patch rp-beta backchannel_logout_uri",
    )
    apps_list = expect(
        call("GET", f"/realms/{realm}/buyer-api/applications", headers=owner_headers),
        200,
        "list buyer applications",
    )
    beta_stored = next(a for a in apps_list if a["id"] == rp_beta["id"])
    assert beta_stored["backchannel_logout_uri"] == receiver.url("/bcl/beta")
    assert beta_stored["backchannel_logout_session_required"] is True

    # Register RP Uninvolved (has a BCL URI, but never receives a grant for our user sessions)
    expect(
        call(
            "POST",
            "/v1/clients",
            {
                "realm_id": realm,
                "client_id": "rp-uninvolved",
                "redirect_uris": ["https://uninvolved.rp.example.test/callback"],
                "backchannel_logout_uri": receiver.url("/bcl/uninvolved"),
            },
            admin,
        ),
        201,
        "register rp-uninvolved",
    )

    # ------------------------------------------------------------ Helper: Verify logout_token & OIDC login
    def verify_logout_delivery(delivery: dict, expected_client_id: str, expected_user_id: str, expected_sid: str):
        assert delivery["content_type"].startswith("application/x-www-form-urlencoded"), delivery
        assert "no-store" in delivery["cache_control"].lower(), delivery
        token = delivery["logout_token"]
        assert token, "missing logout_token in form body"
        raw_header = json.loads(b64u_decode(token.split(".")[0]))
        kid = raw_header.get("kid")
        assert kid in jwks_by_kid, f"unknown kid {kid}"
        header, claims = decode_and_verify_rs256(
            token,
            jwks_by_kid[kid],
            audience=expected_client_id,
            issuer=issuer,
        )
        assert header.get("alg") == "RS256", header
        assert header.get("typ") == "logout+jwt", header
        assert claims.get("sub") == expected_user_id, claims
        assert claims.get("sid") == expected_sid, claims
        assert claims.get("events") == {BCL_EVENT: {}}, claims
        assert "nonce" not in claims, f"nonce MUST NOT be present in logout_token: {claims}"
        assert claims["exp"] - claims["iat"] == 120, claims
        jti = str(UUID(claims["jti"]))
        assert jti not in receiver.seen_jtis, f"duplicate jti {jti}"
        receiver.seen_jtis.add(jti)
        return claims

    def authorize_and_exchange(session_cookie: str, client_id: str, redirect_uri: str):
        verifier = secrets.token_urlsafe(48)
        challenge = b64u(hashlib.sha256(verifier.encode()).digest())
        nonce = secrets.token_urlsafe(16)
        state = secrets.token_urlsafe(16)
        query = urllib.parse.urlencode(
            {
                "response_type": "code",
                "client_id": client_id,
                "redirect_uri": redirect_uri,
                "scope": "openid",
                "state": state,
                "nonce": nonce,
                "code_challenge": challenge,
                "code_challenge_method": "S256",
            }
        )
        code_status, _, headers = call(
            "GET",
            f"/realms/{realm}/protocol/openid-connect/auth?{query}",
            headers={"Cookie": f"identity_session={session_cookie}"},
        )
        assert code_status == 303, f"expected 303 from /auth, got {code_status}"
        loc = headers.get("Location", "")
        if loc.startswith("/browser/consent?"):
            consent_html = expect(
                call(
                    "GET",
                    loc,
                    headers={
                        "Cookie": f"identity_session={session_cookie}",
                        "Accept": "text/html",
                    },
                ),
                200,
                "consent page",
            )
            csrf_match = re.search(
                r'name=["\']csrf["\']\s+value=["\']([^"\']+)["\']',
                html_lib.unescape(str(consent_html)),
            )
            assert csrf_match, f"missing csrf in consent page: {consent_html}"
            approve_code, _, approve_headers = call(
                "POST",
                "/browser/consent",
                form={"csrf": csrf_match.group(1), "decision": "approve"},
                headers={
                    "Cookie": f"identity_session={session_cookie}",
                    "Origin": ORIGIN,
                },
            )
            assert approve_code == 303, f"expected 303 from /browser/consent, got {approve_code}"
            next_loc = approve_headers.get("Location", "")
            code_status, _, headers = call(
                "GET",
                next_loc,
                headers={"Cookie": f"identity_session={session_cookie}"},
            )
            assert code_status == 303, f"expected 303 from post-consent /auth, got {code_status}"
            loc = headers.get("Location", "")
        params = urllib.parse.parse_qs(urllib.parse.urlsplit(loc).query)
        auth_code = params["code"][0]
        token_res = expect(
            call(
                "POST",
                f"/realms/{realm}/protocol/openid-connect/token",
                form={
                    "grant_type": "authorization_code",
                    "client_id": client_id,
                    "redirect_uri": redirect_uri,
                    "code": auth_code,
                    "code_verifier": verifier,
                },
            ),
            200,
            f"exchange code for {client_id}",
        )
        id_token = token_res["id_token"]
        raw_header = json.loads(b64u_decode(id_token.split(".")[0]))
        _, id_claims = decode_and_verify_rs256(
            id_token,
            jwks_by_kid[raw_header["kid"]],
            audience=client_id,
            issuer=issuer,
        )
        return id_token, id_claims["sid"], token_res["access_token"]

    def login_and_bind_rps(user_id: str, username: str, password: str):
        res = expect(
            call(
                "POST",
                "/v1/login",
                {"tenant_id": tenant, "realm_id": realm, "username": username, "password": password},
            ),
            200,
            "session login",
        )
        session_token = res["access_token"]
        id_tok_a, sid_a, _ = authorize_and_exchange(session_token, "rp-alpha", rp_alpha_redirect)
        id_tok_b, sid_b, _ = authorize_and_exchange(
            session_token, rp_beta["client_id"], rp_beta_redirect
        )
        assert sid_a == sid_b, "both RPs on the same browser session must share sid"
        return session_token, sid_a, id_tok_a, id_tok_b

    def provision_user(username: str, password: str) -> str:
        uid = expect(
            call(
                "POST",
                "/v1/users",
                {"tenant_id": tenant, "realm_id": realm, "username": username},
                admin,
            ),
            201,
            f"create {username}",
        )["id"]
        sql(
            f"""
            INSERT INTO memberships(tenant_id,user_id,organization_id) VALUES ('{tenant}','{uid}','{org_id}');
            UPDATE users SET email='{username}@example.test', first_name='Test', last_name='User', email_verified=true
            WHERE tenant_id='{tenant}' AND id='{uid}';
            """
        )
        expect(
            call(
                "POST",
                "/v1/credentials/password",
                {"tenant_id": tenant, "user_id": uid, "password": password},
                admin,
            ),
            204,
            f"set {username} password",
        )
        return uid

    # Create test user
    alice_pwd = "CorrectHorseBatteryStaple!23"
    alice = provision_user("alice-bcl", alice_pwd)

    # ------------------------------------------------------------ 3. Initiator 1: rp_logout
    session_1, sid_1, id_token_1, _ = login_and_bind_rps(alice, "alice-bcl", alice_pwd)
    alpha_before = len(receiver.by_path("/bcl/alpha"))
    beta_before = len(receiver.by_path("/bcl/beta"))

    logout_page_code, logout_html, _ = call(
        "GET",
        f"/realms/{realm}/protocol/openid-connect/logout?"
        + urllib.parse.urlencode(
            {
                "client_id": "rp-alpha",
                "id_token_hint": id_token_1,
                "post_logout_redirect_uri": rp_alpha_post_logout,
                "state": "xyz-state-1",
            }
        ),
        headers={"Cookie": f"identity_session={session_1}", "Accept": "text/html"},
    )
    assert logout_page_code == 200, f"expected 200 logout confirmation page, got {logout_page_code}"
    csrf_match = re.search(
        r'name=["\']csrf["\']\s+value=["\']([^"\']+)["\']',
        html_lib.unescape(str(logout_html)),
    )
    assert csrf_match, f"missing csrf token in RP logout form: {logout_html}"
    dec_code, _, dec_headers = call(
        "POST",
        f"/realms/{realm}/protocol/openid-connect/logout",
        form={"csrf": csrf_match.group(1), "decision": "approve"},
        headers={"Cookie": f"identity_session={session_1}", "Origin": ORIGIN},
    )
    assert dec_code == 303, f"expected 303 from RP logout decision, got {dec_code}"
    assert dec_headers.get("Location") == f"{rp_alpha_post_logout}?state=xyz-state-1"

    d_alpha_1 = receiver.wait("/bcl/alpha", alpha_before + 1, "rp_logout alpha")
    d_beta_1 = receiver.wait("/bcl/beta", beta_before + 1, "rp_logout beta")
    verify_logout_delivery(d_alpha_1, "rp-alpha", alice, sid_1)
    verify_logout_delivery(d_beta_1, rp_beta["client_id"], alice, sid_1)
    assert len(receiver.by_path("/bcl/uninvolved")) == 0
    assert (
        sql(
            f"SELECT DISTINCT initiator FROM backchannel_logout_deliveries WHERE sid='{sid_1}' AND status='delivered'"
        )
        == "rp_logout"
    )

    # ------------------------------------------------------------ 4. Initiator 2: idp_logout
    # 4a. Browser logout (POST /browser/logout)
    session_2, sid_2, _, _ = login_and_bind_rps(alice, "alice-bcl", alice_pwd)
    alpha_before = len(receiver.by_path("/bcl/alpha"))
    beta_before = len(receiver.by_path("/bcl/beta"))
    b_logout_code, _, _ = call(
        "POST",
        "/browser/logout",
        headers={"Cookie": f"identity_session={session_2}", "Origin": ORIGIN},
    )
    assert b_logout_code == 303, f"expected 303 from /browser/logout, got {b_logout_code}"
    d_alpha_2 = receiver.wait("/bcl/alpha", alpha_before + 1, "idp_logout browser alpha")
    d_beta_2 = receiver.wait("/bcl/beta", beta_before + 1, "idp_logout browser beta")
    verify_logout_delivery(d_alpha_2, "rp-alpha", alice, sid_2)
    verify_logout_delivery(d_beta_2, rp_beta["client_id"], alice, sid_2)
    assert (
        sql(
            f"SELECT DISTINCT initiator FROM backchannel_logout_deliveries WHERE sid='{sid_2}' AND status='delivered'"
        )
        == "idp_logout"
    )

    # 4b. API session logout (POST /v1/logout)
    session_2b, sid_2b, _, _ = login_and_bind_rps(alice, "alice-bcl", alice_pwd)
    alpha_before = len(receiver.by_path("/bcl/alpha"))
    expect(
        call("POST", "/v1/logout", headers={"Authorization": f"Bearer {session_2b}"}),
        204,
        "v1/logout",
    )
    d_alpha_2b = receiver.wait("/bcl/alpha", alpha_before + 1, "idp_logout api alpha")
    verify_logout_delivery(d_alpha_2b, "rp-alpha", alice, sid_2b)
    assert (
        sql(
            f"SELECT DISTINCT initiator FROM backchannel_logout_deliveries WHERE sid='{sid_2b}' AND status='delivered'"
        )
        == "idp_logout"
    )

    # ------------------------------------------------------------ 5. Initiator 3: password_change
    # 5a. Self-service account password change (POST /realms/{realm_id}/account-api/password)
    session_3, sid_3, _, _ = login_and_bind_rps(alice, "alice-bcl", alice_pwd)
    alpha_before = len(receiver.by_path("/bcl/alpha"))
    beta_before = len(receiver.by_path("/bcl/beta"))
    alice_pwd_2 = "UpdatedHorseBatteryStaple!45"
    expect(
        call(
            "POST",
            f"/realms/{realm}/account-api/password",
            {"current_password": alice_pwd, "new_password": alice_pwd_2},
            headers={"Cookie": f"identity_session={session_3}", "Origin": ORIGIN},
        ),
        204,
        "account-api change password",
    )
    d_alpha_3 = receiver.wait("/bcl/alpha", alpha_before + 1, "password_change account alpha")
    d_beta_3 = receiver.wait("/bcl/beta", beta_before + 1, "password_change account beta")
    verify_logout_delivery(d_alpha_3, "rp-alpha", alice, sid_3)
    verify_logout_delivery(d_beta_3, rp_beta["client_id"], alice, sid_3)
    assert (
        sql(
            f"SELECT DISTINCT initiator FROM backchannel_logout_deliveries WHERE sid='{sid_3}' AND status='delivered'"
        )
        == "password_change"
    )

    # 5b. Operator password reset (POST /v1/credentials/password)
    session_3b, sid_3b, _, _ = login_and_bind_rps(alice, "alice-bcl", alice_pwd_2)
    alpha_before = len(receiver.by_path("/bcl/alpha"))
    alice_pwd_3 = "OperatorResetBatteryStaple!67"
    expect(
        call(
            "POST",
            "/v1/credentials/password",
            {"tenant_id": tenant, "user_id": alice, "password": alice_pwd_3},
            admin,
        ),
        204,
        "operator set_password",
    )
    d_alpha_3b = receiver.wait("/bcl/alpha", alpha_before + 1, "password_change operator alpha")
    verify_logout_delivery(d_alpha_3b, "rp-alpha", alice, sid_3b)
    assert (
        sql(
            f"SELECT DISTINCT initiator FROM backchannel_logout_deliveries WHERE sid='{sid_3b}' AND status='delivered'"
        )
        == "password_change"
    )

    # ------------------------------------------------------------ 6. Initiator 4: session_revoke
    # 6a. Single session revoke (DELETE /v1/sessions/{id})
    session_4, sid_4, _, _ = login_and_bind_rps(alice, "alice-bcl", alice_pwd_3)
    sessions_list = expect(
        call("GET", "/v1/sessions", headers={"Authorization": f"Bearer {session_4}"}),
        200,
        "list sessions",
    )
    current_session_id = next(s["id"] for s in sessions_list if s["current"])
    alpha_before = len(receiver.by_path("/bcl/alpha"))
    beta_before = len(receiver.by_path("/bcl/beta"))
    expect(
        call(
            "DELETE",
            f"/v1/sessions/{current_session_id}",
            headers={"Authorization": f"Bearer {session_4}"},
        ),
        204,
        "revoke single session",
    )
    d_alpha_4 = receiver.wait("/bcl/alpha", alpha_before + 1, "session_revoke single alpha")
    d_beta_4 = receiver.wait("/bcl/beta", beta_before + 1, "session_revoke single beta")
    verify_logout_delivery(d_alpha_4, "rp-alpha", alice, sid_4)
    verify_logout_delivery(d_beta_4, rp_beta["client_id"], alice, sid_4)
    assert (
        sql(
            f"SELECT DISTINCT initiator FROM backchannel_logout_deliveries WHERE sid='{sid_4}' AND status='delivered'"
        )
        == "session_revoke"
    )

    # 6b. Admin end-sessions (DELETE /realms/{realm_id}/admin-api/orgs/{org_id}/users/{id}/sessions)
    _, sid_4b, _, _ = login_and_bind_rps(alice, "alice-bcl", alice_pwd_3)
    alpha_before = len(receiver.by_path("/bcl/alpha"))
    expect(
        call(
            "DELETE",
            f"/realms/{realm}/admin-api/orgs/{org_id}/users/{alice}/sessions",
            headers=owner_headers,
        ),
        204,
        "admin end-sessions",
    )
    d_alpha_4b = receiver.wait("/bcl/alpha", alpha_before + 1, "session_revoke admin alpha")
    verify_logout_delivery(d_alpha_4b, "rp-alpha", alice, sid_4b)
    assert (
        sql(
            f"SELECT DISTINCT initiator FROM backchannel_logout_deliveries WHERE sid='{sid_4b}' AND status='delivered'"
        )
        == "session_revoke"
    )

    # ------------------------------------------------------------ 7. Initiator 5: account_delete
    # 7a. Admin account disable (PUT /realms/{realm_id}/admin-api/orgs/{org_id}/users/{id}/enabled)
    _, sid_5a, _, _ = login_and_bind_rps(alice, "alice-bcl", alice_pwd_3)
    alpha_before = len(receiver.by_path("/bcl/alpha"))
    beta_before = len(receiver.by_path("/bcl/beta"))
    expect(
        call(
            "PUT",
            f"/realms/{realm}/admin-api/orgs/{org_id}/users/{alice}/enabled",
            {"enabled": False},
            headers=owner_headers,
        ),
        204,
        "admin disable user",
    )
    d_alpha_5a = receiver.wait("/bcl/alpha", alpha_before + 1, "account_delete disable alpha")
    d_beta_5a = receiver.wait("/bcl/beta", beta_before + 1, "account_delete disable beta")
    verify_logout_delivery(d_alpha_5a, "rp-alpha", alice, sid_5a)
    verify_logout_delivery(d_beta_5a, rp_beta["client_id"], alice, sid_5a)
    assert (
        sql(
            f"SELECT DISTINCT initiator FROM backchannel_logout_deliveries WHERE sid='{sid_5a}' AND status='delivered'"
        )
        == "account_delete"
    )

    # Re-enable Alice and test 7b: SCIM DELETE /realms/{realm_id}/scim/v2/Users/{id}
    expect(
        call(
            "PUT",
            f"/realms/{realm}/admin-api/orgs/{org_id}/users/{alice}/enabled",
            {"enabled": True},
            headers=owner_headers,
        ),
        204,
        "admin re-enable user",
    )
    _, sid_5b, _, _ = login_and_bind_rps(alice, "alice-bcl", alice_pwd_3)
    alpha_before = len(receiver.by_path("/bcl/alpha"))
    expect(
        call("DELETE", f"/realms/{realm}/scim/v2/Users/{alice}", headers=admin),
        204,
        "SCIM delete user",
    )
    d_alpha_5b = receiver.wait("/bcl/alpha", alpha_before + 1, "account_delete scim alpha")
    verify_logout_delivery(d_alpha_5b, "rp-alpha", alice, sid_5b)
    assert (
        sql(
            f"SELECT DISTINCT initiator FROM backchannel_logout_deliveries WHERE sid='{sid_5b}' AND status='delivered'"
        )
        == "account_delete"
    )

    # 7c. Hard DELETE FROM users (delivery survives user row deletion)
    bob_pwd = "BobHardDeletePassword!99"
    bob = provision_user("bob-bcl", bob_pwd)
    _, sid_5c, _, _ = login_and_bind_rps(bob, "bob-bcl", bob_pwd)
    alpha_before = len(receiver.by_path("/bcl/alpha"))
    sql(
        f"""
        DELETE FROM memberships WHERE tenant_id='{tenant}' AND user_id='{bob}';
        DELETE FROM users WHERE tenant_id='{tenant}' AND id='{bob}';
        """
    )
    d_alpha_5c = receiver.wait("/bcl/alpha", alpha_before + 1, "account_delete hard delete alpha")
    verify_logout_delivery(d_alpha_5c, "rp-alpha", bob, sid_5c)
    assert (
        sql(
            f"SELECT DISTINCT initiator FROM backchannel_logout_deliveries WHERE sid='{sid_5c}' AND status='delivered'"
        )
        == "account_delete"
    )

    # ------------------------------------------------------------ 8. Bounded Retries, 400 Non-Retry & SSRF Guard
    carol_pwd = "CarolRetryTestPassword!88"
    carol = provision_user("carol-bcl", carol_pwd)

    # 8a. Flaky RP returns 500 on first attempt, 204 on second attempt -> succeeds on retry
    receiver.modes["/bcl/flaky"] = [500, 204]
    flaky_client = expect(
        call(
            "POST",
            "/v1/clients",
            {
                "realm_id": realm,
                "client_id": "rp-flaky",
                "redirect_uris": ["https://flaky.rp.example.test/callback"],
                "backchannel_logout_uri": receiver.url("/bcl/flaky"),
            },
            admin,
        ),
        201,
        "register rp-flaky",
    )
    # 8b. Bad-request RP returns 400 -> must NOT be retried per OIDC BCL §2.8
    receiver.modes["/bcl/bad-request"] = 400
    bad_req_client = expect(
        call(
            "POST",
            "/v1/clients",
            {
                "realm_id": realm,
                "client_id": "rp-bad-request",
                "redirect_uris": ["https://badreq.rp.example.test/callback"],
                "backchannel_logout_uri": receiver.url("/bcl/bad-request"),
            },
            admin,
        ),
        201,
        "register rp-bad-request",
    )
    # 8c. SSRF tampered RP (DB row altered to loopback IP literal 127.0.0.1) -> refused before network
    ssrf_client = expect(
        call(
            "POST",
            "/v1/clients",
            {
                "realm_id": realm,
                "client_id": "rp-ssrf-tampered",
                "redirect_uris": ["https://ssrf.rp.example.test/callback"],
                "backchannel_logout_uri": receiver.url("/bcl/ssrf"),
            },
            admin,
        ),
        201,
        "register rp-ssrf-tampered",
    )
    sql(
        f"UPDATE oauth_clients SET backchannel_logout_uri='https://127.0.0.1:{receiver.port}/bcl/ssrf' WHERE id='{ssrf_client['id']}';"
    )

    carol_login = expect(
        call(
            "POST",
            "/v1/login",
            {"tenant_id": tenant, "realm_id": realm, "username": "carol-bcl", "password": carol_pwd},
        ),
        200,
        "carol login",
    )["access_token"]
    _, sid_carol, _ = authorize_and_exchange(
        carol_login, "rp-flaky", "https://flaky.rp.example.test/callback"
    )
    authorize_and_exchange(
        carol_login, "rp-bad-request", "https://badreq.rp.example.test/callback"
    )
    authorize_and_exchange(
        carol_login, "rp-ssrf-tampered", "https://ssrf.rp.example.test/callback"
    )

    expect(
        call("POST", "/v1/logout", headers={"Authorization": f"Bearer {carol_login}"}),
        204,
        "carol logout",
    )

    # Flaky RP receives 2 attempts (500 then 204) and settles as delivered
    flaky_hit = receiver.wait("/bcl/flaky", 2, "flaky RP second attempt")
    verify_logout_delivery(flaky_hit, "rp-flaky", carol, sid_carol)
    wait_for(
        lambda: sql(
            f"SELECT status || ':' || attempt_count FROM backchannel_logout_deliveries WHERE client_pk='{flaky_client['id']}' AND sid='{sid_carol}'"
        )
        == "delivered:2",
        "flaky delivery settled at delivered:2",
    )

    # Bad-request RP receives 1 attempt (400) and settles immediately as failed:1:http_400
    wait_for(
        lambda: sql(
            f"SELECT status || ':' || attempt_count || ':' || COALESCE(last_error,'') FROM backchannel_logout_deliveries WHERE client_pk='{bad_req_client['id']}' AND sid='{sid_carol}'"
        )
        == "failed:1:http_400",
        "400 Bad Request delivery settled without retry",
    )
    assert len(receiver.by_path("/bcl/bad-request")) == 1

    # SSRF-tampered RP is blocked before network send and settles as failed:1:insecure_url
    wait_for(
        lambda: sql(
            f"SELECT status || ':' || attempt_count || ':' || COALESCE(last_error,'') FROM backchannel_logout_deliveries WHERE client_pk='{ssrf_client['id']}' AND sid='{sid_carol}'"
        )
        == "failed:1:insecure_url",
        "SSRF tampered URI blocked before network send",
    )
    assert len(receiver.by_path("/bcl/ssrf")) == 0
    assert len(receiver.by_path("/bcl/uninvolved")) == 0

    audit_count = int(
        sql(
            f"SELECT count(*) FROM audit_events WHERE tenant_id='{tenant}' AND action='backchannel_logout.delivered'"
        )
    )
    assert audit_count >= 16, f"expected >= 16 backchannel_logout.delivered audit events, got {audit_count}"

    return {
        "task": "GAP-BCL",
        "status": "pass",
        "discovery": {
            "backchannel_logout_supported": disco["backchannel_logout_supported"],
            "backchannel_logout_session_supported": disco["backchannel_logout_session_supported"],
        },
        "initiators_verified": [
            "rp_logout",
            "idp_logout",
            "password_change",
            "session_revoke",
            "account_delete",
        ],
        "verified_unique_jtis": len(receiver.seen_jtis),
        "audit_events_recorded": audit_count,
        "negatives_verified": [
            "http_scheme_rejected",
            "fragment_rejected",
            "userinfo_rejected",
            "wildcard_rejected",
            "ssrf_private_and_loopback_ips_rejected",
            "m2m_backchannel_logout_uri_rejected",
            "uninvolved_rp_receives_no_logout_token",
            "nonce_claim_absent_in_all_logout_tokens",
            "http_400_not_retried",
            "http_500_retried_and_recovered",
            "db_tampered_loopback_ip_blocked_at_delivery",
        ],
    }


if __name__ == "__main__":
    main()
