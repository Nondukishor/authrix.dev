#!/usr/bin/env python3
"""KC-DOCKER runtime regression suite (disposable local PG 17 + live identity-api).

Verifies Docker Registry v2 token protocol `/realms/{realm_id}/protocol/docker-v2/auth`:
- Unauthenticated -> 401 with `WWW-Authenticate: Basic realm="docker-v2"`
- Wrong password -> 401
- Disabled registry service -> 403 (disabled by default)
- Account mismatch -> 403
- `docker login` (no scope) -> 200 RS256 JWT with `access: []` verified against realm JWKS
- Scoped `repository:acme/api:pull` -> 200 RS256 JWT with `access: [{type, name, actions: ["pull"]}]`
- Non-publisher requesting `push` -> 403
- Publisher (`docker:push` permission) requesting `pull,push` -> 200 JWT with both actions
- Disallowed repository `secret/vault` -> 403
- Malformed scope -> 400.
"""
import base64
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

import jwt

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _local_pg import disposable_postgres

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "evidence/KC-DOCKER"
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


def req(api: str, method: str, path: str, body=None, bearer=None, basic=None):
    hdrs = {"Accept": "application/json"}
    if bearer:
        hdrs["Authorization"] = f"Bearer {bearer}"
    elif basic:
        token = base64.b64encode(f"{basic[0]}:{basic[1]}".encode()).decode()
        hdrs["Authorization"] = f"Basic {token}"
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
            return resp.status, parsed, resp.headers
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8")
        try:
            parsed = json.loads(raw) if raw else None
        except json.JSONDecodeError:
            parsed = raw
        return e.code, parsed, e.headers


def verify_jwt_with_jwks(token: str, jwks_doc: dict, expected_aud: str):
    hdr = jwt.get_unverified_header(token)
    key_dict = next(k for k in jwks_doc["keys"] if k["kid"] == hdr["kid"])
    pub_key = jwt.algorithms.RSAAlgorithm.from_jwk(json.dumps(key_dict))
    return jwt.decode(token, pub_key, algorithms=["RS256"], audience=expected_aud)


