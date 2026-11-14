#!/usr/bin/env python3
"""KC-LOG-MDC: Mapped Diagnostic Context in request logs, against a disposable PostgreSQL cluster
and the real API binary.

Checks, from the API's own structured log lines:
  * MDC off (default): request lines carry no `mdc` object.
  * MDC on: a browser-session console request carries realmId, tenantId, userId and sessionId
    (the user_sessions row id); a client_credentials token request carries realmId and clientId;
    a bearer-session request carries userId and sessionId.
  * LOG_MDC_KEYS limits the keys written.
  * No log line contains the session cookie, its SHA-256 hash, the client secret, the issued access
    token or the user's email address.
  * An unknown key in LOG_MDC_KEYS, or a bad LOG_MDC_ENABLED value, stops the server at startup.

Requires PG_BIN. Never prints sessions, secrets or tokens.
"""
import hashlib
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from uuid import uuid4

sys.path.insert(0, os.path.dirname(__file__))
from passwordless_regression import HTTP, free_port  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
BINARY = ROOT / "backend/target/debug/identity-api"


def main():
    pg_bin = Path(os.environ["PG_BIN"])
    pg_port, api_port = free_port(), free_port()
    admin_token = secrets.token_hex(32)
    origin = "http://localhost:3000"
    with tempfile.TemporaryDirectory(prefix="identity-log-mdc-") as tmp:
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
            "BROWSER_ORIGIN": origin,
            "ALLOW_INSECURE_BROWSER_COOKIES": "true",
            "OIDC_KEY_ENCRYPTION_KEY_HEX": secrets.token_hex(32),
            "MFA_ENCRYPTION_KEY_HEX": secrets.token_hex(32),
        }
        state = {"process": None, "log": None}

        def start(extra=None, expect_exit=False):
            state["log"] = tmp / f"api-{uuid4().hex[:6]}.log"
            out = state["log"].open("w")
            process = subprocess.Popen([BINARY], cwd=tmp, stdout=out, stderr=subprocess.STDOUT,
                                       env={**env, **(extra or {})})
            state["process"] = process
            if expect_exit:
                code = process.wait(timeout=30)
                state["process"] = None
                return code, state["log"].read_text(errors="replace")
            for _ in range(150):
                if process.poll() is not None:
                    raise RuntimeError("API exited:\n" + state["log"].read_text(errors="replace")[-3000:])
                try:
                    with urllib.request.urlopen(f"http://127.0.0.1:{api_port}/health", timeout=1):
                        return None
                except OSError:
                    time.sleep(0.2)
            raise RuntimeError("API health timed out")

        def stop():
            if state["process"] is not None:
                state["process"].terminate()
                state["process"].wait(timeout=10)
                state["process"] = None

        try:
            exercise(tmp, pg_bin, pg_port, f"http://127.0.0.1:{api_port}", admin_token, origin, start, stop, state)
        finally:
            stop()
            subprocess.run(pg_ctl + ["-m", "fast", "-w", "stop"], check=True, stdout=subprocess.DEVNULL)


