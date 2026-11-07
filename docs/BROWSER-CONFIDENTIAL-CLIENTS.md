# Iteration 7: browser authentication, consent, confidential clients

## New functionality
- `/browser/login` GET/POST renders a login form and establishes an HttpOnly, SameSite=Lax browser cookie, normally Secure.
- `/browser/consent` GET/POST displays requested scope and records a one-time-CSRF-protected grant. Denial is displayed locally (a standardized `access_denied` OAuth redirect remains to be implemented).
- Realm-scoped `/auth` redirects unauthenticated browsers to login and authenticated users without a prior exact-scope grant to consent; pre-approved grants continue the PKCE code flow.
- `POST /v1/clients` accepts `"confidential":true` and returns a one-time generated secret. Secrets are Argon2id-hashed in PostgreSQL. Default remains public PKCE.
- `/token` and `/revoke` accept confidential client authentication using `Authorization: Basic ...` or `client_secret` in the form body (not both). Secret comparison uses Argon2 verification.
- `0006_browser_consent_clients.sql` adds confidential client and consent schema.

## Environment
Set `BROWSER_ORIGIN` to the browser-accessible exact scheme+host+port (e.g. `http://localhost:8080`). In production use HTTPS, keep `ALLOW_INSECURE_BROWSER_COOKIES` unset, run behind TLS terminator, and validate forwarded headers at the reverse proxy.
For localhost HTTP development only: `ALLOW_INSECURE_BROWSER_COOKIES=true`.

## Example confidential client
Admin API call: `POST /v1/clients` body: `{"realm_id":"<uuid>","client_id":"web-app","redirect_uris":["https://app.example/callback"],"confidential":true}`. Save returned secret securely; it cannot be recovered later.

## Known security / interoperability gaps
**NOT PRODUCTION READY**. Rust compilation and integration tests were not possible in the authoring environment. The existing issuer configuration, older endpoints, tokens, session implementation, user/password lifecycle, deployment and password rate limits must be audited. Login UI lacks comprehensive CSP/frame protections, login-attempt throttling, and login CSRF token (uses strict Origin checking). Consent denial needs standards-compliant error redirection. Session cookies may need a safer host-only `__Host-` prefix and session binding/rotation. Consent scope canonicalization, `prompt`, `max_age`, `login_hint`, `acr_values`, token endpoint client policy, error payloads, browser UI and formal certification remain incomplete. Review exact client authentication and redirect URI behavior against OAuth/OIDC test suites before exposing publicly.
