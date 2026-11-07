# Iteration 11: authentication assurance

- Password sessions: `amr=["pwd"]`, `acr=urn:identity:loa:1`.
- Password + successfully verified TOTP: `amr=["pwd","otp"]`, `acr=urn:identity:loa:2`.
- Verified WebAuthn passkey: `amr=["hwk","user"]`, `acr=urn:identity:loa:2` (local application policy, **not** certification of phishing-resistant MFA or hardware-backed authentication). WebAuthn user verification flags and authenticator properties must be inspected before adopting a higher assurance claim.
- Authorization verifies `acr_values` (one supported value), enforces `max_age`, copies server-owned session assurance into the one-time authorization code, and signs both `amr` and `acr` into ID tokens.
- No automatic step-up journey is implemented. An insufficient session fails closed with `interaction_required`; stale authentication fails with `login_required`. Applications should initiate a fresh login; the browser authorization UX needs improved standards-compliant redirects.
- Refresh flow currently does not issue a new ID token, and access tokens remain opaque. Logout and session revocation do not yet revoke linked OAuth grants. Not production-ready.
- **Caution:** Existing sessions/codes are backfilled as password-only during migration, rather than promoted to stronger assurance.
- Validate with cargo fmt, cargo check, cargo test and PostgreSQL/browser integration testing locally.
