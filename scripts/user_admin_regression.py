#!/usr/bin/env python3
"""Console user, role and application-permission administration against a disposable PostgreSQL
cluster and the real API binary: profile edits, administrator email verification, the derived
inactive label, role renaming, and tenant-defined application permissions with enable/disable.
Requires PG_BIN and the project .venv. Never prints passwords, sessions or addresses.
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
from passwordless_regression import HTTP, SmtpSink, free_port  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "http://localhost:3000"


def main():
    pg_bin = Path(os.environ["PG_BIN"])
    global ORIGIN
    pg_port, api_port, web_port = free_port(), free_port(), free_port()
    # The dashboard is the browser origin for the live step; API requests in this script use it too.
    ORIGIN = f"http://127.0.0.1:{web_port}"
    admin_token = secrets.token_hex(32)
    sink = SmtpSink()
    with tempfile.TemporaryDirectory(prefix="identity-user-admin-") as tmp:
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
            exercise(tmp, pg_bin, pg_port, f"http://127.0.0.1:{api_port}", admin_token, sink, start, stop, web_port)
        finally:
            stop()
            sink.server.shutdown()
            subprocess.run(pg_ctl + ["-m", "fast", "-w", "stop"], check=True, stdout=subprocess.DEVNULL)


def exercise(tmp, pg_bin, pg_port, base, admin_token, sink, start, stop, web_port):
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

    def workspace(label):
        tenant = expect(call("POST", "/v1/tenants", {"slug": f"{label}-" + uuid4().hex[:8]}, admin), 201, "tenant")["id"]
        realm = expect(call("POST", "/v1/realms", {"tenant_id": tenant, "name": label}, admin), 201, "realm")["id"]
        return tenant, realm

    tenant, realm = workspace("ua")
    other_tenant, other_realm = workspace("ua-o")
    root, child, outside = (str(uuid4()) for _ in range(3))
    manager, reader, casey, drew, stranger = (str(uuid4()) for _ in range(5))
    manager_role, reader_role, agent, stranger_role = (str(uuid4()) for _ in range(4))
    sessions = {name: secrets.token_hex(48) for name in ("manager", "reader", "stranger")}
    digest = {name: hashlib.sha256(token.encode()).hexdigest() for name, token in sessions.items()}
    sql(f"""
        INSERT INTO organizations(id,tenant_id,name) VALUES ('{root}','{tenant}','Acme'),('{outside}','{other_tenant}','Other');
        INSERT INTO organizations(id,tenant_id,parent_id,name) VALUES ('{child}','{tenant}','{root}','Support');
        INSERT INTO users(id,tenant_id,username,email,email_verified) VALUES
          ('{manager}','{tenant}','manager',NULL,false),('{reader}','{tenant}','reader',NULL,false),
          ('{casey}','{tenant}','casey','casey@example.test',true),('{drew}','{tenant}','drew',NULL,false),
          ('{stranger}','{other_tenant}','stranger',NULL,false);
        INSERT INTO memberships(tenant_id,user_id,organization_id) VALUES
          ('{tenant}','{manager}','{root}'),('{tenant}','{reader}','{root}'),
          ('{tenant}','{casey}','{child}'),('{tenant}','{drew}','{child}'),('{other_tenant}','{stranger}','{outside}');
        INSERT INTO roles(id,tenant_id,name) VALUES ('{manager_role}','{tenant}','User administrator'),
          ('{reader_role}','{tenant}','Helpdesk'),('{agent}','{tenant}','Support agent'),
          ('{stranger_role}','{other_tenant}','Other administrator');
        INSERT INTO role_permissions(tenant_id,role_id,permission) VALUES
          ('{tenant}','{manager_role}','admin:users:read'),('{tenant}','{manager_role}','admin:users:manage'),
          ('{tenant}','{manager_role}','admin:roles:assign'),
          ('{tenant}','{reader_role}','admin:users:read'),
          ('{other_tenant}','{stranger_role}','admin:users:manage'),('{other_tenant}','{stranger_role}','admin:roles:assign');
        INSERT INTO role_assignments(tenant_id,role_id,user_id,organization_id,scope) VALUES
          ('{tenant}','{manager_role}','{manager}','{root}','subtree'),('{tenant}','{reader_role}','{reader}','{root}','subtree'),
          ('{tenant}','{agent}','{casey}','{child}','local'),
          ('{other_tenant}','{stranger_role}','{stranger}','{outside}','subtree');
        INSERT INTO user_sessions(tenant_id,user_id,token_hash,expires_at) VALUES
          ('{tenant}','{manager}',decode('{digest["manager"]}','hex'),now()+interval '1 hour'),
          ('{tenant}','{reader}',decode('{digest["reader"]}','hex'),now()+interval '1 hour'),
          ('{other_tenant}','{stranger}',decode('{digest["stranger"]}','hex'),now()+interval '1 hour');
    """)

    def api(method, path, body=None, who="manager", origin=True, in_realm=None):
        headers = {"Cookie": f"identity_session={sessions[who]}"}
        if origin:
            headers["Origin"] = ORIGIN
        return call(method, f"/realms/{in_realm or realm}/admin-api{path}", body, headers)

    user_path = lambda user, org=root: f"/orgs/{org}/users/{user}"  # noqa: E731
    listed = lambda: {u["username"]: u for u in expect(api("GET", f"/orgs/{root}/users"), 200, "users")}  # noqa: E731
    column = lambda col, user: sql(f"SELECT {col} FROM users WHERE id='{user}';")  # noqa: E731

    # ------------------------------------------------------------ profile edit
    assert api("PATCH", user_path(casey), {"first_name": "Casey"}, origin=False)[0] == 403, "same-origin only"
    assert api("PATCH", user_path(casey), {"first_name": "Casey"}, who="reader")[0] == 403, "reading is not managing"
    assert api("PATCH", user_path(manager), {"first_name": "Me"})[0] == 403, "own account is edited in the account console"
    assert api("PATCH", user_path(stranger), {"first_name": "X"})[0] == 404, "another tenant's user"
    assert api("PATCH", f"/orgs/{outside}/users/{stranger}", {"first_name": "X"})[0] in (403, 404), "another tenant's organization"
    assert api("PATCH", user_path(casey, outside), {"first_name": "X"}, who="stranger", in_realm=other_realm)[0] == 404, \
        "an administrator of another tenant cannot reach this user"
    for bad, status in [({"email": "not-an-email"}, 400), ({"username": "  "}, 400), ({"username": "a\nb"}, 400),
                        ({"first_name": "x" * 101}, 400), ({"enabled": False}, 422), ({"email_verified": True}, 422),
                        ({"username": "DREW"}, 409)]:
        assert api("PATCH", user_path(casey), bad)[0] == status, bad
    assert column("username||'|'||email||'|'||email_verified||'|'||coalesce(first_name,'-')", casey) == "casey|casey@example.test|true|-"
    expect(api("PATCH", user_path(casey), {"username": "casey.lee", "first_name": " Casey ", "last_name": "Lee"}), 204, "edit names")
    assert column("username||'|'||email_verified||'|'||first_name||'|'||last_name", casey) == "casey.lee|true|Casey|Lee", \
        "an edit that keeps the address keeps its verification"
    sql(f"INSERT INTO action_tokens(token_hash,kind,tenant_id,user_id,realm_id,email,expires_at) VALUES "
        f"(sha256('fixture'::bytea),'reset_password','{tenant}','{casey}','{realm}','casey@example.test',now()+interval '10 minutes');")
    expect(api("PATCH", user_path(casey), {"email": " New.Casey@Example.test ", "last_name": ""}), 204, "edit email")
    assert column("email||'|'||email_verified||'|'||coalesce(last_name,'-')", casey) == "new.casey@example.test|false|-", \
        "a changed address is unverified again; an empty name clears it"
    assert sql(f"SELECT count(*) FROM action_tokens WHERE user_id='{casey}';") == "0", "links mailed to the old address stop working"
    audit = [json.loads(row) for row in sql(
        f"SELECT details FROM audit_events WHERE action='user.updated' AND resource_id='{casey}' ORDER BY recorded_at;").splitlines()]
    assert [a["fields"] for a in audit] == [["username", "first_name", "last_name"], ["email", "last_name"]], audit
    assert "example.test" not in json.dumps(audit), "audit details name the fields, not the personal data"
    print("PASS: profile edits need same-origin user management inside the caller's tenant and reach; a changed address loses verification; audit records field names only")

    # ------------------------------------------------------------ administrator verification
    verify = lambda user, value, **kw: api("PUT", user_path(user) + "/email-verified", {"verified": value}, **kw)[0]  # noqa: E731
    assert verify(casey, True, who="reader") == 403
    assert verify(casey, True, origin=False) == 403
    assert verify(stranger, True) == 404
    assert verify(drew, True) == 400, "nothing to verify without an address"
    assert api("PUT", user_path(casey) + "/email-verified", {"verified": "yes"})[0] == 422
    sql(f"INSERT INTO user_required_actions(tenant_id,user_id,action,completed_at) VALUES ('{tenant}','{casey}','VERIFY_EMAIL',NULL);")
    assert verify(casey, True) == 204
    assert column("email_verified::text", casey) == "true"
    assert sql(f"SELECT count(*) FROM user_required_actions WHERE user_id='{casey}' AND action='VERIFY_EMAIL' AND completed_at IS NULL;") == "0"
    assert verify(casey, False) == 204 and column("email_verified::text", casey) == "false"
    assert verify(drew, False) == 204, "withdrawing needs no address"
    actions = sql(f"SELECT string_agg(action||':'||actor_id,',' ORDER BY recorded_at) FROM audit_events "
                  f"WHERE resource_id='{casey}' AND action LIKE 'user.email_%';")
    assert actions == f"user.email_verified_by_admin:{manager},user.email_unverified_by_admin:{manager}", actions
    print("PASS: an administrator can verify or withdraw an address, with the acting administrator in the audit log; refused without management rights, an address, or the same tenant")

    # ------------------------------------------------------------ list status and derived inactivity
    row = listed()["casey.lee"]
    assert row["email_verified"] is False and row["enabled"] is True and row["inactive"] is False and row["last_sign_in"] is None, row
    sql(f"UPDATE users SET created_at=now()-interval '100 days' WHERE id IN ('{casey}','{drew}');")
    assert listed()["casey.lee"]["inactive"] is True, "no sign-in and an account older than 90 days"
    sql(f"INSERT INTO audit_events(tenant_id,actor_kind,actor_id,action,resource_id,recorded_at) VALUES "
        f"('{tenant}','user','{casey}','session.started','{casey}',now()-interval '95 days'),"
        f"('{other_tenant}','user','{stranger}','session.started','{stranger}',now());")
    assert listed()["casey.lee"]["inactive"] is True, "last sign-in 95 days ago"
    sql(f"INSERT INTO audit_events(tenant_id,actor_kind,actor_id,action,resource_id) VALUES ('{tenant}','user','{casey}','session.started','{casey}');")
    row = listed()["casey.lee"]
    assert row["inactive"] is False and abs(row["last_sign_in"] - time.time()) < 120, row
    expect(api("PUT", user_path(drew) + "/enabled", {"enabled": False}), 204, "disable")
    row = listed()["drew"]
    assert row["enabled"] is False and row["inactive"] is False, "a disabled account is disabled, not inactive"
    print("PASS: the user list reports enabled, verified and last sign-in, and derives inactive from 90 days without a sign-in")

    # ------------------------------------------------------------ role rename
    owner_role = sql(f"INSERT INTO roles(tenant_id,name,workspace_operator) VALUES ('{tenant}','Workspace owner',true) RETURNING id;")
    rename = lambda role, name, **kw: api("PATCH", f"/roles/{role}", {"name": name}, **kw)[0]  # noqa: E731
    assert rename(agent, "Agent", who="reader") == 403
    assert rename(agent, "Agent", origin=False) == 403
    assert rename(agent, "helpdesk") == 409, "names are unique without regard to case"
    assert rename(agent, "Workspace owner") == 400 and rename(agent, " ") == 400
    assert rename(owner_role, "Renamed owner") == 403, "system roles keep their name"
    assert rename(stranger_role, "Taken over") == 404, "another tenant's role"
    assert rename(agent, "Agent", who="stranger", in_realm=other_realm) == 404
    assert api("PATCH", f"/roles/{agent}", {"name": "Agent", "permissions": ["admin:users:manage"]})[0] == 422
    assert rename(agent, " Support specialist ") == 204
    assert sql(f"SELECT name FROM roles WHERE id='{agent}';") == "Support specialist"
    assert sql(f"SELECT name FROM roles WHERE id='{stranger_role}';") == "Other administrator"
    renamed = json.loads(sql(f"SELECT details FROM audit_events WHERE action='role.renamed' AND resource_id='{agent}';"))
    assert renamed == {"from": "Support agent", "to": "Support specialist"}, renamed
    print("PASS: a role can be renamed by a role manager of its own tenant; system roles, duplicates and reserved names are refused")

    # ------------------------------------------------------------ application permissions
    create = lambda body, **kw: api("POST", "/app-permissions", body, **kw)  # noqa: E731
    assert create({"name": "orders:read"}, who="reader")[0] == 403
    assert create({"name": "orders:read"}, origin=False)[0] == 403
    for bad in ["admin", "admin:users:manage", "Orders:read", "orders read", ":orders", "", "x" * 101]:
        assert create({"name": bad})[0] == 400, bad
    assert create({"name": "orders:read", "description": "x" * 501})[0] == 400
    assert create({"name": "orders:read", "enabled": False})[0] == 422
    assert sql("SELECT count(*) FROM app_permissions;") == "0"
    permission = expect(create({"name": " orders:read ", "description": "Read customer orders"}), 201, "create permission")
    assert permission["name"] == "orders:read" and permission["enabled"] is True and permission["roles"] == 0
    assert create({"name": "orders:read"})[0] == 409
    pid = permission["id"]
    catalog = {p["permission"]: p for p in expect(api("GET", "/permissions"), 200, "catalog")}
    assert catalog["orders:read"]["category"] == "Application" and catalog["admin:users:read"]["category"] == "Users"
    assert api("GET", "/app-permissions", who="reader")[0] == 403
    assert expect(api("GET", "/app-permissions", who="stranger", in_realm=other_realm), 200, "other tenant list") == [], \
        "permissions are not visible across tenants"

    def allowed(permission_name="orders:read"):
        return expect(call("POST", "/v1/authorization/check", {"tenant_id": tenant, "user_id": casey, "organization_id": child,
                                                                "permission": permission_name}, admin), 200, "check")["allowed"]

    assert allowed() is False
    assert api("POST", f"/roles/{agent}/permissions", {"permission": "orders:read"})[0] in (200, 201, 204), "grant to role"
    assert allowed() is True
    assert expect(api("GET", "/app-permissions"), 200, "list")[0]["roles"] == 1

    patch = lambda body, target=None, **kw: api("PATCH", f"/app-permissions/{target or pid}", body, **kw)  # noqa: E731
    assert patch({"enabled": False}, who="reader")[0] == 403
    assert patch({"enabled": False}, origin=False)[0] == 403
    assert patch({"enabled": False}, who="stranger", in_realm=other_realm)[0] == 404, "another tenant cannot change it"
    assert patch({"name": "orders:write"})[0] == 422, "the name is fixed"
    assert patch({"enabled": False}, target=str(uuid4()))[0] == 404
    assert allowed() is True
    updated = expect(patch({"enabled": False, "description": "Read orders"}), 200, "disable")
    assert updated["enabled"] is False and updated["description"] == "Read orders" and updated["roles"] == 1
    assert allowed() is False, "a disabled permission is not in effect"
    assert allowed("admin:users:read") is False
    assert sql(f"SELECT count(*) FROM role_permissions WHERE role_id='{agent}' AND permission='orders:read';") == "1", \
        "disabling keeps the role's listing"
    assert api("POST", f"/roles/{reader_role}/permissions", {"permission": "orders:read"})[0] == 400, "disabled cannot be assigned"
    assert api("PUT", f"/roles/{reader_role}/permissions", {"permissions": ["admin:users:read", "orders:read"]})[0] == 400
    assert api("POST", "/roles", {"name": "Order desk", "permissions": ["orders:read"]})[0] == 400
    assert sql(f"SELECT string_agg(permission,',') FROM role_permissions WHERE role_id='{reader_role}';") == "admin:users:read"
    assert {p["permission"]: p for p in expect(api("GET", "/permissions"), 200, "catalog")}["orders:read"]["category"] != "Application", \
        "a disabled permission is no longer offered as an application permission"
    # The manager's own console rights never depended on the application permission.
    assert api("GET", f"/orgs/{root}/users")[0] == 200
    assert expect(patch({"enabled": True}), 200, "enable")["enabled"] is True
    assert allowed() is True

    assert api("DELETE", f"/app-permissions/{pid}", who="reader")[0] == 403
    assert api("DELETE", f"/app-permissions/{pid}", who="stranger", in_realm=other_realm)[0] == 404
    assert api("DELETE", f"/app-permissions/{pid}", origin=False)[0] == 403
    assert allowed() is True
    expect(api("DELETE", f"/app-permissions/{pid}"), 204, "delete")
    assert allowed() is False
    assert sql("SELECT count(*) FROM role_permissions WHERE permission='orders:read';") == "0", "deleting takes it off roles"
    assert api("DELETE", f"/app-permissions/{pid}")[0] == 404
    trail = sql(f"SELECT string_agg(action,',' ORDER BY recorded_at) FROM audit_events WHERE resource_id='{pid}';")
    assert trail == "permission.created,permission.disabled,permission.updated,permission.enabled,permission.deleted", trail
    print("PASS: application permissions are created, edited, disabled, enabled and deleted by role managers of their own tenant; "
          "the admin: namespace is refused; a disabled permission is not in effect and cannot be assigned")

    # ------------------------------------------------------------ dashboard in a real browser
    if os.environ.get("USER_ADMIN_SKIP_BROWSER"):
        return
    sql(f"UPDATE users SET first_name=NULL, email_verified=false WHERE id='{casey}';")
    browser = subprocess.run(
        ["pnpm", "--dir", "apps/dashboard", "exec", "playwright", "test", "e2e/user-admin-live.spec.mjs"],
        cwd=ROOT, text=True, capture_output=True,
        env={**os.environ, "WEB_TEST_PORT": str(web_port), "IDENTITY_API_ORIGIN": base, "USER_ADMIN_LIVE": "1",
             "USER_ADMIN_REALM": realm, "USER_ADMIN_SESSION": sessions["manager"]})
    print(browser.stdout[-3000:])
    assert browser.returncode == 0, browser.stderr[-2000:]
    assert column("first_name||'|'||email_verified", casey) == "Live|true", "the browser edit and verification reached the database"
    assert sql(f"SELECT name FROM roles WHERE id='{agent}';") == "Live role"
    assert sql("SELECT count(*) FROM app_permissions;") == "0"
    live = sql("SELECT string_agg(action,',' ORDER BY recorded_at) FROM audit_events WHERE action LIKE 'permission.%' "
               f"AND actor_id='{manager}' AND details->>'name'='live:read';")
    assert live == "permission.created,permission.disabled,permission.deleted", live
    print("PASS: the dashboard, in a real browser against the live API, edits a user, verifies an address, renames a role and manages an application permission")


if __name__ == "__main__":
    main()
