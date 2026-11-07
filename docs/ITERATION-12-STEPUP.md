# Iteration 12: step-up + session-bound OAuth

## Added
* Password sessions requesting `acr_values=urn:identity:loa:2` enter a server-issued TOTP challenge (only when an enrolled TOTP device exists).
* A successful second factor creates a **new** higher-assurance browser session and resumes the relative authorization URI.
* Authorization codes record the exact source session digest, which must remain live at code redemption.
* Access/refresh token family records carry the source session digest. Refresh requires a live linked session.
* `BEFORE DELETE` session trigger marks all linked OAuth tokens revoked and pending codes consumed; applies to browser logout, individual/all session deletion, password changes, and MFA enrollment session invalidation.
* Existing unbound OAuth tokens are revoked on migration.

## Still required before production
* Compile and database integration tests, OIDC certification, CSRF/CSP review, token introspection and resource-server revocation enforcement, conditional step-up policy, client redirect validation before step-up, universal binding of any future authorization grant type, and token clean-up jobs.
* Bearer access tokens are opaque; APIs must query their revocation and session state on use, not just validate a signature.
* Step-up TOTP sign-in creates a new session and does not inherently delete the previous password-only session. The old session remains at lower assurance.
* Requests requiring stronger assurance without enrolled TOTP fail closed.

## Manual scenarios to run with PostgreSQL

1. Login with a password-only account and request `urn:identity:loa:2`: verify redirect to `/browser/step-up` and fail closed without enrolled TOTP.
2. With enrolled TOTP: follow challenge; verify S256 code exchange produces `amr=["pwd","otp"]` and `acr=urn:identity:loa:2`.
3. Create an authorization code, revoke its originating user session, and attempt code redemption: `invalid_grant`.
4. Create access/refresh tokens, revoke their originating session, verify UserInfo denies access and refresh returns `invalid_grant`.
5. Rotate refresh token after logout: denied; issue a fresh login session and verify fresh authorization works.
6. Verify a public client cannot redeem a code registered for another client, and two concurrent redemptions cannot both succeed.
