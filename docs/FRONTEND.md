# Next.js browser frontend

The browser frontend is two Next.js + Material UI apps in a pnpm/Turborepo monorepo:

- `apps/landing` (port 3001): public home, `/pricing` and `/docs`. It has no API access. Sign-in and signup links go to the dashboard origin.
- `apps/dashboard` (port 3000): hosted sign-in pages, owner signup, workspace chooser, the owner dashboard and account/admin consoles. Its `proxy.ts` forwards every non-page route to the Rust API, so it must share the browser/OIDC origin.

Both use `@identity/ui` (theme, tokens, shared components) and `@identity/i18n` (messages). Cross-app links come from `NEXT_PUBLIC_LANDING_URL` and `NEXT_PUBLIC_DASHBOARD_URL`; these are inlined at build time. The dashboard redirects `/` to `/workspaces` and `/plans` to the landing `/pricing`. The Rust service remains the source of truth for authentication, browser sessions, CSRF/origin validation, tenant isolation, and authorization.

## Local development

Run the complete local stack in Docker:

```sh
./scripts/run-identity-docker.sh
```

The script starts PostgreSQL, the Rust API, and both Next.js apps, then waits for their health checks. Open `http://localhost:3000` (dashboard) or `http://localhost:3001` (landing). The Next.js container connects to the API at `http://identity-saas:8080` on the private Compose network. The Rust API remains separately available at `http://127.0.0.1:8080` for local API development.

The local Compose configuration accepts browser POSTs from the exact `BROWSER_ORIGIN` and the explicitly configured comma-separated `BROWSER_ORIGINS`. The ignored local `.env` includes `http://127.0.0.1:3000` as an additional origin, so either documented loopback hostname works. Keep these origins exact and configure only trusted HTTPS origins outside local development.

The public SaaS flow is landing `/` → landing `/pricing` → dashboard `/signup/owner` → email verification → buyer sign-in → `/workspaces` → selected `/dashboard?realm=<realm-id>`. Owner signup calls the same-origin Rust API `POST /v1/public/onboarding`; it never receives or sends the operator bearer credential. The API provisions the tenant, primary realm, root organization, owner account, scoped owner role, and package-interest record in one database transaction. The realm requires verified email before its administration APIs are usable. SMTP must be configured; signup fails closed when it is unavailable.

The owner dashboard fetches organization scope, nested organizations, users, subscription summary, application registration, and lifecycle data from same-origin, session-protected APIs. Authentication policy, role choices, tenant-wide security policy, branding, and activity also load from APIs when those sections are opened. Security controls for password minimum length, session lifetime, and account-based lockout are validated and enforced by the Rust API; updates are audited. Unsupported breach screening, bot challenges, per-IP/global rate limiting, anomaly detection, and configurable OAuth access-token lifetime are explicitly unavailable. API authorization remains authoritative; unauthenticated owners are sent to realm-specific sign-in, and users without an administrative grant see an access error. Plan names/features are examples: a selected package is stored as a request only; pricing, billing, and plan entitlements are not configured.

The public home and plans pages describe the current buyer path: select a draft tier, register a workspace, verify its email, create an OAuth application, and use the dashboard to manage applications, organizations, users, and roles. Tier MAU values are planning targets only. Paddle was selected for the future checkout integration, but transaction checkout, paid activation, and paid feature gates are not connected. Confidential OAuth application secrets are shown once at creation/rotation and used only on the server during OAuth authorization-code exchange. Access tokens are issued after user authentication; plan selection does not issue tokens. The client-credentials grant for machine-to-machine API calls is not enabled.

Sign-in activity records the user-agent supplied by the browser and derives a readable browser/device label in the dashboard. Client IP is recorded only when `TRUSTED_CLIENT_IP_HEADER` names a header that the trusted ingress overwrites with a single client IP; arbitrary `X-Forwarded-For` values are ignored. Leave this unset when the deployment has no trusted proxy contract. Older events without these audit fields display that the data was not recorded.

The current buyer dashboard is the API-backed workspace at `/dashboard?realm=<realm-id>`: it loads authorized workspace, subscription, application, authentication, and branding data from the Rust APIs through the same-origin proxy. The static dashboard illustration on the public homepage is a design preview with sample metrics; it is not the signed-in workspace or live tenant data.

