#!/usr/bin/env python3
"""Smoke test for the 2-node Docker Compose stack (`docker-compose.2node.yml`).

Verifies:
1. Node 1 (127.0.0.1:8081), Node 2 (127.0.0.1:8082), and Load Balancer (127.0.0.1:8080) are healthy.
2. Nginx load balancer distributes requests across both Docker API upstreams.
3. Session created on Node 1 authenticates on Node 2, and revocation on Node 2 takes effect on Node 1.
"""
import json
import os
from pathlib import Path
import secrets
import sys
import time
import urllib.error
import urllib.request
import uuid

ROOT = Path(__file__).resolve().parents[1]
LB = os.environ.get("LB_URL", "http://127.0.0.1:8080")
NODE1 = os.environ.get("NODE1_URL", "http://127.0.0.1:8081")
NODE2 = os.environ.get("NODE2_URL", "http://127.0.0.1:8082")


def load_admin_token() -> str:
    if os.environ.get("ADMIN_API_TOKEN"):
        return os.environ["ADMIN_API_TOKEN"]
    for line in (ROOT / ".env").read_text().splitlines():
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            if k == "ADMIN_API_TOKEN":
                return v
    raise RuntimeError("ADMIN_API_TOKEN not set in environment or .env")


def call(base: str, method: str, path: str, body=None, bearer=None):
    hdrs = {"Accept": "application/json"}
    if bearer:
        hdrs["Authorization"] = f"Bearer {bearer}"
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        hdrs["Content-Type"] = "application/json"
    req = urllib.request.Request(f"{base}{path}", data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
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


def wait_healthy(label: str, url: str, timeout: int = 45):
    deadline = time.time() + timeout
    last_err = ""
    while time.time() < deadline:
        try:
            st, body, _ = call(url, "GET", "/health")
            if st == 200 and body == "ok":
                return
            last_err = f"HTTP {st} {body!r}"
        except OSError as e:
            last_err = str(e)
        time.sleep(1)
    print(
        f"ERROR: {label} ({url}/health) unreachable after {timeout}s ({last_err}). "
        "Ensure Docker Desktop is running and the 2-node stack is up.",
        file=sys.stderr,
    )
    sys.exit(1)


def main():
    admin = load_admin_token()

    # 1. Health on Node 1, Node 2, and Load Balancer.
    for label, url in [("node1", NODE1), ("node2", NODE2), ("lb", LB)]:
        wait_healthy(label, url)

    # 2. Load balancer hits both upstreams.
    seen_upstreams = set()
    for _ in range(8):
        st, _, hdrs = call(LB, "GET", "/health")
        assert st == 200
        upstream = hdrs.get("X-Identity-Upstream")
        if upstream:
            seen_upstreams.add(upstream)
    assert len(seen_upstreams) >= 2, f"expected 2 upstreams behind LB, saw {seen_upstreams!r}"

    # 3. Cross-node session consistency (write on Node 1 -> read on Node 2 -> revoke on Node 2 -> denied on Node 1).
    slug = f"two-node-{uuid.uuid4().hex[:8]}"
    st, tenant, _ = call(NODE1, "POST", "/v1/tenants", {"slug": slug}, bearer=admin)
    assert st == 201, f"create tenant failed: {st} {tenant}"
    tenant_id = tenant["id"]

    st, realm, _ = call(NODE1, "POST", "/v1/realms", {"tenant_id": tenant_id, "name": "ha-dev"}, bearer=admin)
    assert st == 201, f"create realm failed: {st} {realm}"
    realm_id = realm["id"]

    st, user, _ = call(
        NODE1,
        "POST",
        "/v1/users",
        {"tenant_id": tenant_id, "realm_id": realm_id, "username": "ha-user"},
        bearer=admin,
    )
    assert st == 201, f"create user failed: {st} {user}"
    user_id = user["id"]

    password = f"HaTest-{secrets.token_urlsafe(12)}!"
    st, _, _ = call(
        NODE1,
        "POST",
        "/v1/credentials/password",
        {"tenant_id": tenant_id, "user_id": user_id, "password": password},
        bearer=admin,
    )
    assert st == 204, f"set password failed: {st}"

    st, login_resp, _ = call(
        NODE1,
        "POST",
        "/v1/login",
        {"tenant_id": tenant_id, "realm_id": realm_id, "username": "ha-user", "password": password},
    )
    assert st == 200, f"login on node1 failed: {st} {login_resp}"
    session_token = login_resp["access_token"]

    st, me2, _ = call(NODE2, "GET", "/v1/me", bearer=session_token)
    assert st == 200 and me2["user_id"] == user_id, f"node2 /v1/me failed: {st} {me2}"

    st, _, _ = call(NODE2, "POST", "/v1/logout", bearer=session_token)
    assert st == 204, f"node2 logout failed: {st}"

    st, _, _ = call(NODE1, "GET", "/v1/me", bearer=session_token)
    assert st == 401, f"expected 401 on node1 after node2 logout, got {st}"

    print(
        f"PASS: 2-node Docker test succeeded (LB upstreams={sorted(seen_upstreams)}, "
        "cross-node session read & revocation verified)"
    )


if __name__ == "__main__":
    main()
