# Iteration 8: TOTP, login throttling, session administration and passkey foundations

## Implemented in source

- TOTP setup/confirmation for authenticated users. Secrets encrypted under AES-256-GCM using `MFA_ENCRYPTION_KEY_HEX` (64 hex characters). Key management and rotation must be provided by operations/KMS.
- RFC 4226 HOTP core with RFC 6238 30-second TOTP steps, ±1 step time tolerance, and monotonic replay counter.
- Browser and JSON password login return a short-lived challenge rather than a session for enabled TOTP accounts. Five failed TOTP attempts lock the challenge. Challenges stored hashed in PostgreSQL.
- Account-keyed login attempt throttling: five failures within fifteen minutes create a 15-minute block. Additional IP-based rate-limits are required at the reverse proxy.
- Browser MFA challenge cookie with HttpOnly, SameSite=Strict, Secure by default and short TTL.
- API to list, revoke individual, or revoke all sessions. Browser logout uses POST with origin validation.
- WebAuthn credential and challenge persistence schema only. **Passkey enrollment and authentication are NOT implemented**: do not directly insert credential records or count this as a functioning passkey system. Proper WebAuthn attestation/assertion checks, RP ID, origin, user verification, counters, and recovery are necessary.

## API

- `POST /v1/mfa/totp/setup` (bearer user session) returns one-time base32 TOTP seed; never log it.
- `POST /v1/mfa/totp/confirm` JSON `{ "code": "123456" }` (bearer user session) enables factor and invalidates all sessions.
- `POST /v1/login` returns `token_type=MFAChallenge` and a challenge as `access_token` when TOTP is enabled; call `POST /v1/mfa/totp/verify-login` with `{"challenge":"...","code":"..."}`. This prototype response is **not an OAuth token**.
- `GET /v1/sessions`, `DELETE /v1/sessions/{id}`, `POST /v1/sessions/revoke-all` require a user bearer session.
- `GET /browser/mfa`, `POST /browser/mfa`, `POST /browser/logout` use browser cookies and origin verification.

## Warning / unfinished security work

1. **Do not deploy publicly.** Rust compilation and E2E tests were not available in this execution environment.
2. Factor replacement and recovery require authenticated, independently reviewed account recovery; an admin recovery procedure is not yet designed.
3. The demo `/v1/login` response field `access_token` carries an MFA challenge for compatibility; a future breaking change should use a dedicated `challenge_token` type.
4. Existing admin-issued bearer sessions are not automatically MFA-enforced, and OAuth client credential grant policies are not hardened.
5. Session listing/revocation covers user sessions, not all OAuth token families. Global logout must also revoke OAuth grants.
6. Add secure cookie prefix, CSP, referrer policy, CSRF binding to login, device fingerprint telemetry and durable audit logging. Browser `SameSite=Lax` still needs comprehensive cross-site redirect tests.
7. Enforce TLS/HSTS, reverse-proxy forwarded-header policy, abuse prevention, secret rotation, and password-reset recovery tests.
8. Verify database migrations from an empty database and from the last release, run `cargo fmt`, `cargo check`, `cargo test` and integration/security tests.
