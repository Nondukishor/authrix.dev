#!/usr/bin/env python3
"""KC-WORKFLOWS runtime regression suite.

Verifies configurable, data-defined user lifecycle automation workflows:
- Operator API authentication, CRUD, secret rotation, and validation negatives (arbitrary script
  steps, invalid triggers/conditions, cross-realm role/org filters, HTTP and private-IP SSRF URLs)
- `user.inactive` trigger (`disable_user`, `revoke_sessions`, HMAC-SHA256 `notify_webhook`),
  preserving recently active users, sibling-realm users, and workspace-operator accounts, plus
  idempotent re-evaluation
- `user.unverified` trigger with `in_organization_id` filter (`require_action: VERIFY_EMAIL` +
  `notify_webhook`), skipping verified and out-of-organization users
- Safe-failure isolation (`workflow.step_failed`): HTTP 500 receiver, slow receiver timeout, and
  delivery-time tampered SSRF URL (`https://127.0.0.1:...`) stop remaining steps for that user
  without disabling them, crashing the scheduler, or blocking other workflows
- Automatic background scheduler (`workflows::spawn_worker`) picking up due enabled workflows
  without manual `/evaluate` invocation
- Audit & webhook redaction (zero PII, passwords, or secrets in webhook bodies or `audit_events`).
"""
import hashlib
import hmac
import http.server
import json
import os
from pathlib import Path
import socket
import ssl
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "evidence/KC-WORKFLOWS"
TEST_TLS_DIR = ROOT / "target" / "fed-test"
PREFIX = [
    "docker",
    "compose",
    "exec",
    "-T",
    "postgres",
    "psql",
    "-X",
    "-U",
    "identity",
    "-v",
    "ON_ERROR_STOP=1",
]

API = os.environ["API_URL"]
ADMIN_TOKEN = os.environ["ADMIN_API_TOKEN"]
DB_NAME = urllib.parse.urlsplit(os.environ["DATABASE_URL"]).path.lstrip("/")

CHECKS = []
RECEIVED_WEBHOOKS = []
WEBHOOK_LOCK = threading.Lock()


def record(name: str, expected, received):
    passed = expected == received
    CHECKS.append(
        {
            "check": name,
            "expected": expected,
            "received": received,
            "pass": passed,
        }
    )
    if not passed:
        raise AssertionError(f"{name}: expected {expected!r}, got {received!r}")


def req_json(method: str, path: str, body=None, auth_bearer=None):
    hdrs = {"Accept": "application/json"}
    if auth_bearer is not None:
        hdrs["Authorization"] = f"Bearer {auth_bearer}"
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        hdrs["Content-Type"] = "application/json"
    r = urllib.request.Request(f"{API}{path}", data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(r, timeout=10) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, json.loads(raw) if raw else None, resp.headers
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8")
        try:
            parsed = json.loads(raw) if raw else None
        except json.JSONDecodeError:
            parsed = raw
        return e.code, parsed, e.headers


def psql_scalar(query: str) -> str:
    r = subprocess.run(
        PREFIX + ["-d", DB_NAME, "-At", "-c", query],
        capture_output=True,
        text=True,
        cwd=ROOT,
        check=True,
    )
    return r.stdout.strip()


def verify_hmac_sig(secret: str, header: str, raw_body: bytes) -> bool:
    parts = dict(item.split("=", 1) for item in header.split(",") if "=" in item)
    ts = int(parts["t"])
    expected_hex = parts["v1"]
    if abs(int(time.time()) - ts) > 300:
        return False
    mac = hmac.new(secret.encode("utf-8"), f"{ts}.".encode("ascii") + raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(mac, expected_hex)


class WebhookHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length)
        if self.path == "/fail500":
            self.send_response(500)
            self.end_headers()
            self.wfile.write(b'{"error":"downstream_outage"}')
            return
        if self.path == "/slow":
            time.sleep(1.2)
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b'{"ok":true}')
            return
        with WEBHOOK_LOCK:
            RECEIVED_WEBHOOKS.append(
                {
                    "path": self.path,
                    "sig": self.headers.get("Identity-Signature", ""),
                    "workflow_id": self.headers.get("Identity-Workflow-Id", ""),
                    "execution_id": self.headers.get("Identity-Execution-Id", ""),
                    "raw": raw,
                    "json": json.loads(raw.decode("utf-8")),
                }
            )
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b'{"ok":true}')


