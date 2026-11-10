#!/usr/bin/env python3
"""User invitations by organization and role, against a disposable PostgreSQL cluster, the real
API binary and an in-process SMTP sink. Requires PG_BIN and the project .venv (for the shared
SMTP sink helper). Never prints passwords or links.
"""
import hashlib
import json
import os
from pathlib import Path
import re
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
from passwordless_regression import HTTP, SmtpSink, free_port  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "http://localhost:3000"


def main():
    pg_bin = Path(os.environ["PG_BIN"])
    pg_port, api_port = free_port(), free_port()
    admin_token = secrets.token_hex(32)
    sink = SmtpSink()
    with tempfile.TemporaryDirectory(prefix="identity-invitations-") as tmp:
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
            "MFA_ENCRYPTION_KEY_HEX": secrets.token_hex(32),
            "SMTP_URL": f"smtp://127.0.0.1:{sink.port}",
            "SMTP_FROM": "Identity <no-reply@identity.test>",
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
            exercise(tmp, pg_bin, pg_port, f"http://127.0.0.1:{api_port}", admin_token, sink, start, stop)
        finally:
            stop()
            sink.server.shutdown()
            subprocess.run(pg_ctl + ["-m", "fast", "-w", "stop"], check=True, stdout=subprocess.DEVNULL)


