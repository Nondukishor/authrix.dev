## Iteration 15 — Provider registry and required-action administration

See [docs/ITERATION-15.md](docs/ITERATION-15.md). Implemented configuration/registry APIs **only**; external federation is not active, and required actions are not enforced. (Superseded: federation by FED-OIDC/LDAP-01/SAML-01..03, required-action enforcement by FLOWS-01, see [docs/AUTHENTICATION-FLOWS.md](docs/AUTHENTICATION-FLOWS.md).)

## Iteration 14 — Key Rotation and Token Introspection

See [docs/ITERATION-14-KEYS-INTROSPECTION.md](docs/ITERATION-14-KEYS-INTROSPECTION.md). Signing-key storage and introspection were added, pending Rust and database validation.

# Rust Identity SaaS (development foundation)

This project is a **partial Rust IAM implementation**, not a complete Keycloak replica.

### Added in this iteration
- Realm and client registry (metadata only, **not** an OAuth authorization server).
- Argon2id password hashing, opaque 1-hour sessions, login/logout/me routes.
- Revocation on password reset and basic audit events.

- PostgreSQL-backed tenant/org/user/membership/role/role assignment endpoints.
- Database migration and organization cycle checks.
- Authorization checks through recursive organization traversal.
- Mandatory bootstrap bearer token for ALL management endpoints.
- Fail-closed startup without database credentials and a long admin token.
- Loopback-only development API; Docker Compose PostgreSQL.

## Repository layout

This is a pnpm + Turborepo monorepo:

| Path | What it is |
|---|---|
| `backend/` | Rust Cargo workspace (`crates/identity-api`, `crates/identity-domain`) and SQL `migrations/` |
| `apps/landing` | Public Next.js site: home, `/pricing`, `/docs` (port 3001) |
| `apps/dashboard` | Signed-in Next.js console and hosted sign-in pages; proxies API routes to the backend (port 3000) |
| `packages/ui` | Shared Material UI theme, design tokens and components |
| `packages/i18n` | Shared next-intl messages (English, Bangla) and text helpers |
| `packages/eslint-config`, `packages/typescript-config` | Shared lint and TypeScript settings |
| `scripts/`, `e2e/`, `evidence/` | Regression harnesses, console e2e tests and verification evidence |

```sh
pnpm install
pnpm dev            # landing (:3001) + dashboard (:3000)
pnpm dev:backend    # Rust API via cargo run (needs the .env variables)
pnpm lint           # ESLint for apps/packages, rustfmt + clippy for backend
pnpm typecheck
pnpm build
```

Rust commands run from `backend/` (for example `cd backend && cargo test --workspace`).

On macOS, Cargo can pick Apple's GSS framework, which lacks symbols that `libgssapi` needs. Build against Homebrew's MIT Kerberos instead:

```sh
brew install krb5
export LIBGSSAPI_IMPL=mit LIBGSSAPI_PREFIX=/opt/homebrew/opt/krb5
cd backend && cargo build --workspace --locked
```

## Run locally

1. Install Docker and create `.env` with `POSTGRES_PASSWORD`, `ADMIN_API_TOKEN` (at least 32 characters), and 32-byte hexadecimal `OIDC_KEY_ENCRYPTION_KEY_HEX` and `MFA_ENCRYPTION_KEY_HEX` values.
2. Set `OIDC_ISSUER_BASE` in `.env` to the canonical HTTPS issuer URL required by the API. Start the full local stack with `./scripts/run-identity-docker.sh`; it starts PostgreSQL, the Rust API, and the Next.js dashboard and landing apps. The local browser and WebAuthn origins default to `http://localhost:3000`.
3. Open the dashboard at `http://localhost:3000` and the landing site at `http://localhost:3001`. Check frontend readiness with `docker compose ps` and API health with `curl --fail http://127.0.0.1:8080/health`. Open Grafana at `http://localhost:3002` (login: `admin` / `${GRAFANA_ADMIN_PASSWORD}`) to view pre-provisioned dashboards and telemetry.
4. Stop the services: `docker compose down` (this preserves the PostgreSQL and observability data volumes).

The Next.js container is served on `127.0.0.1:3000` and proxies browser/API requests to the Rust service over the private Compose network. The Rust API also listens on loopback inside its container; its bundled TCP proxy exposes it only on `127.0.0.1:8080` on the host. Browser POSTs are accepted only from the exact `BROWSER_ORIGIN`, plus any explicit comma-separated `BROWSER_ORIGINS` entries. The ignored local `.env` allows `http://localhost:3000` and `http://127.0.0.1:3000`; configure only trusted origins for hosted deployments. The helper script supplies local-only HTTP browser and WebAuthn origins. OIDC issuer configuration remains HTTPS-only; do not replace it with an HTTP local origin or use these HTTP origins for a public deployment. For local Rust development, start only PostgreSQL with `docker compose up -d postgres`, then run the checks and `cd backend && cargo run -p identity-api` after loading the required environment variables.

The Compose API uses the separate `identity_app` database so it does not migrate or overwrite an existing `identity` database in the persistent PostgreSQL volume. Compose creates `identity_app` idempotently after PostgreSQL becomes healthy, including when reusing an existing volume.

