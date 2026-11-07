> Historical Iteration 6 notes. Current runnable evidence and limitations: [OIDC-VERIFICATION.md](OIDC-VERIFICATION.md).

# OIDC Interoperability – Iteration 6

## Changes
- Realm-scoped authorization, token and revocation URLs now match OIDC discovery's issuer path.
- `realm_id` comes from the trusted route instead of an OAuth form/query field.
- `auth_time` is captured at authorization from the actual persistent session creation time and embedded in an ID token.
- Authorize requires 16–1024 byte `state` and supports only `openid` until profile/email claim delivery is actually implemented.
- Revocation filters token by both registered client and realm.
- Adds SQL migration `0005_oidc_interop.sql`.

## Example discovery
`GET https://identity.example.com/realms/<UUID>/.well-known/openid-configuration`

Authorize at `GET https://identity.example.com/realms/<UUID>/protocol/openid-connect/auth?client_id=...&response_type=code&redirect_uri=...&scope=openid&state=<random16+>&code_challenge=...&code_challenge_method=S256`.

Token exchange: form POST to `/realms/<UUID>/protocol/openid-connect/token` with `grant_type=authorization_code`, `client_id`, `code`, `redirect_uri` and `code_verifier`.

## Verification

```bash
cargo fmt --all --check
cargo check --workspace
cargo test --workspace
python3 scripts/check_oidc_routes.py
```

Then provision a realm, tenant/user, password, client and login session in a local PostgreSQL instance and perform an actual code exchange using a separate OIDC client. Repeat with wrong verifier, wrong redirect URI, expired code, replayed code, revoked token and wrong realm. Confirm JWKS signatures and ID token claims.

## Blocking limitations – do NOT use in production
- `/v1/login` offers a bearer session, not secure browser cookie login with CSRF/consent flow. Authorization currently expects a bearer session in request headers. Common browser OIDC clients cannot directly use this as an interactive login provider.
- Only public clients are supported. Confidential client authentication and client credential rotation are absent.
- Profile/email scopes and claims need implementation; the server rejects these scopes rather than incorrectly advertising unsupported claims.
- ID tokens are not emitted for refresh grants; refresh consistency, logout and RP-initiated logout need work.
- No rate limiting, abuse protection, secure consent screen, private key rotation/HSM, dynamic key-ring rollover, PAR, JAR, JARM or session/logout interoperability.
- JWT signature and OIDC conformance are not externally verified; no local Rust compiler available to check this version.
- Multi-tenant administration is still guarded by a single high-privilege development token; this must be replaced with scoped admin identity.
- `state` is mandated as a defensive project-specific requirement, not an OIDC specification requirement.

These changes constitute an incremental interoperability improvement, NOT production readiness or Keycloak parity.
