# Iteration 9: WebAuthn/passkey implementation

Uses `webauthn-rs` 0.5.5 to validate RP ID, origin, challenges, registration attestation and login assertions. It stores full credential and ceremony state server-side in PostgreSQL, consuming challenges once.

## Endpoints
- `POST /v1/passkeys/register/start` with session bearer token
- `POST /v1/passkeys/register/finish` with session bearer token and `{ "ceremony_id": "...", "credential": {...} }`
- `POST /v1/passkeys/login/start` `{ "tenant_id": "...", "username": "..." }`
- `POST /v1/passkeys/login/finish` `{ "ceremony_id": "...", "credential": {...} }` returns opaque session token

Browser must call `navigator.credentials.create({publicKey: options.publicKey})` / `navigator.credentials.get({publicKey: options.publicKey})` after converting base64url binary fields. A compatible WebAuthn browser library is recommended for serialization. This iteration provides JSON APIs, not a finished browser UI.

## Before deployment
1. Build/test Rust, run migrations and integration tests on local Postgres; unverified in the authoring environment.
2. HTTPS, restricted origins, reverse proxy hardening and registration session CSRF/origin protection.
3. Rate limit by IP, tenant and account; prevent account enumeration.
4. Add recoverability, delete/list passkeys with fresh reauthentication, audit events.
5. Address concurrent authenticators/counters, browser ceremony UX, OIDC `amr`/`acr` assurance and session revocation.
6. Review security properties with an independent penetration test.

`public_key_cose` legacy column is left empty because credential_json stores the library-validated passkey representation. A future migration should remove or backfill the redundant column.
