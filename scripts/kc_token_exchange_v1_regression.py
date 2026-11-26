#!/usr/bin/env python3
"""KC-TOKEN-EXCHANGE runtime regression suite (disposable local PG 17 + live identity-api).

Verifies legacy Token Exchange v1 profiles behind explicit per-client permissions (deny by default):
- Internal-to-internal exchange without permission -> 400 invalid_target
- Internal-to-internal exchange with permission -> 200 access token
- Impersonation (`requested_subject`) without `allow_impersonation` -> 400 access_denied (deny-by-default)
- Impersonation with `allow_impersonation=true` but actor lacking `admin:users:impersonate` -> 400 access_denied
- Impersonation targeting a `workspace_operator` user -> 400 access_denied (anti-escalation)
- Impersonation with `allow_impersonation=true` + `admin:users:impersonate` targeting normal user -> 200,
  introspection shows `sub == target_user_id` and `token.exchange_impersonated` audit event recorded.
"""
import hashlib
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _local_pg import disposable_postgres

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "evidence/KC-TOKEN-EXCHANGE"
CHECKS = []


def record(name: str, expected, received):
    ok = expected == received
    CHECKS.append({"check": name, "expected": expected, "received": received, "pass": ok})
    if not ok:
        raise AssertionError(f"{name}: expected {expected!r}, got {received!r}")


def load_env() -> dict:
    env = os.environ.copy()
    for line in (ROOT / ".env").read_text().splitlines():
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            env[k] = v
    return env


