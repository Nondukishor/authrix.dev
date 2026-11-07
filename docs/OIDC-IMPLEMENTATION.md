# Iteration 5: OpenID Connect (source-level, not verified)

Implemented:
- Realm-specific discovery metadata at `/realms/{realm_id}/.well-known/openid-configuration`.
- Realm-scoped JWKS metadata exposing configured Ed25519 public key.
- Signed JWT ID token returned for `openid`-scoped successful authorization-code exchanges.
- OIDC `nonce` passthrough from `/oauth/authorize` to ID token.
- `/realms/{realm_id}/protocol/openid-connect/userinfo` (GET/POST): opaque bearer access token validation, expiry/revocation/user-enabled checks, minimal `sub` claim.
- Deterministic `kid` from public key and private signing seed loaded from environment.

WARNING: This is **not OIDC-compliant or production ready**. It has not been compiled or integration-tested. The existing bearer-session authorization endpoint is non-browser-standard, no interactive consent/reauthentication or `prompt`/`max_age` semantics, no confidential client auth, no dynamic scopes or claims mapping, no key rotation, no asymmetric signing key vault, no encryption-at-rest of secrets, and no OAuth conformance testing. ID token `auth_time` is currently issuance time, not the user's actual login time, and must be corrected before production use. An ID token is not returned on refresh. Profile scope is advertised but profile claims aren't implemented. Issuer metadata uses global OAuth endpoints requiring a separate realm_id parameter: this is nonstandard and must be redesigned for generic relying-party discovery interoperability. Do not connect live third-party OIDC clients yet.

Local boot setup requires `OIDC_ISSUER_BASE` as an HTTPS public issuer base and `OIDC_ED25519_SEED_HEX` as 32 cryptographically random bytes hex-encoded. Protect this secret and rotate safely after implementing published multi-key JWKS.

Verify later: `cargo fmt --all --check`, `cargo check --workspace`, `cargo test --workspace`, migrate PostgreSQL and test signed token cryptographically against JWKS. Test that UserInfo rejects revoked/expired/wrong-realm tokens. Verify PKCE and nonce behavior with external OIDC conformance tooling.
