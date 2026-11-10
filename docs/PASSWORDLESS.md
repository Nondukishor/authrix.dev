# Passwordless email sign-in (GAP-PASSWORDLESS)

Users of an OAuth/OIDC application can sign in with a 6-digit code or a link sent to their verified email address. Code: `backend/crates/identity-api/src/passwordless.rs`, migration `0066_passwordless_email.sql`. Regression: `PG_BIN=… .venv/bin/python scripts/passwordless_regression.py`.

## Turning it on

Set `passwordless_email: true` in the realm's authentication policy:
- operator: `PUT /v1/realms/{realm}/authentication-policy`;
- owner: `PUT /realms/{realm}/buyer-api/authentication-policy`;
- dashboard: Authentication → "Allow sign-in with an emailed code or link".

The hosted login page then shows "Email me a sign-in code" for eligible requests. The login config field `passwordless_email` says whether to show it.

**Eligible requests.** The `return_to` must be an authorization request with all of these:
- `response_type=code`;
- an enabled `client_id` of the realm;
- `code_challenge_method=S256` and a `code_challenge`.

Console and dashboard sign-in are not eligible.

## Flow

1. `POST /browser/passwordless {return_to, email}`, which must be same-origin.
   - The server stores a pending sign-in bound to that request's client, PKCE challenge and exact `return_to`.
   - It sets the HttpOnly cookie `identity_passwordless` (Path `/browser/passwordless`, SameSite=Lax, 5 minutes) and redirects to the code page.
   - If a verified, enabled, non-directory account in the realm's tenant uses the address, the server mails a code and a link. Any older pending sign-in for that account is spent.
2. Either of these redeems the sign-in. Both need the same browser cookie and a same-origin POST, and both work once:
   - `POST /browser/passwordless/code {code}`;
   - `POST /browser/passwordless/link {token}`. `GET /browser/passwordless/link` only shows a confirmation button, so mail scanners that fetch links don't spend the sign-in.
3. On success the browser continues exactly the stored authorization request. No `return_to` is accepted at this step.

## Guarantees

**Single use.** Code and link redeem the same record, so using one spends both. It expires after 5 minutes, and the fifth wrong code spends it.

**Codes are tied to their sign-in.** Codes are stored only as SHA-256 hashes, salted with the sign-in's ID and a domain label. Link tokens and the browser cookie are stored only as SHA-256.

**Bound to the browser.**
- A code entered in another browser fails like a wrong code.
- A link opened in another browser returns 403 and is not spent, so the real owner can still use it.

**No account enumeration.**
- The redirect and cookie are identical for known, unknown, unverified, disabled, directory-managed and other-tenant addresses.
- Every request creates a row; one with no account can never be redeemed.
- Mail is sent in the background.
- The rate limits run before the account lookup.

**Rate limits.**
- Per tenant-scoped email fingerprint: 3 sends per 15 minutes.
- Per client IP: 10 sends per 15 minutes. This limit applies only when `TRUSTED_CLIENT_IP_HEADER` names a header that a trusted ingress overwrites.
- Fingerprints are HMACs under a server key. Exceeding either limit returns 429.

**Assurance.**
- A completed email sign-in has `amr ["otp"]` (RFC 8176) and `urn:identity:loa:1`. It never claims `pwd`.
- If the account has an authenticator app, the MFA challenge follows. Only the authenticator or a recovery code satisfies it; an emailed MFA code would be the same factor twice. The result is `amr ["otp","mfa"]` and `urn:identity:loa:2`.
- Accounts whose only second factor is email codes are refused and told to use their password.

**Audit.** Events are `passwordless.requested` (matched accounts only) and `passwordless.verified` (`method` is `code` or `link`), plus the usual `session.started`. Audit records never contain codes or tokens.

**Retention.** The operations retention job removes expired pending sign-ins, and throttle rows older than an hour.

## Not covered

- Buyer dashboard (`/buyer-login`) sign-in.
- SMS.
- First-login account creation by email: unknown addresses never create accounts.