def run_checks(api: str, admin: str):
    st, t, _ = req(api, "POST", "/v1/tenants", {"slug": "kc-docker-tenant"}, bearer=admin)
    record("create tenant", 201, st)
    tid = t["id"]
    st, r, _ = req(api, "POST", "/v1/realms", {"tenant_id": tid, "name": "docker-realm"}, bearer=admin)
    record("create realm", 201, st)
    rid = r["id"]
    st, org, _ = req(api, "POST", "/v1/organizations", {"tenant_id": tid, "realm_id": rid, "name": "Org"}, bearer=admin)
    record("create org", 201, st)
    org_id = org["id"]

    # Create puller and publisher users + passwords via Admin API
    st, puller, _ = req(api, "POST", f"/admin/realms/{rid}/users", {"username": "puller", "enabled": True}, bearer=admin)
    record("create puller", 201, st)
    st, _, _ = req(api, "PUT", f"/admin/realms/{rid}/users/{puller['id']}/reset-password", {"type": "password", "value": "PullerPass123!@#", "temporary": False}, bearer=admin)
    record("set puller password", 204, st)

    st, pub, _ = req(api, "POST", f"/admin/realms/{rid}/users", {"username": "publisher", "enabled": True}, bearer=admin)
    record("create publisher", 201, st)
    st, _, _ = req(api, "PUT", f"/admin/realms/{rid}/users/{pub['id']}/reset-password", {"type": "password", "value": "PublisherPass123!@#", "temporary": False}, bearer=admin)
    record("set publisher password", 204, st)

    st, push_role, _ = req(api, "POST", "/v1/roles", {"tenant_id": tid, "realm_id": rid, "name": "docker-publisher", "permissions": ["docker:push"]}, bearer=admin)
    record("create docker-publisher role", 201, st)
    st, _, _ = req(api, "POST", "/v1/memberships", {"tenant_id": tid, "organization_id": org_id, "user_id": pub["id"]}, bearer=admin)
    record("add publisher membership", 201, st)
    st, _, _ = req(api, "POST", "/v1/role-assignments", {"tenant_id": tid, "organization_id": org_id, "user_id": pub["id"], "role_id": push_role["id"], "scope": "subtree"}, bearer=admin)
    record("assign docker-publisher role", 201, st)

    auth_base = f"/realms/{rid}/protocol/docker-v2/auth"

    # 1. Unauthenticated -> 401 with Basic challenge
    st, _, hdrs = req(api, "GET", f"{auth_base}?service=registry.example.test")
    record("unauthenticated 401", 401, st)
    record("WWW-Authenticate Basic header", True, "Basic" in (hdrs.get("WWW-Authenticate") or ""))

    # 2. Wrong password -> 401
    st, _, _ = req(api, "GET", f"{auth_base}?service=registry.example.test", basic=("puller", "WrongPass!"))
    record("wrong password 401", 401, st)

    # 3. Unregistered / disabled service -> 403
    st, _, _ = req(api, "GET", f"{auth_base}?service=registry.example.test", basic=("puller", "PullerPass123!@#"))
    record("unregistered service denied 403", 403, st)

    st, _, _ = req(
        api,
        "POST",
        f"/v1/realms/{rid}/docker-registries",
        {"service": "registry.example.test", "enabled": False, "allowed_repositories": ["acme/*"], "allowed_actions": ["pull", "push"]},
        bearer=admin,
    )
    record("register disabled docker registry", 201, st)
    st, _, _ = req(api, "GET", f"{auth_base}?service=registry.example.test", basic=("puller", "PullerPass123!@#"))
    record("disabled registry denied 403", 403, st)

    # Enable registry
    st, _, _ = req(
        api,
        "POST",
        f"/v1/realms/{rid}/docker-registries",
        {"service": "registry.example.test", "enabled": True, "allowed_repositories": ["acme/*"], "allowed_actions": ["pull", "push"], "token_ttl_seconds": 300},
        bearer=admin,
    )
    record("enable docker registry", 201, st)

    # 4. Account mismatch -> 403
    st, _, _ = req(api, "GET", f"{auth_base}?service=registry.example.test&account=someoneelse", basic=("puller", "PullerPass123!@#"))
    record("account mismatch 403", 403, st)

    # 5. docker login (no scope) -> 200 + RS256 JWT verified against realm JWKS
    st, login_tok, _ = req(api, "GET", f"{auth_base}?service=registry.example.test&account=puller", basic=("puller", "PullerPass123!@#"))
    record("docker login 200", 200, st)
    st, jwks_doc, _ = req(api, "GET", f"/realms/{rid}/protocol/openid-connect/certs")
    record("fetch realm JWKS", 200, st)
    claims = verify_jwt_with_jwks(login_tok["token"], jwks_doc, "registry.example.test")
    record("login jwt sub", "puller", claims["sub"])
    record("login jwt access empty", [], claims["access"])

    # 6. Scoped pull allowed
    q = urllib.parse.urlencode({"service": "registry.example.test", "scope": "repository:acme/api:pull"})
    st, pull_tok, _ = req(api, "GET", f"{auth_base}?{q}", basic=("puller", "PullerPass123!@#"))
    record("puller repository:acme/api:pull 200", 200, st)
    pclaims = verify_jwt_with_jwks(pull_tok["token"], jwks_doc, "registry.example.test")
    record("pull access claim", [{"type": "repository", "name": "acme/api", "actions": ["pull"]}], pclaims["access"])

    # 7. Non-publisher push denied -> 403
    q = urllib.parse.urlencode({"service": "registry.example.test", "scope": "repository:acme/api:pull,push"})
    st, _, _ = req(api, "GET", f"{auth_base}?{q}", basic=("puller", "PullerPass123!@#"))
    record("puller push denied 403", 403, st)

    # 8. Publisher pull,push allowed -> 200
    st, pub_tok, _ = req(api, "GET", f"{auth_base}?{q}", basic=("publisher", "PublisherPass123!@#"))
    record("publisher pull+push 200", 200, st)
    pub_claims = verify_jwt_with_jwks(pub_tok["token"], jwks_doc, "registry.example.test")
    record("publisher access claim", [{"type": "repository", "name": "acme/api", "actions": ["pull", "push"]}], pub_claims["access"])

    # 9. Disallowed repo -> 403
    q = urllib.parse.urlencode({"service": "registry.example.test", "scope": "repository:secret/vault:pull"})
    st, _, _ = req(api, "GET", f"{auth_base}?{q}", basic=("publisher", "PublisherPass123!@#"))
    record("disallowed repository 403", 403, st)

    # 10. Malformed scope -> 400
    q = urllib.parse.urlencode({"service": "registry.example.test", "scope": "not-a-valid-scope"})
    st, _, _ = req(api, "GET", f"{auth_base}?{q}", basic=("publisher", "PublisherPass123!@#"))
    record("malformed scope 400", 400, st)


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

    with disposable_postgres(db_name="identity_docker_v2") as (db_url, _):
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
                        st, _, _ = req(api_url, "GET", "/health")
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
        "task_id": "KC-DOCKER",
        "passed": sum(1 for c in CHECKS if c["pass"]),
        "total": len(CHECKS),
        "all_passed": all(c["pass"] for c in CHECKS),
    }
    (OUT / "runtime-results.json").write_text(json.dumps({"summary": summary, "checks": CHECKS}, indent=2) + "\n")
    (OUT / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(f"PASS: KC-DOCKER {summary['passed']}/{summary['total']} checks passed")


if __name__ == "__main__":
    main()