def start_https_receiver():
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", port), WebhookHandler)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(str(TEST_TLS_DIR / "tls.pem"), str(TEST_TLS_DIR / "tls.key"))
    httpd.socket = ctx.wrap_socket(httpd.socket, server_side=True)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    return httpd, port


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    httpd, hook_port = start_https_receiver()
    hook_base = f"https://localhost:{hook_port}"

    try:
        # 1. Provision tenant, realms, organizations, roles, and test accounts.
        st, tenant, _ = req_json("POST", "/v1/tenants", {"slug": "workflows-tenant"}, auth_bearer=ADMIN_TOKEN)
        record("create tenant", 201, st)
        tenant_id = tenant["id"]

        st, realm1, _ = req_json("POST", "/v1/realms", {"tenant_id": tenant_id, "name": "wf-realm-1"}, auth_bearer=ADMIN_TOKEN)
        record("create realm 1", 201, st)
        realm_id = realm1["id"]

        st, realm2, _ = req_json("POST", "/v1/realms", {"tenant_id": tenant_id, "name": "wf-realm-2"}, auth_bearer=ADMIN_TOKEN)
        record("create realm 2", 201, st)
        realm2_id = realm2["id"]

        st, org1, _ = req_json("POST", "/v1/organizations", {"tenant_id": tenant_id, "realm_id": realm_id, "name": "Engineering"}, auth_bearer=ADMIN_TOKEN)
        record("create org1 in realm 1", 201, st)
        org1_id = org1["id"]

        st, org_r2, _ = req_json("POST", "/v1/organizations", {"tenant_id": tenant_id, "realm_id": realm2_id, "name": "OtherRealmOrg"}, auth_bearer=ADMIN_TOKEN)
        record("create org in realm 2", 201, st)
        org_r2_id = org_r2["id"]

        st, role_r2, _ = req_json(
            "POST",
            "/v1/roles",
            {"tenant_id": tenant_id, "realm_id": realm2_id, "name": "foreign-role", "permissions": []},
            auth_bearer=ADMIN_TOKEN,
        )
        record("create role in realm 2", 201, st)
        role_r2_id = role_r2["id"]

        # Create workspace operator role in realm 1 to verify operators are never auto-disabled.
        st, op_role, _ = req_json(
            "POST",
            "/v1/roles",
            {"tenant_id": tenant_id, "realm_id": realm_id, "name": "ws-owner", "permissions": []},
            auth_bearer=ADMIN_TOKEN,
        )
        record("create operator role", 201, st)
        op_role_id = op_role["id"]
        psql_scalar(f"UPDATE roles SET workspace_operator = true WHERE id = '{op_role_id}';")

        # 2. Validation & SSRF negatives on workflow definitions.
        st, _, _ = req_json("GET", f"/v1/realms/{realm_id}/workflows")
        record("workflows API requires operator bearer", 401, st)

        st, _, _ = req_json(
            "POST",
            f"/v1/realms/{realm_id}/workflows",
            {
                "name": "arbitrary-script-attempt",
                "trigger": "user.created",
                "steps": [{"type": "execute_script", "source": "process.exit(1)"}],
            },
            auth_bearer=ADMIN_TOKEN,
        )
        record("reject non-declarative script step type", True, st in (400, 422))

        st, _, _ = req_json(
            "POST",
            f"/v1/realms/{realm_id}/workflows",
            {
                "name": "bad-action",
                "trigger": "user.created",
                "steps": [{"type": "require_action", "action": "RUN_SHELL"}],
            },
            auth_bearer=ADMIN_TOKEN,
        )
        record("reject unsupported required_action in step", 400, st)

        for bad_url in (
            f"http://localhost:{hook_port}/plain",
            f"https://127.0.0.1:{hook_port}/loopback-ip",
            "https://169.254.169.254/latest/meta-data",
            f"https://user:pass@localhost:{hook_port}/creds",
        ):
            st, _, _ = req_json(
                "POST",
                f"/v1/realms/{realm_id}/workflows",
                {
                    "name": "ssrf-attempt",
                    "trigger": "user.created",
                    "steps": [{"type": "notify_webhook", "url": bad_url}],
                },
                auth_bearer=ADMIN_TOKEN,
            )
            record(f"reject unsafe webhook URL {bad_url}", 400, st)

        st, _, _ = req_json(
            "POST",
            f"/v1/realms/{realm_id}/workflows",
            {
                "name": "cross-realm-org",
                "trigger": "user.created",
                "conditions": {"in_organization_id": org_r2_id},
                "steps": [{"type": "revoke_sessions"}],
            },
            auth_bearer=ADMIN_TOKEN,
        )
        record("reject cross-realm in_organization_id condition", 400, st)

        st, _, _ = req_json(
            "POST",
            f"/v1/realms/{realm_id}/workflows",
            {
                "name": "cross-realm-role",
                "trigger": "user.created",
                "conditions": {"has_role_id": role_r2_id},
                "steps": [{"type": "revoke_sessions"}],
            },
            auth_bearer=ADMIN_TOKEN,
        )
        record("reject cross-realm has_role_id condition", 400, st)

        st, _, _ = req_json(
            "POST",
            f"/v1/realms/{realm_id}/workflows",
            {
                "name": "missing-inactive-days",
                "trigger": "user.inactive",
                "conditions": {},
                "steps": [{"type": "disable_user"}],
            },
            auth_bearer=ADMIN_TOKEN,
        )
        record("reject user.inactive workflow missing inactive_days", 400, st)

        # 3. `user.inactive` workflow: disables stale user, revokes sessions/tokens, signs webhook,
        #    and leaves active user, foreign-realm user, and workspace operator untouched.
        st, u_stale, _ = req_json("POST", "/v1/users", {"tenant_id": tenant_id, "realm_id": realm_id, "username": "stale-alice"}, auth_bearer=ADMIN_TOKEN)
        stale_id = u_stale["id"]
        st, _, _ = req_json("PUT", f"/v1/tenants/{tenant_id}/users/{stale_id}/profile", {"email": "stale@example.test"}, auth_bearer=ADMIN_TOKEN)

        st, u_active, _ = req_json("POST", "/v1/users", {"tenant_id": tenant_id, "realm_id": realm_id, "username": "active-bob"}, auth_bearer=ADMIN_TOKEN)
        active_id = u_active["id"]

        st, u_owner, _ = req_json("POST", "/v1/users", {"tenant_id": tenant_id, "realm_id": realm_id, "username": "ops-owner"}, auth_bearer=ADMIN_TOKEN)
        owner_id = u_owner["id"]
        req_json("POST", "/v1/memberships", {"tenant_id": tenant_id, "organization_id": org1_id, "user_id": owner_id}, auth_bearer=ADMIN_TOKEN)
        req_json("POST", "/v1/role-assignments", {"tenant_id": tenant_id, "organization_id": org1_id, "user_id": owner_id, "role_id": op_role_id, "scope": "local"}, auth_bearer=ADMIN_TOKEN)

        st, u_r2_stale, _ = req_json("POST", "/v1/users", {"tenant_id": tenant_id, "realm_id": realm2_id, "username": "r2-stale"}, auth_bearer=ADMIN_TOKEN)
        r2_stale_id = u_r2_stale["id"]

        # Backdate created_at to 100 days ago for all four, and record a recent session.started for active-bob.
        psql_scalar(
            f"UPDATE users SET created_at = now() - interval '100 days' WHERE id IN ('{stale_id}', '{active_id}', '{owner_id}', '{r2_stale_id}');"
        )
        psql_scalar(
            f"INSERT INTO audit_events(tenant_id, actor_kind, actor_id, action, resource_id, details) VALUES ('{tenant_id}', 'user', '{active_id}', 'session.started', '{active_id}', '{{}}'::jsonb);"
        )
        # Seed an active session for stale-alice to prove revoke_sessions/disable_user clears it.
        psql_scalar(
            f"INSERT INTO user_sessions(token_hash, tenant_id, realm_id, user_id, expires_at, amr, acr) VALUES (decode('{'aa'*32}','hex'), '{tenant_id}', '{realm_id}', '{stale_id}', now() + interval '1 hour', '[\"pwd\"]'::jsonb, 'urn:identity:loa:1');"
        )

        st, wf_inactive, _ = req_json(
            "POST",
            f"/v1/realms/{realm_id}/workflows",
            {
                "name": "disable-inactive-90d",
                "description": "Notify ops and disable accounts inactive for 90 days",
                "trigger": "user.inactive",
                "conditions": {"inactive_days": 90},
                "schedule_interval_seconds": 3600,
                "steps": [
                    {"type": "notify_webhook", "url": f"{hook_base}/inactive", "timeout_ms": 2000},
                    {"type": "revoke_sessions"},
                    {"type": "disable_user"},
                ],
            },
            auth_bearer=ADMIN_TOKEN,
        )
        record("create disable-inactive-90d workflow", 201, st)
        wf_inactive_id = wf_inactive["id"]
        wf_secret = wf_inactive["webhook_secret"]
        record("one-time wfsec_ secret returned on creation", True, wf_secret.startswith("wfsec_") and len(wf_secret) > 40)

        st, listed_wfs, _ = req_json("GET", f"/v1/realms/{realm_id}/workflows", auth_bearer=ADMIN_TOKEN)
        record("GET workflows omits plaintext webhook_secret", True, listed_wfs[0].get("webhook_secret") is None and listed_wfs[0]["has_webhook_secret"] is True)

        st, eval1, _ = req_json("POST", f"/v1/realms/{realm_id}/workflows/evaluate", auth_bearer=ADMIN_TOKEN)
        record("evaluate disable-inactive-90d runs 1 execution", (1, 1, 0), (eval1["workflows_evaluated"], eval1["executions_completed"], eval1["executions_failed"]))

        record("stale-alice disabled", "f", psql_scalar(f"SELECT enabled FROM users WHERE id = '{stale_id}';"))
        record("stale-alice sessions purged", "0", psql_scalar(f"SELECT count(*) FROM user_sessions WHERE user_id = '{stale_id}';"))
        record("recently signed-in active-bob remains enabled", "t", psql_scalar(f"SELECT enabled FROM users WHERE id = '{active_id}';"))
        record("workspace operator ops-owner remains enabled", "t", psql_scalar(f"SELECT enabled FROM users WHERE id = '{owner_id}';"))
        record("sibling realm r2-stale remains enabled", "t", psql_scalar(f"SELECT enabled FROM users WHERE id = '{r2_stale_id}';"))

        with WEBHOOK_LOCK:
            inactive_hooks = [h for h in RECEIVED_WEBHOOKS if h["path"] == "/inactive"]
        record("webhook received exactly 1 inactive event", 1, len(inactive_hooks))
        ev = inactive_hooks[0]
        record("webhook HMAC-SHA256 Identity-Signature verifies", True, verify_hmac_sig(wf_secret, ev["sig"], ev["raw"]))
        record(
            "webhook payload carries IDs only without PII",
            True,
            ev["json"]["user_id"] == stale_id
            and ev["json"]["trigger"] == "user.inactive"
            and "stale@example.test" not in ev["raw"].decode("utf-8")
            and "stale-alice" not in ev["raw"].decode("utf-8"),
        )

        # Second evaluation is idempotent.
        st, eval2, _ = req_json("POST", f"/v1/realms/{realm_id}/workflows/evaluate", auth_bearer=ADMIN_TOKEN)
        record("second evaluation is idempotent (0 duplicate runs)", 0, eval2["executions_completed"])

        # Disable workflow 1 so subsequent tests isolate new workflows cleanly.
        st, _, _ = req_json(
            "PUT",
            f"/v1/realms/{realm_id}/workflows/{wf_inactive_id}",
            {
                "name": "disable-inactive-90d",
                "trigger": "user.inactive",
                "conditions": {"inactive_days": 90},
                "schedule_interval_seconds": 3600,
                "enabled": False,
                "steps": [
                    {"type": "notify_webhook", "url": f"{hook_base}/inactive", "timeout_ms": 2000},
                    {"type": "revoke_sessions"},
                    {"type": "disable_user"},
                ],
            },
            auth_bearer=ADMIN_TOKEN,
        )
        record("disable workflow 1", 200, st)

        # 4. `user.unverified` workflow with `in_organization_id` filter + secret rotation.
        st, u_unver_in, _ = req_json("POST", "/v1/users", {"tenant_id": tenant_id, "realm_id": realm_id, "username": "unver-eng"}, auth_bearer=ADMIN_TOKEN)
        unver_in_id = u_unver_in["id"]
        req_json("PUT", f"/v1/tenants/{tenant_id}/users/{unver_in_id}/profile", {"email": "unver-eng@example.test"}, auth_bearer=ADMIN_TOKEN)
        req_json("POST", "/v1/memberships", {"tenant_id": tenant_id, "organization_id": org1_id, "user_id": unver_in_id}, auth_bearer=ADMIN_TOKEN)

        st, u_unver_out, _ = req_json("POST", "/v1/users", {"tenant_id": tenant_id, "realm_id": realm_id, "username": "unver-no-org"}, auth_bearer=ADMIN_TOKEN)
        unver_out_id = u_unver_out["id"]
        req_json("PUT", f"/v1/tenants/{tenant_id}/users/{unver_out_id}/profile", {"email": "unver-out@example.test"}, auth_bearer=ADMIN_TOKEN)

        st, u_ver_in, _ = req_json("POST", "/v1/users", {"tenant_id": tenant_id, "realm_id": realm_id, "username": "verified-eng"}, auth_bearer=ADMIN_TOKEN)
        ver_in_id = u_ver_in["id"]
        req_json("PUT", f"/v1/tenants/{tenant_id}/users/{ver_in_id}/profile", {"email": "verified-eng@example.test"}, auth_bearer=ADMIN_TOKEN)
        req_json("POST", "/v1/memberships", {"tenant_id": tenant_id, "organization_id": org1_id, "user_id": ver_in_id}, auth_bearer=ADMIN_TOKEN)
        psql_scalar(f"UPDATE users SET email_verified = true WHERE id = '{ver_in_id}';")
        psql_scalar(
            f"UPDATE users SET created_at = now() - interval '30 hours' WHERE id IN ('{unver_in_id}', '{unver_out_id}', '{ver_in_id}');"
        )

        st, wf_unver, _ = req_json(
            "POST",
            f"/v1/realms/{realm_id}/workflows",
            {
                "name": "remind-unverified-eng",
                "trigger": "user.unverified",
                "conditions": {"unverified_hours": 24, "in_organization_id": org1_id},
                "schedule_interval_seconds": 3600,
                "steps": [
                    {"type": "require_action", "action": "VERIFY_EMAIL"},
                    {"type": "notify_webhook", "url": f"{hook_base}/unverified", "timeout_ms": 2000},
                ],
            },
            auth_bearer=ADMIN_TOKEN,
        )
        record("create remind-unverified-eng workflow", 201, st)
        wf_unver_id = wf_unver["id"]
        old_unver_secret = wf_unver["webhook_secret"]

        st, rot, _ = req_json("POST", f"/v1/realms/{realm_id}/workflows/{wf_unver_id}/rotate-secret", auth_bearer=ADMIN_TOKEN)
        record("rotate workflow webhook secret", 200, st)
        new_unver_secret = rot["webhook_secret"]
        assert new_unver_secret != old_unver_secret

        st, eval_unver, _ = req_json("POST", f"/v1/realms/{realm_id}/workflows/evaluate", auth_bearer=ADMIN_TOKEN)
        record("evaluate remind-unverified-eng matches only unverified member in org1", 1, eval_unver["executions_completed"])
        record(
            "VERIFY_EMAIL assigned to unver-eng only",
            ("1", "0", "0"),
            (
                psql_scalar(f"SELECT count(*) FROM user_required_actions WHERE user_id = '{unver_in_id}' AND action = 'VERIFY_EMAIL' AND completed_at IS NULL;"),
                psql_scalar(f"SELECT count(*) FROM user_required_actions WHERE user_id = '{unver_out_id}';"),
                psql_scalar(f"SELECT count(*) FROM user_required_actions WHERE user_id = '{ver_in_id}';"),
            ),
        )
        with WEBHOOK_LOCK:
            unver_hooks = [h for h in RECEIVED_WEBHOOKS if h["path"] == "/unverified"]
        record("rotated secret signs webhook and old secret fails verification", (True, False), (verify_hmac_sig(new_unver_secret, unver_hooks[0]["sig"], unver_hooks[0]["raw"]), verify_hmac_sig(old_unver_secret, unver_hooks[0]["sig"], unver_hooks[0]["raw"])))

        # Disable workflow 2.
        req_json(
            "PUT",
            f"/v1/realms/{realm_id}/workflows/{wf_unver_id}",
            {
                "name": "remind-unverified-eng",
                "trigger": "user.unverified",
                "conditions": {"unverified_hours": 24, "in_organization_id": org1_id},
                "schedule_interval_seconds": 3600,
                "enabled": False,
                "steps": [{"type": "require_action", "action": "VERIFY_EMAIL"}],
            },
            auth_bearer=ADMIN_TOKEN,
        )

        # 5. Safe-failure isolation tests (HTTP 500, timeout, and delivery-time tampered SSRF URL).
        st, safe_realm, _ = req_json("POST", "/v1/realms", {"tenant_id": tenant_id, "name": "wf-safe-fail"}, auth_bearer=ADMIN_TOKEN)
        record("create safe-failure test realm", 201, st)
        safe_realm_id = safe_realm["id"]

        st, u_safe, _ = req_json("POST", "/v1/users", {"tenant_id": tenant_id, "realm_id": safe_realm_id, "username": "safe-victim"}, auth_bearer=ADMIN_TOKEN)
        safe_user_id = u_safe["id"]

        st, wf_fail, _ = req_json(
            "POST",
            f"/v1/realms/{safe_realm_id}/workflows",
            {
                "name": "notify-before-disable",
                "trigger": "user.created",
                "schedule_interval_seconds": 3600,
                "steps": [
                    {"type": "notify_webhook", "url": f"{hook_base}/fail500", "timeout_ms": 500},
                    {"type": "disable_user"},
                ],
            },
            auth_bearer=ADMIN_TOKEN,
        )
        record("create safe-failure workflow", 201, st)
        wf_fail_id = wf_fail["id"]

        st, eval_f1, _ = req_json("POST", f"/v1/realms/{safe_realm_id}/workflows/evaluate", auth_bearer=ADMIN_TOKEN)
        record("HTTP 500 webhook records failed execution cleanly", (0, 1), (eval_f1["executions_completed"], eval_f1["executions_failed"]))
        record("user stays enabled when preceding notify_webhook step fails", "t", psql_scalar(f"SELECT enabled FROM users WHERE id = '{safe_user_id}';"))

        # Update to /slow with 250ms timeout -> records timeout error_code.
        req_json(
            "PUT",
            f"/v1/realms/{safe_realm_id}/workflows/{wf_fail_id}",
            {
                "name": "notify-before-disable",
                "trigger": "user.created",
                "schedule_interval_seconds": 3600,
                "steps": [
                    {"type": "notify_webhook", "url": f"{hook_base}/slow", "timeout_ms": 250},
                    {"type": "disable_user"},
                ],
            },
            auth_bearer=ADMIN_TOKEN,
        )
        st, eval_f2, _ = req_json("POST", f"/v1/realms/{safe_realm_id}/workflows/evaluate", auth_bearer=ADMIN_TOKEN)
        record("slow webhook times out cleanly", (0, 1), (eval_f2["executions_completed"], eval_f2["executions_failed"]))

        # Tamper stored URL directly in DB to loopback IP -> send-time SSRF guard blocks with insecure_url!
        psql_scalar(
            f"UPDATE realm_workflows SET steps = '[{{\"type\":\"notify_webhook\",\"url\":\"https://127.0.0.1:{hook_port}/tampered\",\"timeout_ms\":500}},{{\"type\":\"disable_user\"}}]'::jsonb WHERE id = '{wf_fail_id}';"
        )
        st, eval_f3, _ = req_json("POST", f"/v1/realms/{safe_realm_id}/workflows/evaluate", auth_bearer=ADMIN_TOKEN)
        record("tampered loopback IP blocked at send time", (0, 1), (eval_f3["executions_completed"], eval_f3["executions_failed"]))
        record("user still enabled after 3 failed runs", "t", psql_scalar(f"SELECT enabled FROM users WHERE id = '{safe_user_id}';"))

        # 4th pass hits MAX_FAILED_RUNS_PER_USER=3 cap so broken webhooks do not retry forever.
        st, eval_f4, _ = req_json("POST", f"/v1/realms/{safe_realm_id}/workflows/evaluate", auth_bearer=ADMIN_TOKEN)
        record("failed execution cap prevents infinite retry loops", (0, 0), (eval_f4["executions_completed"], eval_f4["executions_failed"]))

        st, execs, _ = req_json("GET", f"/v1/realms/{safe_realm_id}/workflows/{wf_fail_id}/executions", auth_bearer=ADMIN_TOKEN)
        record("GET workflow executions returns 3 failed runs", 3, len(execs))
        error_codes = [e["error_code"] for e in reversed(execs)]
        record("recorded failure error_codes are http_error, timeout, insecure_url", ["http_error", "timeout", "insecure_url"], error_codes)
        record("all failed runs report steps_completed=0 and failed_step=notify_webhook", True, all(e["steps_completed"] == 0 and e["failed_step"] == "notify_webhook" for e in execs))

        # 6. Automatic background scheduler test (`workflows::spawn_worker`).
        st, sched_realm, _ = req_json("POST", "/v1/realms", {"tenant_id": tenant_id, "name": "wf-scheduler"}, auth_bearer=ADMIN_TOKEN)
        record("create scheduler test realm", 201, st)
        sched_realm_id = sched_realm["id"]

        st, u_sched, _ = req_json("POST", "/v1/users", {"tenant_id": tenant_id, "realm_id": sched_realm_id, "username": "auto-scheduled"}, auth_bearer=ADMIN_TOKEN)
        sched_user_id = u_sched["id"]

        st, wf_sched, _ = req_json(
            "POST",
            f"/v1/realms/{sched_realm_id}/workflows",
            {
                "name": "onboard-password-rotate",
                "trigger": "user.created",
                "schedule_interval_seconds": 2,
                "steps": [
                    {"type": "require_action", "action": "UPDATE_PASSWORD"},
                    {"type": "notify_webhook", "url": f"{hook_base}/scheduled", "timeout_ms": 2000},
                ],
            },
            auth_bearer=ADMIN_TOKEN,
        )
        record("create auto-scheduled workflow", 201, st)
        wf_sched_id = wf_sched["id"]

        # Wait up to 8s for background `workflows::spawn_worker` (ticks every 3s) without calling /evaluate!
        scheduled_done = False
        for _ in range(32):
            st, sched_execs, _ = req_json("GET", f"/v1/realms/{sched_realm_id}/workflows/{wf_sched_id}/executions", auth_bearer=ADMIN_TOKEN)
            if st == 200 and len(sched_execs) == 1 and sched_execs[0]["status"] == "completed":
                scheduled_done = True
                break
            time.sleep(0.25)
        record("background scheduler automatically evaluates due workflow", True, scheduled_done)
        record(
            "background scheduler assigned UPDATE_PASSWORD required action",
            "1",
            psql_scalar(f"SELECT count(*) FROM user_required_actions WHERE user_id = '{sched_user_id}' AND action = 'UPDATE_PASSWORD' AND completed_at IS NULL;"),
        )

        # Delete test workflow and confirm 204 + 404.
        st, _, _ = req_json("DELETE", f"/v1/realms/{sched_realm_id}/workflows/{wf_sched_id}", auth_bearer=ADMIN_TOKEN)
        record("delete workflow returns 204", 204, st)
        st, _, _ = req_json("GET", f"/v1/realms/{sched_realm_id}/workflows/{wf_sched_id}/executions", auth_bearer=ADMIN_TOKEN)
        record("deleted workflow returns 404", 404, st)

        # 7. Audit verification & redaction check.
        audit_blob = psql_scalar(
            f"SELECT COALESCE(string_agg(action || ':' || details::text, ' | '), '') FROM audit_events WHERE tenant_id = '{tenant_id}' AND action LIKE 'workflow.%';"
        )
        record(
            "workflow audit trail records lifecycle and failures without secrets or PII",
            True,
            "workflow.created" in audit_blob
            and "workflow.updated" in audit_blob
            and "workflow.secret_rotated" in audit_blob
            and "workflow.executed" in audit_blob
            and "workflow.step_failed" in audit_blob
            and "workflow.deleted" in audit_blob
            and wf_secret not in audit_blob
            and new_unver_secret not in audit_blob
            and "stale@example.test" not in audit_blob,
        )

        summary = {
            "task": "KC-WORKFLOWS",
            "keycloak_feature": "WORKFLOWS",
            "command": "python3 scripts/runtime_regression.py --workflows",
            "checks_total": len(CHECKS),
            "passed": True,
            "checks": CHECKS,
        }
        (OUT / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
        print(f"PASS: KC-WORKFLOWS {len(CHECKS)}/{len(CHECKS)} checks passed")
    finally:
        httpd.shutdown()


if __name__ == "__main__":
    main()
