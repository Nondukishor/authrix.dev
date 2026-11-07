# Iteration 14 — database-backed OIDC signing keys and RFC 7662-style introspection

## Changes
- PostgreSQL `0011_signing_keys.sql` adds per-realm signing key records and a partial unique index for exactly one active key per realm (at most one at database level).
- Each realm key is generated from `OsRng`, stored encrypted with AES-256-GCM using `OIDC_KEY_ENCRYPTION_KEY_HEX`, and selected for signing via the active key record. Keep the encryption key outside the database and source control.
- Existing enabled realms receive an active key during startup; new realms get one during creation.
- Admin-only `POST /v1/realms/{realm_id}/signing-keys/rotate` changes active signing keys while publishing retiring public keys for 20 minutes. This exceeds the 15-minute ID-token expiry by five minutes.
- JWKS publishes the active key and keys within their rollover publication window. Private key bytes are never exposed by JWKS.
- Authenticated confidential-client introspection at `POST /realms/{realm_id}/protocol/openid-connect/token/introspect` accepts form-encoded `token`, `client_id` and an optional `client_secret`, with HTTP Basic client-secret authentication also supported. Response includes `active` and limited metadata only for unexpired, unrevoked, unconsumed tokens bound to a live session issued to the calling client.
- Unknown or inaccessible tokens return `{ "active": false }`.

## Important limitations / security review blockers
- Rust compilation and database integration tests could not be run in this environment; work is source-level, not verified for deployment.
- Rotation currently uses a fixed rollover interval. Distributed deployments need clock synchronization, coordinated rotation scheduling, cache invalidation, and a documented emergency compromise rotation policy.
- Encryption-key rotation and HSM/KMS integration are not implemented. Losing the master encryption key prevents decoding saved signing keys.
- The existing signed ID token issuance route still has other OIDC gaps and is not certified.
- Introspection currently restricts results to the OAuth client that owns a token. Resource-server introspection needs an explicitly authorized resource-server registration and audience policy, not generalized global token visibility.
- The existing authentication/authorization stack and unrelated tests remain unverified; do not deploy to production.

## Verify
```bash
export OIDC_KEY_ENCRYPTION_KEY_HEX="$(openssl rand -hex 32)"
cargo fmt --all
cargo check --workspace --all-targets
cargo test --workspace --all-targets
cargo clippy --workspace --all-targets -- -D warnings
```

With API+PostgreSQL running:
1. Create a tenant, realm, and confidential client. Save its client secret.
2. GET realm's JWKS and save initial `kid`.
3. POST `/v1/realms/{realm_id}/signing-keys/rotate` using the administrative bearer token.
4. GET JWKS again; the new and previous `kid` must both appear.
5. Verify an ID token's signature against the matching `kid` during rollover, then check retired key drops from JWKS after publication expires.
6. Exchange a code for access/refresh tokens; introspect access with correct client credentials and expect `active:true`.
7. Introspect with invalid client credentials and expect authentication failure.
8. Revoke the token or its bound session and verify subsequent introspection returns `active:false`.
9. Run the GitHub Actions workflow to confirm migration and build health.