def exercise(tmp, pg_bin, pg_port, base, admin_token, origin, start, stop, state):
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
            return response.code, json.loads(raw)
        except ValueError:
            return response.code, raw

    def request_lines():
        lines = []
        for raw in state["log"].read_text(errors="replace").splitlines():
            try:
                entry = json.loads(raw)
            except ValueError:
                continue
            if isinstance(entry, dict) and entry.get("event") == "http.request":
                lines.append(entry)
        return lines

    def line_for(route, method="GET"):
        # The log line is written after the response is sent; give it a moment to land.
        for _ in range(50):
            found = [e for e in request_lines() if e["route"] == route and e["method"] == method]
            if found:
                return found[-1]
            time.sleep(0.1)
        raise AssertionError(f"no log line for {method} {route}")

    # ------------------------------------------------------------ fixture (MDC off)
    start()
    tenant = call("POST", "/v1/tenants", {"slug": "mdc-" + uuid4().hex[:8]}, admin)[1]["id"]
    realm = call("POST", "/v1/realms", {"tenant_id": tenant, "name": "mdc"}, admin)[1]["id"]
    user, org = str(uuid4()), str(uuid4())
    email = f"mdc.{uuid4().hex[:8]}@example.test"
    session = secrets.token_hex(48)
    digest = hashlib.sha256(session.encode()).hexdigest()
    sql(f"""
        INSERT INTO organizations(id,tenant_id,name) VALUES ('{org}','{tenant}','Acme');
        INSERT INTO users(id,tenant_id,realm_id,username,email,email_verified)
          VALUES ('{user}','{tenant}','{realm}','mdc-user','{email}',true);
        INSERT INTO memberships(tenant_id,user_id,organization_id) VALUES ('{tenant}','{user}','{org}');
        INSERT INTO user_sessions(tenant_id,user_id,realm_id,token_hash,expires_at)
          VALUES ('{tenant}','{user}','{realm}',decode('{digest}','hex'),now()+interval '1 hour');
    """)
    session_id = sql(f"SELECT id FROM user_sessions WHERE token_hash=decode('{digest}','hex');")
    status, client = call("POST", "/v1/clients", {
        "realm_id": realm, "client_id": "mdc-service", "redirect_uris": [], "confidential": True,
        "client_credentials_enabled": True}, admin)
    assert status == 201, (status, client)
    secret = client["client_secret"]
    cookie = {"Cookie": f"identity_session={session}", "Origin": origin}
    console_route = "/realms/{realm_id}/admin-api/scopes"
    token_route = "/realms/{realm_id}/protocol/openid-connect/token"

    status, _ = call("GET", f"/realms/{realm}/admin-api/scopes", headers=cookie)
    assert status == 200, status
    assert "mdc" not in line_for(console_route), "MDC is off by default"
    stop()
    print("PASS mdc off by default: no mdc object on request lines")

    # ------------------------------------------------------------ MDC on, default keys
    start({"LOG_MDC_ENABLED": "true"})
    status, _ = call("GET", f"/realms/{realm}/admin-api/scopes", headers=cookie)
    assert status == 200, status
    mdc = line_for(console_route)["mdc"]
    assert mdc == {"realmId": realm, "userId": user, "sessionId": session_id}, mdc

    status, issued = call("POST", f"/realms/{realm}/protocol/openid-connect/token", {
        "grant_type": "client_credentials", "client_id": "mdc-service", "client_secret": secret}, form=True)
    assert status == 200, (status, issued)
    mdc = line_for(token_route, "POST")["mdc"]
    assert mdc == {"realmId": realm, "clientId": "mdc-service"}, mdc

    # A wrong secret is still logged with the (public) client id, so failures can be traced.
    status, _ = call("POST", f"/realms/{realm}/protocol/openid-connect/token", {
        "grant_type": "client_credentials", "client_id": "mdc-service", "client_secret": "wrong"}, form=True)
    assert status == 401, status
    failed = line_for(token_route, "POST")
    assert failed["status"] == 401 and failed["mdc"] == {"realmId": realm, "clientId": "mdc-service"}, failed

    # A realm path segment that is not an id is never echoed into the context.
    call("GET", "/realms/not-a-realm/.well-known/openid-configuration")
    garbage = [e for e in request_lines() if "not-a-realm" in json.dumps(e)]
    assert not garbage, garbage

    status, _ = call("GET", "/v1/me", headers={"Authorization": f"Bearer {session}"})
    assert status == 200, status
    mdc = line_for("/v1/me")["mdc"]
    assert mdc == {"userId": user, "sessionId": session_id}, mdc
    print("PASS mdc on: console, token (success and failure) and bearer-session lines carry ids")

    text = state["log"].read_text(errors="replace")
    for label, value in (("session cookie", session), ("session hash", digest), ("client secret", secret),
                         ("access token", issued["access_token"]), ("email", email)):
        assert value not in text, f"{label} appears in the log"
    print("PASS no session, session hash, client secret, access token or email in the log")
    stop()

    # ------------------------------------------------------------ MDC on, chosen keys
    start({"LOG_MDC_ENABLED": "true", "LOG_MDC_KEYS": "tenantId,userId"})
    status, _ = call("GET", f"/realms/{realm}/admin-api/scopes", headers=cookie)
    assert status == 200, status
    mdc = line_for(console_route)["mdc"]
    assert mdc == {"tenantId": tenant, "userId": user}, mdc
    status, _ = call("POST", f"/realms/{realm}/protocol/openid-connect/token", {
        "grant_type": "client_credentials", "client_id": "mdc-service", "client_secret": secret}, form=True)
    assert status == 200, status
    assert "mdc" not in line_for(token_route, "POST"), "no configured key is known for a client request"
    stop()
    print("PASS LOG_MDC_KEYS limits the keys written")

    # ------------------------------------------------------------ bad configuration
    for extra, needle in (({"LOG_MDC_ENABLED": "true", "LOG_MDC_KEYS": "userId,password"}, "unknown key"),
                          ({"LOG_MDC_ENABLED": "yes"}, "LOG_MDC_ENABLED must be true or false")):
        code, output = start(extra, expect_exit=True)
        assert code != 0 and needle in output, (code, output[-500:])
    print("PASS unknown LOG_MDC_KEYS entry and bad LOG_MDC_ENABLED stop startup")


if __name__ == "__main__":
    main()
