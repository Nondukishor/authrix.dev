#!/usr/bin/env python3
"""Upgrade check for environment identity isolation (migrations 0069 and 0070).

Builds a temporary PostgreSQL cluster at migration 0068, seeds tenant-wide legacy
identity data, applies the isolation migrations and verifies the Development-only
backfill, the cutover of sessions and grants, audit preservation and that a failed
attempt leaves the schema untouched so the migration can be retried.

Requires PG_BIN (directory holding initdb, pg_ctl and psql). Uses synthetic data only.
"""
import os
from pathlib import Path
import secrets
import socket
import subprocess
import tempfile
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = sorted((ROOT / "backend/migrations").glob("*.sql"))
ISOLATION = "0069_environment_identity_scope.sql"


def main():
    pg_bin = Path(os.environ["PG_BIN"])
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    with tempfile.TemporaryDirectory(prefix="identity-env-upgrade-") as tmp:
        data = Path(tmp) / "pg"
        subprocess.run([pg_bin / "initdb", "-D", data, "-U", "identity", "-A", "trust", "--no-locale"],
                       check=True, stdout=subprocess.DEVNULL)
        pg_ctl = [pg_bin / "pg_ctl", "-D", data]
        subprocess.run(pg_ctl + ["-l", str(Path(tmp) / "pg.log"), "-o", f"-p {port} -k {tmp} -h 127.0.0.1",
                                 "-w", "start"], check=True, stdout=subprocess.DEVNULL)
        try:
            exercise(pg_bin, tmp, port)
        finally:
            subprocess.run(pg_ctl + ["-m", "fast", "-w", "stop"], check=True, stdout=subprocess.DEVNULL)


