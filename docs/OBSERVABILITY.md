# Observability & Monitoring Architecture

This document describes the free, open-source, self-hosted observability stack integrated into the Identity SaaS platform using Docker Compose.

---

## 1. Architecture Overview

```
                                      +------------------------------------+
                                      |          Grafana OSS               |
                                      |   (Dashboards, Alerts & Correl.)   |
                                      |        http://localhost:3002       |
                                      +---+--------------------+-------+---+
                                          |                    |       |
                         PromQL / Metrics |       LogQL / Logs |       | Tempo / Traces
                                          v                    v       v
                                    +------------+      +------------+ +------------+
                                    | Prometheus |      | Grafana    | | Grafana    |
                                    |   v3.2.1   |      | Loki 3.4.2 | | Tempo 2.7.1|
                                    +-----+------+      +-----+------+ +-----+------+
                                          ^                   ^              ^
                                          | Scrape            | OTLP HTTP    | OTLP gRPC
                                          |                   +-------+------+
                                          |                           |
                                          |                 +---------+---------+
                                          |                 | OpenTelemetry     |
                                          |                 | Collector Contrib |
                                          |                 |      0.120.0      |
                                          |                 +---------+---------+
                                          |                           ^
                                          |                           | OTLP Traces & Logs
                                          +---------------------+     | (HTTP 4318 / gRPC 4317)
                                                                |     |
                 +-------------------+--------------------+-----+-----+---------------------+
                 |                   |                    |                                 |
                 v                   v                    v                                 v
        +-----------------+ +-----------------+ +-------------------+             +-------------------+
        |  Node Exporter  | |    cAdvisor     | |   Identity SaaS   |             |   Next.js Apps    |
        |     v1.9.0      | |     v0.51.0     | |   (identity-api)  |             | (Dashboard/Landing|
        |  (Host/VM Stats)| |(Container Stats)| |(Tracing, Logs,    |             |  HTTP Ingress)    |
        +-----------------+ +-----------------+ |  /v1/ops/metrics)              +-------------------+
                                                +-------------------+
```

---

## 2. Integrated Tool Suite

| Tool | Version | Role | Host Port | Internal Endpoint |
|---|---|---|---|---|
| **Grafana OSS** | `11.5.0` | Visualization, correlation, alerting | `127.0.0.1:3002` | `grafana:3000` |
| **Prometheus** | `v3.2.1` | Time-series metrics collection & storage | `127.0.0.1:9090` | `prometheus:9090` |
| **Grafana Loki** | `3.4.2` | Centralized structured log store | `127.0.0.1:3100` | `loki:3100` |
| **Grafana Tempo** | `2.7.1` | Distributed tracing backend | `127.0.0.1:3200` | `tempo:3200` |
| **OpenTelemetry Collector** | `0.120.0` | Telemetry pipeline, routing & OTLP processor | `127.0.0.1:4317` (gRPC)<br>`127.0.0.1:4318` (HTTP)<br>`127.0.0.1:8889` (Prometheus) | `otel-collector:4317`<br>`otel-collector:4318`<br>`otel-collector:8889` |
| **Node Exporter** | `v1.9.0` | Host/VM hardware and OS metrics | `127.0.0.1:9100` | `node-exporter:9100` |
| **cAdvisor** | `v0.51.0` | Container resource usage and performance | `127.0.0.1:8088` | `cadvisor:8080` |

All images are pinned to stable, mutually compatible versions supporting both `linux/amd64` and `linux/arm64` (Apple Silicon).

---

## 3. Network and Port Conflict Isolation

To preserve existing functionality and avoid conflicts:
- **Port 3000** is retained exclusively for the Next.js **Dashboard** (`apps/dashboard`). Grafana is assigned host port **3002** (`127.0.0.1:3002:3000`).
- **Port 8080** is retained exclusively for the **Identity SaaS API** (`identity-saas`). cAdvisor is assigned host port **8088** (`127.0.0.1:8088:8080`).
- All monitoring ports are bound strictly to loopback (`127.0.0.1`) on the host to prevent unintended external exposure.
- Persistent volumes are isolated: `prometheus-data`, `loki-data`, `tempo-data`, and `grafana-data`.

---

## 4. Backend OpenTelemetry Instrumentation

The Rust backend (`crates/identity-api`) is instrumented via `telemetry.rs` and `operations.rs`.