The public endpoint rate-limits each email fingerprint to five signup attempts per hour. This is a baseline abuse control, not a substitute for deployment-level network/WAF rate limiting and monitoring. SMTP can use Mailtrap by setting `MAILTRAP_TOKEN` in the ignored `.env`; Docker Compose defaults `SMTP_FROM` to `hello@labonyadhara.com`, which can be overridden in `.env`. Mailtrap's sending domain/address must be verified before delivery will succeed. The API uses `api` as the SMTP username and requires STARTTLS to `live.smtp.mailtrap.io:587`. Never print or commit the token.

For frontend-only development outside Docker, run the Rust API on `127.0.0.1:8080`, then start both apps from the repository root:

```sh
pnpm install
IDENTITY_API_ORIGIN=http://127.0.0.1:8080 pnpm turbo run dev --filter=./apps/*
```

For local Docker development, `BROWSER_ORIGIN` and `WEBAUTHN_ORIGIN` default to `http://localhost:3000`, with `WEBAUTHN_RP_ID=localhost`; their hostname and port must match the browser URL exactly. `OIDC_ISSUER_BASE` is separate and must remain a canonical HTTPS URL as required by the Rust API. For a hosted deployment, configure the browser origin, WebAuthn origin, and OIDC issuer consistently with the public HTTPS origin and reverse proxy. Do not send the bootstrap admin credential to Next.js or browser code.

The production frontend must be served at the canonical browser/OIDC issuer origin and reverse-proxy non-UI routes to the Rust API. Set `IDENTITY_API_ORIGIN` to a trusted internal API origin. The proxy rejects API origins containing credentials, a path, a query, or a fragment. The helper script's HTTP origins and insecure loopback cookies are for local development only.

## Staying signed in

The browser session is an HttpOnly `identity_session` cookie that the dashboard never reads. The server enforces two windows:

- **Access window:** the tenant's session lifetime (default 60 minutes). An API call after it closes returns 401.
- **Refresh window:** 7 days from sign-in. Until then, `POST /browser/session/refresh` (same-origin only) replaces the cookie with a new value and reopens the access window.

`apps/dashboard/lib/session-fetch.ts` calls refresh once when an API call returns 401 and retries it. Concurrent 401s share one refresh. If refresh returns 401, the user signs in again. That happens on logout, after a password change or user disable, past the 7-day cap, or when a replaced cookie is presented again. That last case revokes the whole session, because the cookie was copied.

The cookie rotates, but the internal session key (`user_sessions.token_hash`) does not, so OAuth grants, CSRF, step-up and federated logout stay bound to the session. A replaced cookie still works for 30 seconds so in-flight requests do not fail. Tests: `scripts/session_refresh_regression.py` (`runtime_regression.py --session`).

## Migrated screens

Next.js currently renders the account and organization-administration consoles, sign-in, realm-scoped user self-sign-up, password recovery, email verification, MFA challenge, passkey enrollment, the public SaaS landing/plans/owner-signup flow, the API-backed owner dashboard, and the operator tenant-setup guide. The operator guide remains for trusted operator tasks and does not expose the operator credential. Console JSON calls use same-origin requests through `/api-backend/*`; Rust continues to make every session and permission decision.

OAuth consent, required-action, first-broker-login, device/CIBA approval, and RP-initiated logout pages still use their Rust-rendered screens. They are intentionally not proxied to a new UI until equivalent session-bound state and CSRF behavior can be exposed and tested. This is a staged migration, not a claim that every browser screen has moved.

## Validation

```sh
pnpm turbo run lint typecheck build --filter=./apps/* --filter=./packages/*
pnpm --filter @identity/landing test:e2e
pnpm --filter @identity/dashboard test:e2e
pnpm test:console
```

To run dashboard Playwright tests against the current source without reusing a frontend already bound to port 3000 (for example the Docker container), set `WEB_TEST_PORT`, for example `WEB_TEST_PORT=3101 pnpm --filter @identity/dashboard test:e2e`. The landing suite uses `LANDING_TEST_PORT` the same way.
