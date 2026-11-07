# Next.js browser frontend

The browser frontend uses Next.js, React, and Material UI in `web/`. A shared MUI theme provides the public and authentication screens; the buyer workspace dashboard uses a scoped dark analytics theme. The Rust service remains the source of truth for authentication, browser sessions, CSRF/origin validation, tenant isolation, and authorization.

## Local development

Run the complete local stack in Docker:

```sh
./scripts/run-identity-docker.sh
```

The script starts PostgreSQL, the Rust API, and Next.js, then waits for their health checks. Open `http://localhost:3000`. The Next.js container connects to the API at `http://identity-saas:8080` on the private Compose network. The Rust API remains separately available at `http://127.0.0.1:8080` for local API development.

The local Compose configuration accepts browser POSTs from the exact `BROWSER_ORIGIN` and the explicitly configured comma-separated `BROWSER_ORIGINS`. The ignored local `.env` includes `http://127.0.0.1:3000` as an additional origin, so either documented loopback hostname works. Keep these origins exact and configure only trusted HTTPS origins outside local development.

The public SaaS flow is `/` → `/plans` → `/signup/owner` → email verification → buyer sign-in → `/workspaces` → selected `/dashboard?realm=<realm-id>`. Owner signup calls the same-origin Rust API `POST /v1/public/onboarding`; it never receives or sends the operator bearer credential. The API provisions the tenant, primary realm, root organization, owner account, scoped owner role, and package-interest record in one database transaction. The realm requires verified email before its administration APIs are usable. SMTP must be configured; signup fails closed when it is unavailable.

The owner dashboard fetches organization scope, nested organizations, users, subscription summary, application registration, and lifecycle data from same-origin, session-protected APIs. Authentication policy, role choices, tenant-wide security policy, branding, and activity also load from APIs when those sections are opened. Security controls for password minimum length, session lifetime, and account-based lockout are validated and enforced by the Rust API; updates are audited. Unsupported breach screening, bot challenges, per-IP/global rate limiting, anomaly detection, and configurable OAuth access-token lifetime are explicitly unavailable. API authorization remains authoritative; unauthenticated owners are sent to realm-specific sign-in, and users without an administrative grant see an access error. Plan names/features are examples: a selected package is stored as a request only; pricing, billing, and plan entitlements are not configured.

The public home and plans pages describe the current buyer path: select a draft tier, register a workspace, verify its email, create an OAuth application, and use the dashboard to manage applications, organizations, users, and roles. Tier MAU values are planning targets only. Paddle was selected for the future checkout integration, but transaction checkout, paid activation, and paid feature gates are not connected. Confidential OAuth application secrets are shown once at creation/rotation and used only on the server during OAuth authorization-code exchange. Access tokens are issued after user authentication; plan selection does not issue tokens. The client-credentials grant for machine-to-machine API calls is not enabled.

Sign-in activity records the user-agent supplied by the browser and derives a readable browser/device label in the dashboard. Client IP is recorded only when `TRUSTED_CLIENT_IP_HEADER` names a header that the trusted ingress overwrites with a single client IP; arbitrary `X-Forwarded-For` values are ignored. Leave this unset when the deployment has no trusted proxy contract. Older events without these audit fields display that the data was not recorded.

The current buyer dashboard is the API-backed workspace at `/dashboard?realm=<realm-id>`: it loads authorized workspace, subscription, application, authentication, and branding data from the Rust APIs through the same-origin proxy. The static dashboard illustration on the public homepage is a design preview with sample metrics; it is not the signed-in workspace or live tenant data.

The public endpoint rate-limits each email fingerprint to five signup attempts per hour. This is a baseline abuse control, not a substitute for deployment-level network/WAF rate limiting and monitoring. SMTP can use Mailtrap by setting `MAILTRAP_TOKEN` in the ignored `.env`; Docker Compose defaults `SMTP_FROM` to `hello@labonyadhara.com`, which can be overridden in `.env`. Mailtrap's sending domain/address must be verified before delivery will succeed. The API uses `api` as the SMTP username and requires STARTTLS to `live.smtp.mailtrap.io:587`. Never print or commit the token.

For frontend-only development outside Docker, run the Rust API on `127.0.0.1:8080`, then start Next.js from the repository root:

```sh
IDENTITY_API_ORIGIN=http://127.0.0.1:8080 npm run dev:web
```

For local Docker development, `BROWSER_ORIGIN` and `WEBAUTHN_ORIGIN` default to `http://localhost:3000`, with `WEBAUTHN_RP_ID=localhost`; their hostname and port must match the browser URL exactly. `OIDC_ISSUER_BASE` is separate and must remain a canonical HTTPS URL as required by the Rust API. For a hosted deployment, configure the browser origin, WebAuthn origin, and OIDC issuer consistently with the public HTTPS origin and reverse proxy. Do not send the bootstrap admin credential to Next.js or browser code.

The production frontend must be served at the canonical browser/OIDC issuer origin and reverse-proxy non-UI routes to the Rust API. Set `IDENTITY_API_ORIGIN` to a trusted internal API origin. The proxy rejects API origins containing credentials, a path, a query, or a fragment. The helper script's HTTP origins and insecure loopback cookies are for local development only.

## Migrated screens

Next.js currently renders the account and organization-administration consoles, sign-in, realm-scoped user self-sign-up, password recovery, email verification, MFA challenge, passkey enrollment, the public SaaS landing/plans/owner-signup flow, the API-backed owner dashboard, and the operator tenant-setup guide. The operator guide remains for trusted operator tasks and does not expose the operator credential. Console JSON calls use same-origin requests through `/api-backend/*`; Rust continues to make every session and permission decision.

OAuth consent, required-action, first-broker-login, device/CIBA approval, and RP-initiated logout pages still use their Rust-rendered screens. They are intentionally not proxied to a new UI until equivalent session-bound state and CSRF behavior can be exposed and tested. This is a staged migration, not a claim that every browser screen has moved.

## Validation

```sh
npm run typecheck:web
npm run build:web
npm run test:web
npm test
```

To run Playwright against the current source without reusing a frontend already bound to port 3000, set `WEB_TEST_PORT`, for example `WEB_TEST_PORT=3101 npm run test:web`.
