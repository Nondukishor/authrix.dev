# Iteration 13 — Verification and gap report

## Changes
- Repaired CI startup configuration: HTTPS issuer is required by `OidcConfig::from_env`, even while the test listener is HTTP on localhost. The issuer is an advertised URL, not an HTTPS endpoint served by this smoke test.
- Added an HTTP smoke test creating real PostgreSQL-backed tenant, realm and nested organizations, checking unauthorized mutation, discovery/JWKS, forbidden hierarchy cycles and cross-tenant parents.
- Fixed advertised `token_endpoint_auth_methods_supported` to include the server's implemented `client_secret_basic` and `client_secret_post` modes.

## Verified here
- ZIP integrity, Python syntax, offline OIDC route consistency, CI configuration parsing (when PyYAML available).

## NOT verified here
- `cargo fmt`, `cargo check`, `cargo test`, `clippy`, or live Postgres-backed tests: Rust compiler, Cargo and PostgreSQL are not available in this environment.
- OAuth authorization code E2E, MFA TOTP/passkeys E2E, signing-key rotation, token introspection: not claimed complete and require further implementation/tests.

## How to get real results
Push this folder to a GitHub repository and run Actions > Rust compilation and PostgreSQL integration smoke. A green workflow verifies compilation, unit tests, database migration startup, and the HTTP smoke checks, not standards compliance. Capture actual logs and fix failures before treating the implementation as passing.

Do not deploy as an identity provider until audited and conformance tested.