### 4.1 Distributed Tracing & W3C Trace Context
- Inbound requests are checked for standard W3C `traceparent` headers (`00-{trace_id}-{span_id}-{flags}`).
- If missing or invalid (only lowercase hex IDs and flags are accepted), a new cryptographic trace ID (16 bytes / 32 hex chars) and span ID (8 bytes / 16 hex chars) are generated. An invalid header is never echoed.
- A valid incoming header's sampled flag decides whether the request span is exported.
- The `traceparent` header is returned in HTTP responses alongside the existing `x-request-id` header.
- Sampling is controlled via `OTEL_SAMPLING_RATIO` (default `1.0` in local development).
- An asynchronous background worker batches completed spans and exports them via OTLP HTTP JSON (`/v1/traces`) with non-blocking fail-soft behavior. Export runs only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set (Compose sets it to the collector); otherwise no span leaves the process.
- Span names and attributes use the route template, never concrete path values or query strings.
- Verified by `scripts/runtime_regression.py --telemetry` against a local OTLP receiver (`evidence/OBS-OTEL/checks.json`).

### Mapped Diagnostic Context (Keycloak `log-mdc-enabled` / `log-mdc-keys`)

- Off by default. `LOG_MDC_ENABLED=true` adds an `mdc` object to each `http.request` log line with the identifiers known for that request.
- `LOG_MDC_KEYS` is a comma-separated subset of `tenantId`, `realmId`, `clientId`, `userId`, `sessionId` (default `realmId,clientId,userId,sessionId`). Any other key stops the server at startup.
- Values are opaque identifiers only: the realm id from the matched route (only when it parses as an id), the public OAuth `client_id` once the client is found, and the tenant, user and `user_sessions` row ids once a browser or bearer session is resolved. Session tokens, token hashes, secrets, emails and names are never written.
- `userId` is the signed-in actor, not the user an admin route acts on.
- Verified by `scripts/log_mdc_regression.py` (`evidence/KC-LOG-MDC/`).

### 4.2 Low-Cardinality Prometheus Metrics
Metrics are recorded in memory and rendered only on `/v1/ops/metrics`, which requires the operator bearer. Prometheus reads that token from the `admin_api_token` Compose secret. There is no unauthenticated `/metrics` endpoint.

**Metric Catalog:**
- **HTTP Request Metrics:**
  - `identity_http_requests_total{class}`: Completed requests by status class (`success`, `denied`, `failed`, `other`).
  - `identity_http_requests_by_route_total{method, route, status_code}`: Request counts by low-cardinality route template and status.
  - `identity_http_duration_seconds_bucket{le}`: Standard Prometheus latency histogram buckets (`[0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0]`).
  - `identity_http_duration_seconds_sum`, `identity_http_duration_seconds_count`: Total duration and count.
  - `identity_process_uptime_seconds`: Service uptime gauge.
- **Authentication Metrics:**
  - `identity_auth_requests_total{flow, status}`: Logins by flow (`password`, `webauthn`, `totp`, `email_mfa`, `passwordless`, `kerberos`, `federated`) and status (`success`, `failure`, `denied`).
  - `identity_auth_duration_seconds_sum{flow}`, `identity_auth_duration_seconds_count{flow}`: Login duration metrics.
  - `identity_mfa_attempts_total{method, status}`: MFA verification attempts (`totp`, `webauthn`, `email`).
- **OAuth & OIDC Metrics:**
  - `identity_oauth_requests_total{endpoint, status}`: Requests by endpoint (`authorize`, `token`, `par`, `revoke`, `introspect`).
  - `identity_oauth_errors_total{endpoint, error_code}`: Protocol errors by category (`invalid_request`, `invalid_grant`, `pkce_verification_failed`, etc.).
  - `identity_pkce_failures_total`: Dedicated counter for PKCE verification failures.
  - `identity_tokens_issued_total{token_type}`: Tokens issued (`access_token`, `refresh_token`, `id_token`).
  - `identity_tokens_refreshed_total{status}`: Token refreshes (`success`, `invalid_grant`, `expired`).
  - `identity_tokens_validated_total{status}`: Token validations (`valid`, `invalid`, `expired`, `revoked`).
