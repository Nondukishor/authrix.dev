#!/usr/bin/env python3
"""OpenTelemetry trace export and user-event metrics.

Runs under `scripts/runtime_regression.py --telemetry`, which starts the API with
OTEL_EXPORTER_OTLP_ENDPOINT pointing at the OTLP/HTTP receiver this script serves on
OTEL_TEST_PORT. Writes evidence/OBS-OTEL/checks.json.
"""
import http.server
import json
import os
import re
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
API = os.environ["API_URL"]
ORIGIN = os.environ.get("BROWSER_ORIGIN", "http://localhost:8080")
ADMIN = {"Authorization": "Bearer " + os.environ["ADMIN_API_TOKEN"]}
CHECKS = []
SPANS = []


def check(label, ok, detail=""):
    CHECKS.append({"check": label, "pass": bool(ok)})
    assert ok, f"{label}: {detail}"[:600]


class Receiver(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))))
        if self.path == "/v1/traces":
            for rs in body.get("resourceSpans", []):
                resource = {a["key"]: a["value"].get("stringValue") for a in rs["resource"]["attributes"]}
                for ss in rs.get("scopeSpans", []):
                    for span in ss.get("spans", []):
                        SPANS.append({**span, "resource": resource})
        self.send_response(200)
        self.send_header("Content-Length", "2")
        self.end_headers()
        self.wfile.write(b"{}")

    def log_message(self, *_args):
        pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_args, **_kwargs):
        return None


HTTP = urllib.request.build_opener(NoRedirect)


def req(method, path, body=None, headers=None, form=False):
    headers = dict(headers or {})
    data = None
    if body is not None:
        headers["Content-Type"] = "application/x-www-form-urlencoded" if form else "application/json"
        data = (urllib.parse.urlencode(body) if form else json.dumps(body)).encode()
    try:
        resp = HTTP.open(urllib.request.Request(API + path, data=data, headers=headers, method=method), timeout=10)
    except urllib.error.HTTPError as e:
        resp = e
    raw = resp.read().decode()
    try:
        parsed = json.loads(raw)
    except ValueError:
        parsed = raw
    return resp.code, parsed, resp.headers


def metric(name, **labels):
    st, text, _ = req("GET", "/v1/ops/metrics", headers=ADMIN)
    assert st == 200
    want = ",".join(f'{k}="{v}"' for k, v in labels.items())
    m = re.search(rf"^{name}{{{re.escape(want)}}} (\d+)$", text, re.M)
    return int(m.group(1)) if m else 0


def spans_for(trace_id, timeout=6.0):
    end = time.time() + timeout
    while time.time() < end:
        found = [s for s in SPANS if s["traceId"] == trace_id]
        if found:
            return found
        time.sleep(0.2)
    return []


def main():
    server = http.server.ThreadingHTTPServer(("127.0.0.1", int(os.environ["OTEL_TEST_PORT"])), Receiver)
    threading.Thread(target=server.serve_forever, daemon=True).start()

    # Traces
    trace, parent = secrets.token_hex(16), secrets.token_hex(8)
    concrete = str(uuid.uuid4())
    st, _, h = req("GET", f"/realms/{concrete}/.well-known/openid-configuration?leakcheck=s3cr3t",
                   headers={"traceparent": f"00-{trace}-{parent}-01"})
    check("response continues the caller's trace", h.get("traceparent", "").startswith(f"00-{trace}-"), h.get("traceparent"))
    found = spans_for(trace)
    check("a sampled request is exported over OTLP/HTTP", len(found) == 1, found)
    span = found[0]
    check("span is a child of the caller's span", span.get("parentSpanId") == parent, span)
    check("span is named by route template", span["name"] == "HTTP GET /realms/{realm_id}/.well-known/openid-configuration",
          span["name"])
    flat = json.dumps(span)
    check("span carries no concrete path values or query strings", concrete not in flat and "s3cr3t" not in flat)
    check("resource names the service", span["resource"].get("service.name") == "identity-api", span["resource"])
    unsampled = secrets.token_hex(16)
    req("GET", "/health", headers={"traceparent": f"00-{unsampled}-{secrets.token_hex(8)}-00"})
    st, _, h = req("GET", "/health", headers={"traceparent": "00-" + "Z" * 32 + "-" + "a" * 16 + "-01"})
    check("an invalid traceparent is not echoed", "Z" * 8 not in h.get("traceparent", "")
          and re.fullmatch(r"00-[0-9a-f]{32}-[0-9a-f]{16}-0[01]", h.get("traceparent", "")), h.get("traceparent"))
    time.sleep(1.5)
    check("an unsampled request is not exported", not [s for s in SPANS if s["traceId"] == unsampled])

    # Metrics endpoint
    st, _, _ = req("GET", "/v1/ops/metrics")
    check("metrics require the operator bearer", st == 401, st)
    st, _, _ = req("GET", "/metrics")
    check("there is no unauthenticated metrics endpoint", st == 404, st)

    # User-event metrics
    st, tenant, _ = req("POST", "/v1/tenants", {"slug": "otel-" + uuid.uuid4().hex[:10]}, ADMIN)
    st, realm, _ = req("POST", "/v1/realms", {"tenant_id": tenant["id"], "name": "otel"}, ADMIN)
    st, user, _ = req("POST", "/v1/users", {"tenant_id": tenant["id"], "realm_id": realm["id"], "username": "otel-user"}, ADMIN)
    password = secrets.token_urlsafe(18)
    st, _, _ = req("POST", "/v1/credentials/password", {"tenant_id": tenant["id"], "user_id": user["id"], "password": password}, ADMIN)
    check("fixture user", st == 204, st)
    failures = metric("identity_auth_requests_total", flow="password", status="failure")
    st, _, _ = req("POST", "/browser/login", {"username": "otel-user", "password": "wrong-" + password,
                                              "return_to": f"/realms/{realm['id']}/console/account"},
                   {"Origin": ORIGIN}, form=True)
    check("browser sign-in failure is rejected", st == 401, st)
    check("browser sign-in failure is counted", metric("identity_auth_requests_total", flow="password", status="failure")
          == failures + 1)
    successes = metric("identity_auth_requests_total", flow="password", status="success")
    st, login, _ = req("POST", "/v1/login", {"tenant_id": tenant["id"], "realm_id": realm["id"],
                                             "username": "otel-user", "password": password})
    check("sign-in succeeds", st == 200, (st, login))
    check("sign-in success is counted", metric("identity_auth_requests_total", flow="password", status="success")
          == successes + 1)
    logouts = metric("identity_session_events_total", event="logout")
    st, _, _ = req("POST", "/v1/logout", headers={"Authorization": "Bearer " + login["access_token"]})
    check("logout succeeds", st == 204, st)
    check("logout is counted", metric("identity_session_events_total", event="logout") == logouts + 1)

    out = ROOT / "evidence" / "OBS-OTEL"
    out.mkdir(parents=True, exist_ok=True)
    (out / "checks.json").write_text(json.dumps({
        "command": "scripts/runtime_regression.py --telemetry",
        "receiver": "local OTLP/HTTP JSON receiver",
        "passed": all(c["pass"] for c in CHECKS),
        "checks": CHECKS,
    }, indent=2) + "\n")
    server.shutdown()
    print(f"PASS: {len(CHECKS)} telemetry checks")


if __name__ == "__main__":
    main()