For signup verification and password-recovery email, set `MAILTRAP_TOKEN` in the local ignored `.env`. Docker Compose defaults `SMTP_FROM` to `hello@labonyadhara.com`; override it in `.env` if needed. The API uses Mailtrap SMTP (`live.smtp.mailtrap.io:587`, username `api`, required STARTTLS). Verify the sending domain/address in Mailtrap before expecting delivery. Keep the token private; do not put it in `SMTP_URL` or commit it.

### Observability & Monitoring Stack

A self-hosted observability stack is integrated into `docker-compose.yml` under the `observability` profile:
- **Grafana OSS** (`http://localhost:3002`, user `admin`): Pre-provisioned dashboards for Authentication Overview, OAuth 2.0 / OIDC Monitoring, API Performance, Infrastructure Monitoring, and Application Errors.
- **Prometheus** (`http://localhost:9090`): Scrapes API metrics (`/v1/ops/metrics`), OpenTelemetry Collector, cAdvisor, and Node Exporter.
- **Grafana Loki** (`http://localhost:3100`): Structured JSON application log aggregation with trace correlation.
- **Grafana Tempo** (`http://localhost:3200`): Distributed tracing backend receiving OTLP spans from the backend.
- **OpenTelemetry Collector** (`4317` gRPC / `4318` HTTP OTLP): Telemetry processing, batching, and routing.
- **Node Exporter & cAdvisor** (`9100` & `8088`): Host/VM and container performance monitoring.

To start with observability: `docker compose up -d` (enabled by default via `COMPOSE_PROFILES=observability` in `.env`). Full architecture, correlation details, and alert specifications: [`docs/OBSERVABILITY.md`](docs/OBSERVABILITY.md).

### Next.js browser UI

The frontend is same-origin with browser-facing identity routes and proxies API/protocol requests to Rust. Never expose the bootstrap admin token to browser code. Owner signup provisions a tenant/realm/root organization and owner account through `POST /v1/public/onboarding`, requires email verification, and rate-limits attempts. The dashboard reads only data authorized by the Rust organization APIs; application/client management and billing are not yet available to owners. Plan selection is recorded as interest and does not enforce entitlements. See [`docs/FRONTEND.md`](docs/FRONTEND.md) for scope, security boundaries, SMTP requirements, and validation commands.

Example: `curl -H "Authorization: Bearer $ADMIN_API_TOKEN" -H 'Content-Type: application/json' -d '{"slug":"example"}' http://127.0.0.1:8080/v1/tenants`

See `docs/SECURITY-STATUS.md` before deploying. THIS SERVER IS NOT SAFE FOR PUBLIC DEPLOYMENT.

## Reverse-skill
`bash scripts/install-reverse-skill.sh` (network required). The tool provides security-analysis workflows; it does not convert Keycloak Java code into Rust automatically.

## Iteration 4: OAuth 2.0 authorization code + PKCE

Added `migrations/0003_oauth.sql`, `crates/identity-api/src/oauth.rs`, and routes for `/oauth/authorize`, `/oauth/token`, and `/oauth/revoke`. See `docs/OAUTH-IMPLEMENTATION.md` for setup, example commands, and critical limitations. **Source has not been compiled or runtime-verified; not production ready.**


## Iteration 8 security extension
See `docs/MFA-SECURITY-ITERATION8.md` for TOTP MFA, login throttling, session APIs and clearly scoped passkey schema. This is not production-ready.

## Iteration 9 — WebAuthn passkeys

See `docs/PASSKEYS-ITERATION9.md` for registration and authentication endpoints, migration `0008_webauthn_passkeys.sql`, RP ID and origin configuration, and limitations.


## Iteration 11 — Authentication assurance

Server-owned AMR/ACR authentication contexts, `acr_values` and `max_age` enforcement, and ID-token claim propagation. See `docs/ITERATION-11-ASSURANCE.md` for limitations and testing.

## Iteration 12 — OAuth step-up and session-bound revocation

See `docs/ITERATION-12-STEPUP.md`. New migration `0010_stepup_session_binding.sql` attaches authorization codes and access/refresh tokens to their original authentication session; revoking that session revokes related OAuth grants. The browser now redirects insufficient level-2 requests to a TOTP step-up challenge, then resumes the original relative authorization request after verification. **This has not been compiled or database-tested.**

## Iteration 16: OIDC identity brokering
See `docs/ITERATION-16-FEDERATION.md`. External OIDC login and account linking source added; SAML/LDAP are not implemented. Not compiled or tested.

## Iteration 17 — SAML 2.0 SP work

See `docs/ITERATION-17-SAML.md`. Includes AuthnRequest/metadata and persistent relay transactions; SAML ACS fails closed pending verified XML signatures.


## Iteration 19: SAML signed requests and certificate rollover
See `docs/SAML-ITERATION19.md`. These changes are uncompiled and the remaining SAML features are not implemented.

## Iteration 20 — SAML certificate rollover

See `docs/SAML-ITERATION20.md` for source implementation and remaining protocol/security work.

## Iteration 21 — Encrypted SAML assertions

Source handling added. See `docs/SAML-ENCRYPTED-ASSERTIONS.md`. Requires `SAML_SP_DECRYPTION_KEY_PEM` and xmlsec1. Not compiled or security-tested; not production ready.


## Iteration 22: SAML SP-initiated Single Logout
See `docs/SAML-SLO-ITERATION22.md`; feature is source-only and **not verified**.
