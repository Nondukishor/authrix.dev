# Iteration 10: Browser passkeys

Adds same-origin browser passkey registration and username-first passkey login, and issues HttpOnly cookie after verified assertion. Visit `/browser/passkeys` when logged in to enroll. Authorization redirects to `/browser/login?return_to=...` show a passkey option. Browser script uses native navigator.credentials API.

## Assurance not yet promoted to production
The user_sessions table does not presently persist an `amr` method, so ID tokens **do not yet assert** passkey assurance. Do not claim passkey-specific `amr` or `acr` until both session metadata and OAuth auth-code claims are end-to-end bound. Not production-ready. No WebAuthn integration tests were run.

## Security review required
- Existing username-first login reveals passkey existence; normalize error behavior and enforce IP/device rate limiting.
- Add CSP nonces or externalize the inline configuration script. Refactor any registration CSRF protections for production.
- Enrollment uses session cookie and `Origin` validation; audit HTTPS reverse-proxy origin configuration.
- Verify `webauthn-rs` serialized request / response shapes against a real browser and Rust compile.
- Confirm no login is possible using an unauthenticated browser registration request.
