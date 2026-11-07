# Implementation iteration 3

Implemented source for realm creation, HTTPS-only OAuth client metadata registry,
Argon2id password storage, session revocation on password reset, opaque 1-hour
server-side sessions, login, logout, /me and basic audit recording.

**Not OAuth/OIDC:** Login returns an opaque application session token, not an
OAuth access token. Do not use it with third-party clients. Not production safe:
missing authentication rate limiting, account lockout, CSRF/browser flow,
email verification, federated login, MFA, OAuth consent/PKCE/JWKS/token flows,
tenant-scoped admin permissions, and integrated security testing.

Validation: `cargo fmt --all --check && cargo check --workspace && cargo test --workspace`
was not executable in this environment without Rust.