def req(api: str, method: str, path: str, body=None, form=None, bearer=None):
    hdrs = {"Accept": "application/json"}
    if bearer:
        hdrs["Authorization"] = f"Bearer {bearer}"
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        hdrs["Content-Type"] = "application/json"
    elif form is not None:
        data = urllib.parse.urlencode(form).encode("utf-8")
        hdrs["Content-Type"] = "application/x-www-form-urlencoded"
    r = urllib.request.Request(f"{api}{path}", data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(r, timeout=10) as resp:
            raw = resp.read().decode("utf-8")
            try:
                parsed = json.loads(raw) if raw else None
            except json.JSONDecodeError:
                parsed = raw
            return resp.status, parsed
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8")
        try:
            parsed = json.loads(raw) if raw else None
        except json.JSONDecodeError:
            parsed = raw
        return e.code, parsed


def mint_access_token(psql_fn, tenant_id: str, realm_id: str, user_id: str, client_pk: str) -> str:
    sess_tok = secrets.token_hex(48)
    sess_hash = hashlib.sha256(sess_tok.encode()).hexdigest()
    acc_tok = secrets.token_hex(48)
    acc_hash = hashlib.sha256(acc_tok.encode()).hexdigest()
    fam = str(uuid.uuid4())
    psql_fn(
        f"INSERT INTO user_sessions(token_hash,tenant_id,realm_id,user_id,expires_at,amr,acr) "
        f"VALUES (decode('{sess_hash}','hex'),'{tenant_id}','{realm_id}','{user_id}',now()+interval '1 hour','[\"pwd\"]'::jsonb,'urn:identity:loa:1');"
        f"INSERT INTO oauth_tokens(token_hash,family_id,realm_id,client_pk,tenant_id,user_id,kind,scope,expires_at,session_hash,hook_claims) "
        f"VALUES (decode('{acc_hash}','hex'),'{fam}','{realm_id}','{client_pk}','{tenant_id}','{user_id}','access','openid',now()+interval '1 hour',decode('{sess_hash}','hex'),'{{}}'::jsonb);"
    )
    return acc_tok


def run_checks(api: str, admin: str, psql_fn):
    st, t = req(api, "POST", "/v1/tenants", {"slug": "kc-txv1-tenant"}, bearer=admin)
    record("create tenant", 201, st)
    tid = t["id"]
    st, r = req(api, "POST", "/v1/realms", {"tenant_id": tid, "name": "txv1-realm"}, bearer=admin)
    record("create realm", 201, st)
    rid = r["id"]
    st, org = req(api, "POST", "/v1/organizations", {"tenant_id": tid, "realm_id": rid, "name": "Org"}, bearer=admin)
    record("create org", 201, st)
    org_id = org["id"]

    # Create two confidential clients via Admin API (returns plaintext secret once)
    st, c_src = req(
        api,
        "POST",
        f"/admin/realms/{rid}/clients",
        {"clientId": "src-svc", "publicClient": False, "standardFlowEnabled": False, "serviceAccountsEnabled": True},
        bearer=admin,
    )
    record("create src confidential client", 201, st)
    st, c_dst = req(
        api,
        "POST",
        f"/admin/realms/{rid}/clients",
        {"clientId": "dst-svc", "publicClient": False, "standardFlowEnabled": False, "serviceAccountsEnabled": True},
        bearer=admin,
    )
    record("create dst confidential client", 201, st)

    # Create users: impersonator, plain_actor, normal_target, op_target
    def make_user(uname):
        st_u, u = req(api, "POST", "/v1/users", {"tenant_id": tid, "realm_id": rid, "username": uname}, bearer=admin)
        record(f"create user {uname}", 201, st_u)
        return u["id"]

    imp_uid = make_user("impersonator")
    plain_uid = make_user("plainactor")
    target_uid = make_user("enduser")
    op_uid = make_user("wsoperator")

    st, imp_role = req(api, "POST", "/v1/roles", {"tenant_id": tid, "realm_id": rid, "name": "impersonator-role", "permissions": ["admin:users:impersonate"]}, bearer=admin)
    record("create impersonator role", 201, st)
    st, op_role = req(api, "POST", "/v1/roles", {"tenant_id": tid, "realm_id": rid, "name": "ws-op", "permissions": []}, bearer=admin)
    record("create ws-op role", 201, st)
    psql_fn(f"UPDATE roles SET workspace_operator = true WHERE id = '{op_role['id']}';")

    for uid, role_id in [(imp_uid, imp_role["id"]), (op_uid, op_role["id"])]:
        req(api, "POST", "/v1/memberships", {"tenant_id": tid, "organization_id": org_id, "user_id": uid}, bearer=admin)
        req(api, "POST", "/v1/role-assignments", {"tenant_id": tid, "organization_id": org_id, "user_id": uid, "role_id": role_id, "scope": "subtree"}, bearer=admin)

    tok_path = f"/realms/{rid}/protocol/openid-connect/token"

    def do_exchange(subj_tok, requested_subject=None):
        form = {
            "grant_type": "urn:ietf:params:oauth:grant-type:token-exchange",
            "client_id": "src-svc",
            "client_secret": c_src["secret"],
            "subject_token": subj_tok,
            "subject_token_type": "urn:ietf:params:oauth:token-type:access_token",
            "audience": "dst-svc",
        }
        if requested_subject is not None:
            form["requested_subject"] = requested_subject
        return req(api, "POST", tok_path, form=form)

    # 1. No permission -> denied
    t1 = mint_access_token(psql_fn, tid, rid, imp_uid, c_src["id"])
    st, _ = do_exchange(t1)
    record("exchange denied without permission", 400, st)

    # 2. Grant standard permission (allow_impersonation defaults to false)
    st, _ = req(
        api,
        "POST",
        f"/v1/realms/{rid}/exchange-permissions",
        {"source_client": c_src["id"], "target_client": c_dst["id"]},
        bearer=admin,
    )
    record("grant standard exchange permission", 201, st)

    # Standard exchange succeeds
    st, res = do_exchange(t1)
    record("standard internal-to-internal exchange 200", 200, st)
    record("standard exchange returns access_token", True, bool(res.get("access_token")))

    # Impersonation denied when allow_impersonation=false
    t2 = mint_access_token(psql_fn, tid, rid, imp_uid, c_src["id"])
    st, _ = do_exchange(t2, requested_subject="enduser")
    record("impersonation denied when allow_impersonation=false", 400, st)

    # 3. Enable allow_impersonation=true
    st, _ = req(
        api,
        "POST",
        f"/v1/realms/{rid}/exchange-permissions",
        {"source_client": c_src["id"], "target_client": c_dst["id"], "allow_impersonation": True},
        bearer=admin,
    )
    record("enable allow_impersonation on exchange permission", 201, st)

    # Unprivileged actor cannot impersonate
    t_plain = mint_access_token(psql_fn, tid, rid, plain_uid, c_src["id"])
    st, _ = do_exchange(t_plain, requested_subject="enduser")
    record("unprivileged actor cannot impersonate", 400, st)

    # Anti-escalation: cannot impersonate workspace_operator
    t3 = mint_access_token(psql_fn, tid, rid, imp_uid, c_src["id"])
    st, _ = do_exchange(t3, requested_subject="wsoperator")
    record("anti-escalation: cannot impersonate workspace_operator", 400, st)

    # Authorized impersonation succeeds
    st, imp_res = do_exchange(t3, requested_subject="enduser")
    record("authorized impersonation exchange 200", 200, st)
    imp_access = imp_res["access_token"]

    # Introspect impersonated token as dst-svc
    st, intro = req(
        api,
        "POST",
        f"/realms/{rid}/protocol/openid-connect/token/introspect",
        form={"token": imp_access, "client_id": "dst-svc", "client_secret": c_dst["secret"]},
    )
    record("introspect impersonated token 200", 200, st)
    record("impersonated token active", True, intro.get("active"))
    record("impersonated token sub is enduser", target_uid, intro.get("sub"))

    # Audit event recorded
    st, evs = req(api, "GET", f"/admin/realms/{rid}/events?max=50", bearer=admin)
    record("list audit events", 200, st)
    record("audit records token.exchange_impersonated", True, any(e["type"] == "token.exchange_impersonated" for e in evs))


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    env = load_env()
    admin = env["ADMIN_API_TOKEN"]
    api_bin = ROOT / "backend/target/debug/identity-api"

    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    api_url = f"http://127.0.0.1:{port}"

    with disposable_postgres(db_name="identity_txv1") as (db_url, psql_fn):
        api_env = env.copy()
        api_env.update(
            {
                "DATABASE_URL": db_url,
                "LISTEN_ADDR": f"127.0.0.1:{port}",
                "BROWSER_ORIGIN": f"http://localhost:{port}",
                "WEBAUTHN_ORIGIN": f"http://localhost:{port}",
                "ALLOW_INSECURE_BROWSER_COOKIES": "true",
                "RUST_LOG": "warn",
            }
        )
        with (OUT / "api.log").open("w") as logf:
            proc = subprocess.Popen([str(api_bin)], env=api_env, stdout=logf, stderr=logf)
            try:
                for _ in range(80):
                    try:
                        st, _ = req(api_url, "GET", "/health")
                        if st == 200:
                            break
                    except Exception:
                        pass
                    time.sleep(0.2)
                else:
                    raise RuntimeError("identity-api did not become healthy")
                run_checks(api_url, admin, psql_fn)
            finally:
                proc.terminate()
                proc.wait(timeout=5)

    summary = {
        "task_id": "KC-TOKEN-EXCHANGE",
        "passed": sum(1 for c in CHECKS if c["pass"]),
        "total": len(CHECKS),
        "all_passed": all(c["pass"] for c in CHECKS),
    }
    (OUT / "runtime-results.json").write_text(json.dumps({"summary": summary, "checks": CHECKS}, indent=2) + "\n")
    (OUT / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(f"PASS: KC-TOKEN-EXCHANGE {summary['passed']}/{summary['total']} checks passed")


if __name__ == "__main__":
    main()
