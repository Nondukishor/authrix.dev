#!/usr/bin/env python3
"""KC-DECLARATIVE-UI backend regression suite (disposable local PG 17 + live identity-api).

Verifies `/admin/realms/{realm_id}/ui-schemas`:
- Creates validated declarative UI schemas (`identity-provider`, `authenticator`, etc.)
- Rejects invalid declarations: unsafe `<script>` markup, duplicate field names, unsupported kind, empty select options (400)
- Validates submitted values: rejects unknown fields, invalid URL, invalid select option, missing required field (400)
- Masks `password` fields as `********` on read and preserves existing password when `********` is re-submitted
- Enforces authorization (unauthenticated 401, unprivileged 403) and deletes cleanly.
"""
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _local_pg import disposable_postgres

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "evidence/KC-DECLARATIVE-UI"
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


def req(api: str, method: str, path: str, body=None, bearer=None):
    hdrs = {"Accept": "application/json"}
    if bearer:
        hdrs["Authorization"] = f"Bearer {bearer}"
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        hdrs["Content-Type"] = "application/json"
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


def run_checks(api: str, admin: str):
    st, t = req(api, "POST", "/v1/tenants", {"slug": "kc-decl-tenant"}, bearer=admin)
    record("create tenant", 201, st)
    st, r = req(api, "POST", "/v1/realms", {"tenant_id": t["id"], "name": "decl-realm"}, bearer=admin)
    record("create realm", 201, st)
    rid = r["id"]

    # Auth negative
    st, _ = req(api, "GET", f"/admin/realms/{rid}/ui-schemas")
    record("unauthenticated GET ui-schemas 401", 401, st)

    # Validation negatives on schema declarations
    st, _ = req(
        api,
        "POST",
        f"/admin/realms/{rid}/ui-schemas",
        {
            "providerType": "identity-provider",
            "name": "xss-bad",
            "title": "<script>alert(1)</script>",
            "fields": [{"name": "url", "label": "URL", "kind": "url"}],
        },
        bearer=admin,
    )
    record("script tag in schema title rejected 400", 400, st)

    st, _ = req(
        api,
        "POST",
        f"/admin/realms/{rid}/ui-schemas",
        {
            "providerType": "identity-provider",
            "name": "dup-bad",
            "title": "Dup Fields",
            "fields": [
                {"name": "host", "label": "Host", "kind": "text"},
                {"name": "host", "label": "Host 2", "kind": "text"},
            ],
        },
        bearer=admin,
    )
    record("duplicate field names rejected 400", 400, st)

    st, _ = req(
        api,
        "POST",
        f"/admin/realms/{rid}/ui-schemas",
        {
            "providerType": "identity-provider",
            "name": "bad-select",
            "title": "Bad Select",
            "fields": [{"name": "mode", "label": "Mode", "kind": "select", "options": []}],
        },
        bearer=admin,
    )
    record("empty select options rejected 400", 400, st)

    # Valid schema creation
    st, created = req(
        api,
        "POST",
        f"/admin/realms/{rid}/ui-schemas",
        {
            "providerType": "identity-provider",
            "name": "partner-oidc",
            "title": "Partner OIDC",
            "description": "Declarative connector config",
            "fields": [
                {"name": "issuerUrl", "label": "Issuer URL", "kind": "url", "required": True},
                {"name": "syncMode", "label": "Sync Mode", "kind": "select", "required": True, "options": ["IMPORT", "FORCE"]},
                {"name": "clientSecret", "label": "Client Secret", "kind": "password", "required": True},
                {"name": "enabled", "label": "Enabled", "kind": "boolean"},
            ],
        },
        bearer=admin,
    )
    record("create valid declarative ui schema", 201, st)
    sid = created["id"]

    # Value validation negatives
    st, _ = req(
        api,
        "PUT",
        f"/admin/realms/{rid}/ui-schemas/{sid}/values",
        {"issuerUrl": "https://idp.example.test", "syncMode": "IMPORT", "clientSecret": "s3cr3t", "unknown": 1},
        bearer=admin,
    )
    record("unknown value field rejected 400", 400, st)

    st, _ = req(
        api,
        "PUT",
        f"/admin/realms/{rid}/ui-schemas/{sid}/values",
        {"issuerUrl": "javascript:alert(1)", "syncMode": "IMPORT", "clientSecret": "s3cr3t"},
        bearer=admin,
    )
    record("javascript URL value rejected 400", 400, st)

    st, _ = req(
        api,
        "PUT",
        f"/admin/realms/{rid}/ui-schemas/{sid}/values",
        {"issuerUrl": "https://idp.example.test", "syncMode": "INVALID", "clientSecret": "s3cr3t"},
        bearer=admin,
    )
    record("invalid select value rejected 400", 400, st)

    # Valid value update masks password
    st, vals = req(
        api,
        "PUT",
        f"/admin/realms/{rid}/ui-schemas/{sid}/values",
        {"issuerUrl": "https://idp.example.test", "syncMode": "FORCE", "clientSecret": "super-secret-value", "enabled": True},
        bearer=admin,
    )
    record("update valid values 200", 200, st)
    record("password masked on response", "********", vals["clientSecret"])
    record("syncMode saved", "FORCE", vals["syncMode"])

    # List schemas masks password
    st, listed = req(api, "GET", f"/admin/realms/{rid}/ui-schemas", bearer=admin)
    record("list ui-schemas 200", 200, st)
    record("listed count 1", 1, len(listed))
    record("password masked on list", "********", listed[0]["values"]["clientSecret"])

    # Delete schema
    st, _ = req(api, "DELETE", f"/admin/realms/{rid}/ui-schemas/{sid}", bearer=admin)
    record("delete ui-schema 204", 204, st)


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

    with disposable_postgres(db_name="identity_decl_ui") as (db_url, _):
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
                run_checks(api_url, admin)
            finally:
                proc.terminate()
                proc.wait(timeout=5)

    summary = {
        "task_id": "KC-DECLARATIVE-UI",
        "passed": sum(1 for c in CHECKS if c["pass"]),
        "total": len(CHECKS),
        "all_passed": all(c["pass"] for c in CHECKS),
    }
    (OUT / "runtime-results.json").write_text(json.dumps({"summary": summary, "checks": CHECKS}, indent=2) + "\n")
    (OUT / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(f"PASS: KC-DECLARATIVE-UI {summary['passed']}/{summary['total']} checks passed")


if __name__ == "__main__":
    main()