def exercise(pg_bin, tmp, port):
    def psql(statement, check=True):
        # One transaction per call, as SQLx applies each migration.
        result = subprocess.run([pg_bin / "psql", "-XAtq", "-1", "-h", tmp, "-p", str(port), "-U", "identity",
                                 "-d", "postgres", "-v", "ON_ERROR_STOP=1"],
                                input=statement, text=True, capture_output=True)
        if check and result.returncode != 0:
            raise RuntimeError(f"psql failed: {result.stderr.strip()}")
        return result

    def scalar(statement):
        return psql(statement).stdout.strip()

    names = [m.name for m in MIGRATIONS]
    cut = names.index(ISOLATION)
    for migration in MIGRATIONS[:cut]:
        psql(migration.read_text())

    a, b, primary, staging = (str(uuid4()) for _ in range(4))
    owner, member, orphan = (str(uuid4()) for _ in range(3))
    root, child, orphan_root = (str(uuid4()) for _ in range(3))
    owner_role, reader_role, group, staging_client, primary_client = (str(uuid4()) for _ in range(5))
    psql(f"""
        INSERT INTO tenants(id,slug) VALUES ('{a}','legacy-a'),('{b}','legacy-no-realm');
        INSERT INTO realms(id,tenant_id,name) VALUES ('{primary}','{a}','primary');
        INSERT INTO realms(id,tenant_id,workspace_id,name,environment)
          SELECT '{staging}','{a}',workspace_id,'primary-staging','staging' FROM realms WHERE id='{primary}';
        INSERT INTO users(id,tenant_id,username,email) VALUES
          ('{owner}','{a}','owner','owner@example.test'),('{member}','{a}','member','member@example.test'),
          ('{orphan}','{b}','orphan',NULL);
        INSERT INTO organizations(id,tenant_id,name) VALUES ('{root}','{a}','Root'),('{orphan_root}','{b}','Root');
        INSERT INTO organizations(id,tenant_id,parent_id,name) VALUES ('{child}','{a}','{root}','Child');
        INSERT INTO memberships(tenant_id,user_id,organization_id) VALUES
          ('{a}','{owner}','{root}'),('{a}','{member}','{child}'),('{b}','{orphan}','{orphan_root}');
        INSERT INTO roles(id,tenant_id,name) VALUES ('{owner_role}','{a}','Workspace owner'),('{reader_role}','{a}','Reader');
        INSERT INTO role_permissions(tenant_id,role_id,permission) VALUES
          ('{a}','{owner_role}','admin:subscription:read'),('{a}','{owner_role}','admin:users:manage'),
          ('{a}','{reader_role}','admin:subscription:read'),('{a}','{reader_role}','admin:users:manage');
        INSERT INTO role_assignments(tenant_id,role_id,user_id,organization_id,scope) VALUES
          ('{a}','{owner_role}','{owner}','{root}','subtree'),('{a}','{reader_role}','{member}','{child}','subtree');
        INSERT INTO groups(id,tenant_id,name) VALUES ('{group}','{a}','Engineers');
        INSERT INTO group_members(tenant_id,group_id,user_id) VALUES ('{a}','{group}','{member}');
        INSERT INTO user_credentials(tenant_id,user_id,password_hash) VALUES ('{a}','{owner}','synthetic-hash');
        INSERT INTO user_sessions(tenant_id,user_id,token_hash,expires_at) VALUES
          ('{a}','{owner}',decode('{secrets.token_hex(32)}','hex'),now()+interval '1 hour');
        INSERT INTO oauth_clients(id,realm_id,client_id) VALUES
          ('{primary_client}','{primary}','legacy-dev'),('{staging_client}','{staging}','legacy-stage');
        INSERT INTO oauth_tokens(token_hash,family_id,realm_id,client_pk,tenant_id,user_id,kind,scope,expires_at) VALUES
          (decode('{secrets.token_hex(32)}','hex'),'{uuid4()}','{primary}','{primary_client}','{a}','{owner}','refresh','openid',now()+interval '1 hour'),
          (decode('{secrets.token_hex(32)}','hex'),'{uuid4()}','{staging}','{staging_client}','{a}','{owner}','refresh','openid',now()+interval '1 hour');
        INSERT INTO audit_events(tenant_id,actor_kind,action) VALUES ('{a}','operator','legacy.marker');
    """)
    tables = ["users", "roles", "memberships", "role_assignments", "role_permissions", "groups",
              "group_members", "user_credentials", "user_sessions", "audit_events"]
    counts = "SELECT " + "||','||".join(f"(SELECT count(*) FROM {t})" for t in tables) + ";"
    before = scalar(counts)
    organizations_before = int(scalar("SELECT count(*) FROM organizations;"))

    isolation = MIGRATIONS[cut].read_text()
    failed = psql(isolation + "\nSELECT 1/0;", check=False)
    assert failed.returncode != 0, "injected failure did not abort the migration"
    assert scalar("SELECT count(*) FROM information_schema.columns "
                  "WHERE table_name='users' AND column_name='realm_id';") == "0", "failed attempt left schema changes"
    assert scalar(counts) == before, "failed attempt changed data"
    print("PASS: a failed isolation migration rolls back completely and can be retried")

    for migration in MIGRATIONS[cut:]:
        psql(migration.read_text())

    after = scalar(counts).split(",")
    expected = before.split(",")
    # Migration 0079 backfills admin:branding:manage onto the flagged Workspace owner role only.
    expected[tables.index("role_permissions")] = str(int(expected[tables.index("role_permissions")]) + 1)
    assert scalar(f"SELECT count(*) FROM role_permissions WHERE role_id='{reader_role}';") == "2"
    audit_added = int(after[-1]) - int(expected[-1])
    assert after[:-1] == expected[:-1], f"identity rows changed: {dict(zip(tables, zip(expected, after)))}"
    assert audit_added == 2, f"expected one backfill audit event per tenant, got {audit_added}"
    assert scalar(f"SELECT count(*) FROM audit_events WHERE tenant_id='{a}' AND action='legacy.marker';") == "1"
    summary = scalar(f"SELECT details->>'users'||','||(details->>'organizations')||','||(details->>'roles')||','"
                     f"||(details->>'groups')||','||(details->>'development_realm_id') FROM audit_events "
                     f"WHERE tenant_id='{a}' AND action='directory.environment_isolation_backfilled';")
    assert summary == f"2,2,2,1,{primary}", summary
    print("PASS: identity row counts are preserved, prior audit history is intact and the backfill is audited per tenant")

    for table in ("users", "organizations", "roles", "memberships", "role_assignments", "groups",
                  "group_members", "user_credentials", "user_sessions"):
        scope = "o.parent_id IS NOT NULL OR o.id=" + f"'{root}'" if table == "organizations" else "true"
        stray = scalar(f"SELECT count(*) FROM {table} o WHERE o.tenant_id='{a}' AND o.realm_id<>'{primary}' AND ({scope});")
        assert stray == "0", f"{table}: {stray} legacy rows left the Development environment"
    # Stage starts empty: a root of its own and nothing copied into it.
    assert scalar(f"SELECT count(*) FROM organizations WHERE realm_id='{staging}' AND parent_id IS NULL;") == "1"
    assert scalar(f"SELECT count(*) FROM users WHERE realm_id='{staging}';") == "0"
    assert scalar(f"SELECT count(*) FROM user_credentials WHERE realm_id='{staging}';") == "0"
    assert int(scalar("SELECT count(*) FROM organizations;")) == organizations_before + 1
    # A legacy tenant with directory data but no realm receives a Development environment.
    orphan_realm = scalar(f"SELECT r.id FROM realms r JOIN buyer_workspaces w ON w.tenant_id=r.tenant_id AND w.id=r.workspace_id "
                          f"WHERE r.tenant_id='{b}' AND r.environment='development';")
    assert orphan_realm and scalar(f"SELECT realm_id FROM users WHERE id='{orphan}';") == orphan_realm
    print("PASS: legacy directory data maps to Development only; other environments start empty; nothing is cloned")

    assert scalar("SELECT count(*) FROM user_sessions WHERE expires_at>now();") == "0", "a pre-cutover session survived"
    assert scalar("SELECT count(*) FROM oauth_tokens WHERE revoked_at IS NULL;") == "0", "a pre-cutover grant survived"
    assert scalar(f"SELECT count(*) FROM oauth_tokens WHERE realm_id='{staging}';") == "0", "cross-environment grant kept"
    print("PASS: pre-cutover sessions are expired and OAuth grants revoked; cross-environment grants are removed")

    staging_root = scalar(f"SELECT id FROM organizations WHERE realm_id='{staging}' AND parent_id IS NULL;")

    def allowed(user, organization):
        return scalar(f"SELECT count(*) FROM effective_permissions('{a}','{user}','{organization}') "
                      f"WHERE permission='admin:users:manage';")

    assert scalar(f"SELECT workspace_operator FROM roles WHERE id='{owner_role}';") == "t"
    assert scalar(f"SELECT workspace_operator FROM roles WHERE id='{reader_role}';") == "f"
    assert allowed(owner, root) == "1" and allowed(owner, staging_root) == "1", "workspace owner lost an environment"
    # Same permissions on an unflagged role stay inside the environment that granted them.
    assert allowed(member, child) == "1" and allowed(member, staging_root) == "0", "ordinary role crossed environments"
    assert psql(f"INSERT INTO memberships(tenant_id,user_id,organization_id) VALUES('{a}','{member}','{staging_root}');",
                check=False).returncode != 0, "cross-environment membership accepted after upgrade"
    assert psql(f"UPDATE users SET realm_id='{staging}' WHERE id='{member}';", check=False).returncode != 0, \
        "a user was moved between environments"
    psql(f"INSERT INTO users(tenant_id,realm_id,username,email) VALUES('{a}','{staging}','owner','owner@example.test');")
    print("PASS: workspace owner keeps every environment; ordinary grants, memberships and accounts cannot cross; "
          "the same login can exist independently in another environment")


if __name__ == "__main__":
    main()
