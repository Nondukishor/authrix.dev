# OAuth iteration 4: authorization code + PKCE

Implemented source (not compiled in this environment):
- `GET /oauth/authorize`: requires the existing `Authorization: Bearer <user_session>` header, realm/client/redirect matching, `response_type=code`, `code_challenge_method=S256`; redirects to registered callback with `code` and optional `state`. This header-based login bridge is for development, not a browser-ready OAuth login/consent experience.
- `POST /oauth/token` (application/x-www-form-urlencoded): `grant_type=authorization_code`, `realm_id`, `client_id`, `code`, `redirect_uri`, `code_verifier`; single-use code, 5-minute expiry, SHA-256 S256 proof.
- `POST /oauth/token`: `grant_type=refresh_token`, `realm_id`, `client_id`, `refresh_token`; single-use refresh, family replay revocation, and rotation.
- `POST /oauth/revoke`: `realm_id`, `client_id`, `token`; revokes selected access token or a refresh token's family.
- PostgreSQL migration `0003_oauth.sql`; tokens persisted only as SHA-256 hashes, access tokens 15 minutes, refresh tokens 7 days.

## Limitations / required hardening

**Not a production-ready OAuth authorization server.** No HTML login/consent, HTTPS termination, cookies/CSRF controls, scopes registry/consent, per-client grant restrictions, confidential-client authentication, OIDC/JWKS, token introspection, userinfo, dynamic discovery, account lockout, per-client rate limiting, sender-constrained tokens, or formal conformance suite. Do not expose publicly.

The OAuth `/authorize` endpoint is a development bridge: the frontend cannot simply navigate to it from a browser using an Authorization header. Use a carefully designed browser session and consent UI for an interoperable authorization server. The `/oauth/revoke` prototype supports public clients only: possession of the token suffices for revocation when the supplied client matches, which must be revisited when confidential clients are introduced.

The existing client registration requires HTTPS redirect URIs and does not accept `http://localhost` for local development. Use an HTTPS callback in a development proxy or adapt the registration validation for loopback redirect URIs with rigorous validation.

## Verify locally

```sh
cargo fmt --all --check
cargo check --workspace
cargo test --workspace
# Provide DB variables and run DB migrations through app startup
cargo run -p identity-api
```

Then run integration tests with PostgreSQL. Test: invalid and reused codes, wrong PKCE verifier, wrong exact callback, wrong client/realm/tenant, disabled user, expired codes, simultaneous code redemptions, refresh reuse after rotation, family revocation, token revocation, and disabled client/realm. Check database constraints and `sqlx` binding types. These tests have NOT been run here.

## Sample token exchange

```sh
curl -sS -X POST http://127.0.0.1:8080/oauth/token \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  --data-urlencode 'grant_type=authorization_code' \
  --data-urlencode 'realm_id=REALM_UUID' \
  --data-urlencode 'client_id=CLIENT_ID' \
  --data-urlencode 'code=RETURNED_CODE' \
  --data-urlencode 'redirect_uri=https://app.example/callback' \
  --data-urlencode 'code_verifier=ORIGINAL_PKCE_VERIFIER'
```