- **Session & Infrastructure Metrics:**
  - `identity_active_sessions{status="active"}`: Active session count gauge.
  - `identity_session_events_total{event}`: Lifecycle events (`created`, `refreshed`, `revoked`, `expired`).
  - `identity_rate_limit_violations_total{endpoint}`: Throttling and rate limit violations.
  - `identity_db_queries_total{operation, status}`: Database queries and execution status.
  - `identity_db_duration_seconds_sum`, `identity_db_duration_seconds_count`: Database query latency.
  - `identity_db_errors_total{operation}`: Database errors by operation.
  - `identity_background_jobs_total{job, status}`: Background worker cycles (`hooks`, `streams`, `backchannel_logout`, `retention`).

**Label Cardinality Invariant:**
No user IDs, email addresses, IP addresses, tokens, authorization codes, or session IDs are ever used as metric labels.

### 4.3 Structured JSON Logging & Security Redaction
Application logs emitted to `stderr` conform to structured JSON:
```json
{
  "timestamp": "2026-11-13T12:00:00.123456Z",
  "level": "INFO",
  "service": "identity-api",
  "event": "http.request",
  "request_id": "8faa8ef5-dfaa-40fe-bd01-1b79f0def798",
  "trace_id": "4bf92f3577b34da6a3ce929d0e0e4736",
  "span_id": "00f067aa0ba902b7",
  "route": "/realms/{realm_id}/protocol/openid-connect/token",
  "method": "POST",
  "status": 200,
  "duration_us": 1250
}
```
**Log Redaction:**
The logger automatically masks any field matching `password`, `secret`, `token`, `otp`, `verifier`, `code`, `cookie`, `key`, `jwt`, or `cert` with `[REDACTED]`.

---

## 5. Three-Pillar Correlation in Grafana

Grafana is provisioned with bi-directional data links connecting Metrics, Logs, and Traces:

1. **Metrics to Traces (Prometheus Exemplars):**
   - Prometheus is configured with `exemplarTraceIdDestinations` pointing to Tempo (`datasourceUid: tempo`).
   - Spikes in response latency or error rates in dashboard charts display clickable exemplar diamonds that jump directly to the offending trace in Tempo.

2. **Traces to Logs (Tempo to Loki):**
   - Tempo data source is configured with `tracesToLogsV2` linking to Loki (`datasourceUid: loki`).
   - Clicking "Logs for this span" inside any Tempo trace view automatically executes a LogQL query filtered by `service.name` and the current `trace_id`.

3. **Logs to Traces (Loki to Tempo):**
   - Loki data source is configured with `derivedFields` using regex `"(?:trace_id|traceId)":\s*"([a-f0-9]{32})"`.
   - Any log entry in Loki containing a `trace_id` displays a clickable button directly navigating to the trace in Tempo.

---

## 6. Pre-Provisioned Grafana Dashboards

Located in `observability/grafana/dashboards/`:

1. **Authentication Overview (`identity-auth-overview`):**
   - Total login attempts and success rate percentage gauge.
   - Failed logins (1h) and active session count.
   - Login rate by authentication flow (`password`, `webauthn`, `totp`, `federated`).
   - Authentication request latency percentiles (p50, p95, p99).
   - MFA attempts and outcome distribution.
   - Token issuance vs. refresh rate trends.

2. **OAuth 2.0 / OIDC Monitoring (`identity-oauth-oidc`):**
   - Authorize and Token endpoint request rates.
   - PKCE verification failure counts and historical spikes.
   - OAuth protocol errors categorized by RFC error code.
   - Token endpoint latency distribution.
   - Token validation outcomes (valid, expired, invalid).

3. **API Performance (`identity-api-perf`):**
   - Overall requests per second (RPS).
   - HTTP 5xx error rate percentage.
   - Average and p95/p99 request duration.
   - Requests per second broken down by route template.
   - Latency distribution across routes.
   - Database query volume, duration, and error counts.

4. **Infrastructure Monitoring (`identity-infrastructure`):**
   - Service availability status (Up/Down indicators for all targets).
   - Host/VM CPU and memory consumption (Node Exporter).
   - Container CPU utilization and memory working set (cAdvisor).
   - Container network receive/transmit throughput.
   - Host disk utilization and filesystem free space.

5. **Application Errors (`identity-app-errors`):**
   - 5xx server errors and 4xx client errors in the selected time window.
   - Database query errors and background job failure counters.
   - HTTP errors grouped by route and status code.
   - Embedded interactive Loki log explorer filtered for `ERROR` and `WARN` with clickable Tempo trace links.

