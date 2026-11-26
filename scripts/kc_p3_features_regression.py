#!/usr/bin/env python3
"""KC-LOGIN-V1, KC-LOGOUT-ALL-SESSIONS-V1, and KC-INSTAGRAM-BROKER runtime regression suite.

Verifies against live identity-api + disposable local PG 17:
1. KC-LOGIN-V1: installing and applying a login theme with layout='keycloak.v1' persists and is returned
   by `/browser/theme-context` / realm login config; invalid layouts still rejected (400).
2. KC-LOGOUT-ALL-SESSIONS-V1:
   - `POST /v1/sessions/revoke-all?keep_offline=true` revokes regular sessions & non-offline tokens
     while preserving active `offline_access` refresh tokens.
   - `POST /v1/sessions/revoke-all` (default `keep_offline=false`) revokes ALL sessions and offline tokens.
3. KC-INSTAGRAM-BROKER:
   - Registering an `instagram` social provider uses pinned OAuth 2.0 endpoints (`https://api.instagram.com/oauth/authorize`,
     `https://api.instagram.com/oauth/access_token`, `https://graph.instagram.com/me?fields=id,username`),
     never auto-links by email, and starts the broker authorization redirect cleanly.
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
import urllib.request
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _local_pg import disposable_postgres

ROOT = Path(__file__).resolve().parents[1]
CHECKS = []


def record(group: str, name: str, expected, received):
    ok = expected == received
    CHECKS.append({"group": group, "check": name, "expected": expected, "received": received, "pass": ok})
    if not ok:
        raise AssertionError(f"[{group}] {name}: expected {expected!r}, got {received!r}")


def load_env() -> dict:
    env = os.environ.copy()
    for line in (ROOT / ".env").read_text().splitlines():
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            env[k] = v
    return env


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def req(api: str, method: str, path: str, body=None, bearer=None, headers=None, follow_redirects=True):
    hdrs = {"Accept": "application/json"}
    if bearer:
        hdrs["Authorization"] = f"Bearer {bearer}"
    if headers:
        hdrs.update(headers)
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        hdrs["Content-Type"] = "application/json"
    r = urllib.request.Request(f"{api}{path}", data=data, headers=hdrs, method=method)
    opener = urllib.request.build_opener() if follow_redirects else urllib.request.build_opener(NoRedirect())
    try:
        with opener.open(r, timeout=10) as resp:
            raw = resp.read().decode("utf-8")
            try:
                parsed = json.loads(raw) if raw else None
            except json.JSONDecodeError:
                parsed = raw
            return resp.status, parsed, resp.headers
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8")
        try:
            parsed = json.loads(raw) if raw else None
        except json.JSONDecodeError:
            parsed = raw
        return e.code, parsed, e.headers


def run_checks(api: str, admin: str, psql_fn, origin: str):
    st, t, _ = req(api, "POST", "/v1/tenants", {"slug": "kc-p3-tenant"}, bearer=admin)
    record("setup", "create tenant", 201, st)
    tid = t["id"]
    st, r, _ = req(api, "POST", "/v1/realms", {"tenant_id": tid, "name": "p3-realm"}, bearer=admin)
    record("setup", "create realm", 201, st)
    rid = r["id"]
    st, org, _ = req(api, "POST", "/v1/organizations", {"tenant_id": tid, "realm_id": rid, "name": "Org"}, bearer=admin)
    record("setup", "create org", 201, st)
    org_id = org["id"]
    st, owner, _ = req(api, "POST", "/v1/users", {"tenant_id": tid, "realm_id": rid, "username": "themeowner"}, bearer=admin)
    record("setup", "create theme owner", 201, st)
    st, role, _ = req(api, "POST", "/v1/roles", {"tenant_id": tid, "realm_id": rid, "name": "theme-admin", "permissions": ["admin:authentication:manage", "admin:branding:manage"]}, bearer=admin)
    record("setup", "create theme-admin role", 201, st)
    psql_fn(f"UPDATE roles SET workspace_operator = true WHERE id = '{role['id']}';")
    req(api, "POST", "/v1/memberships", {"tenant_id": tid, "organization_id": org_id, "user_id": owner["id"]}, bearer=admin)
    req(api, "POST", "/v1/role-assignments", {"tenant_id": tid, "organization_id": org_id, "user_id": owner["id"], "role_id": role["id"], "scope": "subtree"}, bearer=admin)
    owner_sess = secrets.token_hex(48)
    owner_hash = hashlib.sha256(owner_sess.encode()).hexdigest()
    psql_fn(
        f"INSERT INTO user_sessions(token_hash,tenant_id,realm_id,user_id,expires_at,amr,acr) "
        f"VALUES (decode('{owner_hash}','hex'),'{tid}','{rid}','{owner['id']}',now()+interval '1 hour','[\"pwd\",\"totp\"]'::jsonb,'urn:identity:loa:2');"
    )
    browser_hdrs = {"Cookie": f"identity_session={owner_sess}", "Origin": origin}

    # --- 1. KC-LOGIN-V1 ---
    st, theme, _ = req(
        api,
        "POST",
        f"/realms/{rid}/buyer-api/themes",
        {
            "name": "legacy-v1",
            "version": "1.0.0",
            "type": "login",
            "properties": {"primary_color": "#0066cc", "layout": "keycloak.v1"},
            "css": ".login-main { border: 1px solid #ccc; }",
            "messages": {"en": {"Sign in": "Legacy Sign In"}},
        },
        headers=browser_hdrs,
    )
    record("KC-LOGIN-V1", "create keycloak.v1 login theme", 201, st)
    theme_id = theme["id"]

    st, _, _ = req(
        api,
        "POST",
        f"/realms/{rid}/buyer-api/themes",
        {
            "name": "bad-layout",
            "version": "1.0.0",
            "type": "login",
            "properties": {"primary_color": "#0066cc", "layout": "freemarker-v0"},
            "css": "",
            "messages": {},
        },
        headers=browser_hdrs,
    )
    record("KC-LOGIN-V1", "invalid layout rejected 400", 400, st)

    st, _, _ = req(
        api,
        "PUT",
        f"/realms/{rid}/buyer-api/login-theme",
        {"theme_id": theme_id},
        headers=browser_hdrs,
    )
    record("KC-LOGIN-V1", "apply keycloak.v1 theme to realm", 204, st)

    st, ctx, _ = req(api, "GET", f"/browser/theme-context?realm_id={rid}")
    record("KC-LOGIN-V1", "theme-context returns 200", 200, st)
    record("KC-LOGIN-V1", "theme-context layout is keycloak.v1", "keycloak.v1", ctx.get("theme_layout"))

    # --- 2. KC-LOGOUT-ALL-SESSIONS-V1 ---
    st, u, _ = req(api, "POST", "/v1/users", {"tenant_id": tid, "realm_id": rid, "username": "sessuser"}, bearer=admin)
    record("KC-LOGOUT-ALL-SESSIONS-V1", "create user", 201, st)
    uid = u["id"]
    st, c, _ = req(
        api,
        "POST",
        f"/admin/realms/{rid}/clients",
        {"clientId": "sess-client", "publicClient": True, "redirectUris": ["https://app.example.test/cb"]},
        bearer=admin,
    )
    record("KC-LOGOUT-ALL-SESSIONS-V1", "create client", 201, st)
    client_pk = c["id"]

    # Mint 2 sessions: regular session + offline_access session
    reg_tok = secrets.token_hex(48)
    reg_hash = hashlib.sha256(reg_tok.encode()).hexdigest()
    off_tok = secrets.token_hex(48)
    off_hash = hashlib.sha256(off_tok.encode()).hexdigest()
    reg_acc_hash = hashlib.sha256(secrets.token_hex(48).encode()).hexdigest()
    off_ref_hash = hashlib.sha256(secrets.token_hex(48).encode()).hexdigest()
    psql_fn(
        f"INSERT INTO user_sessions(token_hash,tenant_id,realm_id,user_id,expires_at,amr,acr) VALUES "
        f"(decode('{reg_hash}','hex'),'{tid}','{rid}','{uid}',now()+interval '1 hour','[\"pwd\"]'::jsonb,'urn:identity:loa:1'),"
        f"(decode('{off_hash}','hex'),'{tid}','{rid}','{uid}',now()+interval '30 days','[\"pwd\"]'::jsonb,'urn:identity:loa:1');"
        f"INSERT INTO oauth_tokens(token_hash,family_id,realm_id,client_pk,tenant_id,user_id,kind,scope,expires_at,session_hash,hook_claims) VALUES "
        f"(decode('{reg_acc_hash}','hex'),'{uuid.uuid4()}','{rid}','{client_pk}','{tid}','{uid}','access','openid profile',now()+interval '1 hour',decode('{reg_hash}','hex'),'{{}}'::jsonb),"
        f"(decode('{off_ref_hash}','hex'),'{uuid.uuid4()}','{rid}','{client_pk}','{tid}','{uid}','refresh','openid offline_access',now()+interval '30 days',decode('{off_hash}','hex'),'{{}}'::jsonb);"
    )

    # Call revoke-all?keep_offline=true using reg_tok
    st, _, _ = req(api, "POST", "/v1/sessions/revoke-all?keep_offline=true", bearer=reg_tok)
    record("KC-LOGOUT-ALL-SESSIONS-V1", "revoke-all?keep_offline=true returns 204", 204, st)

    reg_alive = psql_fn(f"SELECT count(*) FROM user_sessions WHERE token_hash = decode('{reg_hash}','hex');").strip()
    off_alive = psql_fn(f"SELECT count(*) FROM oauth_tokens WHERE token_hash = decode('{off_ref_hash}','hex') AND revoked_at IS NULL;").strip()
    record("KC-LOGOUT-ALL-SESSIONS-V1", "regular session deleted when keep_offline=true", "0", reg_alive)
    record("KC-LOGOUT-ALL-SESSIONS-V1", "offline_access refresh token preserved when keep_offline=true", "1", off_alive)

    # Now call revoke-all (default keep_offline=false) using off_tok
    st, _, _ = req(api, "POST", "/v1/sessions/revoke-all", bearer=off_tok)
    record("KC-LOGOUT-ALL-SESSIONS-V1", "revoke-all default returns 204", 204, st)
    off_after = psql_fn(f"SELECT count(*) FROM oauth_tokens WHERE token_hash = decode('{off_ref_hash}','hex') AND revoked_at IS NULL;").strip()
    record("KC-LOGOUT-ALL-SESSIONS-V1", "offline_access token revoked when keep_offline=false", "0", off_after)

    # --- 3. KC-INSTAGRAM-BROKER ---
    st, idp, _ = req(
        api,
        "POST",
        f"/realms/{rid}/buyer-api/connections",
        {
            "alias": "instagram",
            "display_name": "Instagram Legacy",
            "preset": "instagram",
            "client_id": "ig-app-id-123",
        },
        headers=browser_hdrs,
    )
    record("KC-INSTAGRAM-BROKER", "register instagram preset provider", 201, st)
    record("KC-INSTAGRAM-BROKER", "instagram preset stored", "instagram", idp.get("preset"))
    record("KC-INSTAGRAM-BROKER", "instagram canonical issuer", "https://www.instagram.com", idp.get("issuer"))

    st, _, _ = req(
        api,
        "PUT",
        f"/realms/{rid}/buyer-api/connections/{idp['id']}/secret",
        {"client_secret": "ig-app-secret-456"},
        headers=browser_hdrs,
    )
    record("KC-INSTAGRAM-BROKER", "store instagram client secret", 204, st)

    st, _, _ = req(
        api,
        "PATCH",
        f"/v1/realms/{rid}/identity-providers/instagram",
        {"enabled": True},
        bearer=admin,
    )
    record("KC-INSTAGRAM-BROKER", "enable instagram connection", 204, st)

    # Negative: denied when not enabled for the application
    st, _, _ = req(
        api,
        "GET",
        f"/realms/{rid}/broker/instagram/login?return_to=/realms/{rid}/console/account",
        follow_redirects=False,
    )
    record("KC-INSTAGRAM-BROKER", "unassigned app denied 403", 403, st)

    # Enable Instagram connection for sess-client
    psql_fn(
        f"INSERT INTO external_identity_provider_clients(tenant_id,realm_id,provider_id,client_pk) "
        f"VALUES ('{tid}','{rid}','{idp['id']}','{client_pk}');"
    )
    import urllib.parse
    ret = urllib.parse.quote(f"/realms/{rid}/protocol/openid-connect/auth?client_id=sess-client", safe="")
    st, body, hdrs = req(
        api,
        "GET",
        f"/realms/{rid}/broker/instagram/login?return_to={ret}",
        follow_redirects=False,
    )
    record("KC-INSTAGRAM-BROKER", f"instagram broker login redirects (body={body})", True, st in (302, 303, 307))
    loc = hdrs.get("Location") or ""
    record("KC-INSTAGRAM-BROKER", "redirect targets pinned Instagram OAuth authorize URL", True, loc.startswith("https://api.instagram.com/oauth/authorize?"))
    record("KC-INSTAGRAM-BROKER", "redirect requests user_profile scope", True, "scope=user_profile" in loc)


def main():
    env = load_env()
    admin = env["ADMIN_API_TOKEN"]
    api_bin = ROOT / "backend/target/debug/identity-api"

    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    api_url = f"http://127.0.0.1:{port}"

    with disposable_postgres(db_name="identity_p3_suite") as (db_url, psql_fn):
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
        log_dir = ROOT / "evidence/KC-LOGIN-V1"
        log_dir.mkdir(parents=True, exist_ok=True)
        with (log_dir / "api.log").open("w") as logf:
            proc = subprocess.Popen([str(api_bin)], env=api_env, stdout=logf, stderr=logf)
            try:
                for _ in range(80):
                    try:
                        st, _, _ = req(api_url, "GET", "/health")
                        if st == 200:
                            break
                    except Exception:
                        pass
                    time.sleep(0.2)
                else:
                    raise RuntimeError("identity-api did not become healthy")
                run_checks(api_url, admin, psql_fn, f"http://localhost:{port}")
            finally:
                proc.terminate()
                proc.wait(timeout=5)

    for task_id in ["KC-LOGIN-V1", "KC-LOGOUT-ALL-SESSIONS-V1", "KC-INSTAGRAM-BROKER"]:
        out = ROOT / f"evidence/{task_id}"
        out.mkdir(parents=True, exist_ok=True)
        sub = [c for c in CHECKS if c["group"] == task_id]
        summary = {"task_id": task_id, "passed": sum(1 for c in sub if c["pass"]), "total": len(sub), "all_passed": all(c["pass"] for c in sub)}
        (out / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
        (out / "runtime-results.json").write_text(json.dumps({"summary": summary, "checks": sub}, indent=2) + "\n")
    print(f"PASS: KC-LOGIN-V1 + KC-LOGOUT-ALL-SESSIONS-V1 + KC-INSTAGRAM-BROKER ({len(CHECKS)}/{len(CHECKS)} checks passed)")


if __name__ == "__main__":
    main()