def exercise(tmp, pg_bin, pg_port, base, admin_token, sink, start, stop):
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

    def expect(response, status, label):
        assert response[0] == status, f"{label}: expected {status}, got {response[0]} {str(response[1])[:300]}"
        return response[1]

    tenant = expect(call("POST", "/v1/tenants", {"slug": "inv-" + uuid4().hex[:8]}, admin), 201, "tenant")["id"]
    realm = expect(call("POST", "/v1/realms", {"tenant_id": tenant, "name": "inv"}, admin), 201, "realm")["id"]
    other_tenant = expect(call("POST", "/v1/tenants", {"slug": "inv-o-" + uuid4().hex[:8]}, admin), 201, "tenant")["id"]
    # Organizations live in an environment, so the other tenant needs one for its fixture organization.
    expect(call("POST", "/v1/realms", {"tenant_id": other_tenant, "name": "inv-other"}, admin), 201, "other realm")
    root, child, outside, inviter, limited = (str(uuid4()) for _ in range(5))
    inviter_role, limited_role, agent, powerful = (str(uuid4()) for _ in range(4))
    inviter_session, limited_session = secrets.token_hex(48), secrets.token_hex(48)
    digest = {t: hashlib.sha256(t.encode()).hexdigest() for t in (inviter_session, limited_session)}
    sql(f"""
        INSERT INTO organizations(id,tenant_id,name) VALUES ('{root}','{tenant}','Acme'),('{outside}','{other_tenant}','Other');
        INSERT INTO organizations(id,tenant_id,parent_id,name) VALUES ('{child}','{tenant}','{root}','Support');
        INSERT INTO users(id,tenant_id,username) VALUES ('{inviter}','{tenant}','inviter'),('{limited}','{tenant}','limited');
        INSERT INTO memberships(tenant_id,user_id,organization_id) VALUES ('{tenant}','{inviter}','{root}'),('{tenant}','{limited}','{root}');
        INSERT INTO roles(id,tenant_id,name) VALUES ('{inviter_role}','{tenant}','User administrator'),
          ('{limited_role}','{tenant}','Helpdesk'),('{agent}','{tenant}','Support agent'),('{powerful}','{tenant}','Organization admin');
        INSERT INTO role_permissions(tenant_id,role_id,permission) VALUES
          ('{tenant}','{inviter_role}','admin:users:read'),('{tenant}','{inviter_role}','admin:users:manage'),
          ('{tenant}','{inviter_role}','admin:roles:assign'),
          ('{tenant}','{limited_role}','admin:users:read'),('{tenant}','{limited_role}','admin:users:manage'),
          ('{tenant}','{agent}','admin:users:read'),
          ('{tenant}','{powerful}','admin:organizations:manage');
        INSERT INTO role_assignments(tenant_id,role_id,user_id,organization_id,scope) VALUES
          ('{tenant}','{inviter_role}','{inviter}','{root}','subtree'),('{tenant}','{limited_role}','{limited}','{root}','subtree');
        INSERT INTO user_sessions(tenant_id,user_id,token_hash,expires_at) VALUES
          ('{tenant}','{inviter}',decode('{digest[inviter_session]}','hex'),now()+interval '1 hour'),
          ('{tenant}','{limited}',decode('{digest[limited_session]}','hex'),now()+interval '1 hour');
    """)

    def invite(org, body, session=inviter_session, origin=True):
        headers = {"Cookie": f"identity_session={session}"}
        if origin:
            headers["Origin"] = ORIGIN
        return call("POST", f"/realms/{realm}/admin-api/orgs/{org}/invitations", body, headers)

    def users(org=root):
        return expect(call("GET", f"/realms/{realm}/admin-api/orgs/{org}/users",
                           headers={"Cookie": f"identity_session={inviter_session}"}), 200, "users")

    def link(address, count):
        for _ in range(60):
            found = sink.to(address)
            if len(found) >= count:
                text = found[count - 1]["message"].get_body(("plain",)).get_content()
                return re.search(r"/browser/reset-password/confirm\?key=([0-9a-f]{64})", text).group(1), text
            time.sleep(0.1)
        raise AssertionError(f"no invitation mail for {address}")

    # ------------------------------------------------------------ authorization
    assert invite(child, {"email": "nina@example.test", "role_id": agent}, origin=False)[0] == 403
    assert invite(child, {"email": "nina@example.test", "role_id": agent}, session=limited_session)[0] == 403, \
        "managing users is not enough without admin:roles:assign"
    assert invite(child, {"email": "nina@example.test", "role_id": powerful})[0] == 403, \
        "a role carrying permissions the inviter lacks cannot be granted"
    owner_role = sql(f"INSERT INTO roles(tenant_id,name,workspace_operator) VALUES ('{tenant}','Workspace owner',true) RETURNING id;")
    assert invite(child, {"email": "nina@example.test", "role_id": owner_role})[0] == 403
    assert invite(outside, {"email": "nina@example.test", "role_id": agent})[0] in (403, 404)
    for bad, status in [({"email": "not-an-email", "role_id": agent}, 400),
                        ({"email": "nina@example.test", "role_id": agent, "scope": "global"}, 400),
                        ({"email": "nina@example.test", "role_id": agent, "password": "x"}, 422),
                        ({"email": "nina@example.test"}, 422)]:
        assert invite(child, bad)[0] == status, bad
    assert sql(f"SELECT count(*) FROM users WHERE tenant_id='{tenant}' AND email='nina@example.test';") == "0"
    assert sink.messages == []
    print("PASS: inviting needs a same-origin session, user management in the organization, and the right to delegate the chosen role; refusals create nothing")

    # ------------------------------------------------------------ invite
    nina = expect(invite(child, {"email": " Nina@Example.test ", "role_id": agent}), 201, "invite")["id"]
    state = sql(f"SELECT u.username||'|'||u.email||'|'||u.email_verified||'|'||(SELECT count(*) FROM user_credentials c WHERE c.user_id=u.id)"
                f"||'|'||(SELECT string_agg(o.name,',') FROM memberships m JOIN organizations o ON o.id=m.organization_id WHERE m.user_id=u.id)"
                f"||'|'||(SELECT string_agg(r.name||':'||a.scope,',') FROM role_assignments a JOIN roles r ON r.id=a.role_id WHERE a.user_id=u.id) "
                f"FROM users u WHERE u.id='{nina}';")
    assert state == "nina@example.test|nina@example.test|false|0|Support|Support agent:local", state
    key, text = link("nina@example.test", 1)
    assert "Support" in text and "7 days" in text
    listed = {u["username"]: u for u in users()}
    assert listed["nina@example.test"]["invitation_pending"] is True and listed["inviter"]["invitation_pending"] is False
    assert invite(root, {"email": "nina@example.test", "role_id": agent})[0] == 409, "duplicate email"
    sam = expect(invite(root, {"email": "sam@example.test", "username": "sam", "role_id": agent, "scope": "subtree"}),
                 201, "subtree invite")["id"]
    assert sql(f"SELECT scope FROM role_assignments WHERE user_id='{sam}';") == "subtree"
    audit = json.loads(sql(f"SELECT details FROM audit_events WHERE action='user.invited' AND resource_id='{nina}';"))
    assert audit["role_id"] == agent and audit["organization_id"] == child and audit["scope"] == "local"
    print("PASS: an invitation creates a password-less, unverified account with its membership and role, mails a link, and is listed as pending")

    # ------------------------------------------------------------ accept
    password = "Invited-password-" + secrets.token_hex(6)
    accept = lambda k, p=password: call("POST", "/browser/reset-password/confirm",  # noqa: E731
                                        {"key": k, "password": p, "password_confirm": p}, {"Origin": ORIGIN}, form=True)[0]
    assert call("GET", f"/browser/reset-password/confirm?key={key}")[0] == 200
    assert call("POST", "/browser/reset-password/confirm", {"key": key, "password": password, "password_confirm": password},
                form=True)[0] == 403, "acceptance needs a same-origin POST"
    assert accept(key, "short") == 400
    assert accept(key) == 200
    assert sql(f"SELECT email_verified||'|'||(SELECT count(*) FROM user_credentials WHERE user_id='{nina}') FROM users WHERE id='{nina}';") == "true|1"
    assert accept(key) == 400, "the link works once"
    assert {u["username"]: u for u in users()}["nina@example.test"]["invitation_pending"] is False
    expect(call("POST", "/v1/login", {"tenant_id": tenant, "username": "nina@example.test", "password": password}), 200, "login")
    sam_key, _ = link("sam@example.test", 1)
    sql(f"UPDATE action_tokens SET created_at=now()-interval '8 days',expires_at=now()-interval '1 day' WHERE user_id='{sam}';")
    assert accept(sam_key) == 400, "expired invitation"
    assert {u["username"]: u for u in users()}["sam"]["invitation_pending"] is False
    print("PASS: accepting sets the invitee's own password, verifies the email, works once, and expires")

    # ------------------------------------------------------------ delivery failure
    stop()
    start({"SMTP_URL": f"smtp://127.0.0.1:{free_port()}"})
    assert invite(child, {"email": "lost@example.test", "role_id": agent})[0] == 503
    assert sql(f"SELECT count(*) FROM users WHERE tenant_id='{tenant}' AND email='lost@example.test';") == "0"
    print("PASS: when the invitation email cannot be sent, no account is left behind")


if __name__ == "__main__":
    main()