---

## 7. Provisioned Alerts & Thresholds

Configured in `observability/prometheus/alert_rules.yml` and `observability/grafana/provisioning/alerting/alerts.yaml`:

| Alert Name | Condition | Severity | Description |
|---|---|---|---|
| `HighAuthFailureRate` | Failure rate > 15% for 2m | `warning` | Authentication failure rate exceeds 15% over 5m window. |
| `FailedLoginSpike` | Failed logins > 5/sec for 1m | `critical` | Potential brute-force or credential stuffing attack. |
| `HighApiErrorRate` | HTTP 5xx rate > 2% for 3m | `critical` | Server error rate exceeds 2% across API routes. |
| `SlowAuthEndpoints` | p95 latency > 2.0s for 3m | `warning` | Authentication endpoints experiencing elevated latency. |
| `ServiceDowntime` | Target `up == 0` for 1m | `critical` | Any monitored service target is unreachable. |
| `HighMemoryUsage` | Memory utilization > 85% for 5m | `warning` | Host/VM memory usage above 85%. |
| `HighCpuUsage` | CPU utilization > 85% for 5m | `warning` | Host/VM CPU usage above 85%. |
| `DatabaseErrorsDetected` | DB errors > 0 for 1m | `critical` | PostgreSQL queries or connection pool operations failing. |
| `IncreasedOAuthTokenErrors` | Token error rate > 1/s for 2m | `warning` | Elevated OAuth grant, token or DPoP error rate. |
| `PkceVerificationFailures` | Failures > 3 in 5m | `warning` | Possible client misconfiguration or interception attempt. |

---

## 8. Operating System & Hardware Considerations

### macOS / Apple Silicon (ARM64)
- All container images (`prom/prometheus`, `grafana/loki`, `grafana/tempo`, `otel/opentelemetry-collector-contrib`, `prom/node-exporter`, `gcr.io/cadvisor/cadvisor`, `grafana/grafana`) publish native multi-arch images (`linux/arm64` and `linux/amd64`).
- **Node Exporter and cAdvisor on macOS:** Docker Desktop on macOS runs containers inside a lightweight Linux hypervisor (Apple Virtualization Framework). Therefore, Node Exporter mounts (`/proc`, `/sys`, `/`) and cAdvisor report metrics for the **Linux virtual machine** that hosts Docker, rather than the macOS Darwin host itself. This is normal and expected for Docker Desktop on macOS.

### Production Linux Deployments
- In Linux production environments, Node Exporter and cAdvisor have direct access to host kernel interfaces, cgroups (`/sys/fs/cgroup`), and hardware devices.
- cAdvisor requires read-only mounts of `/sys`, `/var/run`, `/var/lib/docker/`, and `/dev/disk/` to read cgroup hierarchies and disk I/O metrics.

---

## 9. Operation Commands

### Starting the Stack
```bash
# Start the full stack (core application + observability)
docker compose up -d

# Explicitly using the observability profile
docker compose --profile observability up -d

# Start only core services without observability
docker compose up -d postgres identity-saas dashboard landing
```

### Inspecting Logs
```bash
# View OpenTelemetry Collector logs
docker compose logs -f otel-collector

# View Grafana logs
docker compose logs -f grafana

# View Prometheus target health
curl -s http://127.0.0.1:9090/-/healthy
```

### Stopping the Stack
```bash
# Stop all services
docker compose down

# Stop and reset all persistent storage (disposable reset)
docker compose down -v
```

---

## 10. Verification Checklist

1. **Grafana Console:** Navigate to `http://localhost:3002` (Login: `admin` / `${GRAFANA_ADMIN_PASSWORD}`).
2. **Data Sources:** Verify Prometheus, Loki, and Tempo show green checkmarks under Connections > Data Sources.
3. **Dashboards:** Open Dashboards > Identity Platform folder to view all 5 provisioned dashboards.
4. **Metrics Scrape:** Visit `http://localhost:9090/targets` to verify `identity-saas`, `otel-collector`, `node-exporter`, and `cadvisor` are in `UP` state.
5. **Traces:** In Tempo or Grafana Explore, run a trace search for service `identity-api` to inspect spans and click "Logs for this span".
