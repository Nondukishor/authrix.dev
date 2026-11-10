# Security and readiness status (2026-11-07)

The detailed threat model, critical-path mitigations and residual risks are in
[`THREAT-MODEL.md`](THREAT-MODEL.md). This page is a short summary.

## Verified locally (runnable evidence under `evidence/`)
- Build gate: fmt, check, Clippy (`-D warnings`) and unit tests pass on pinned Rust 1.99.1.
- Migrations 0001–0034 apply cleanly and upgrade safely; tenant constraints and hierarchy cycles enforced.
- OAuth 2.0 authorization code with S256 PKCE, exact redirects, consent/CSRF, client auth, refresh
  rotation/replay, revocation and introspection (OAUTH-01, TOKENS-01).
- OIDC discovery, RS256 JWKS with kid rollover and bounded overlap, ID token claims, UserInfo (OIDC-01).
- TOTP, passkeys (WebAuthn), browser login, step-up ACR/AMR and session revocation, including a real
  Google Chrome suite with a virtual authenticator (MFA-01).
- Tenant-wide password minimums, account-based failed-login lockout, and session lifetimes are
  configurable through an authorized buyer API, validated server-side, mutation-audited, and
  enforced for credential changes and interactive sessions. Evidence: `evidence/SAAS-01/security-policy-controls.json`.
- Read-only LDAP federation: verified LDAPS, critical paging, atomic incremental/full sync, explicit stable-ID mappings and lifecycle revocation against disposable OpenLDAP (LDAP-01).
- Cross-realm/tenant isolation and admin/user privilege separation at the protocol layer (SEC-01).
- Account and admin web consoles that accept only browser sessions. Admin rights come from organization-scoped `admin:*` permissions with subtree reach, outranking and containment guards. Verified with Playwright E2E in Google Chrome (ADMIN-01).
- Kerberos/SPNEGO sign-in against a disposable MIT KDC: one-leg GSS accept, NTLM downgrade refusal, explicit principal links, replay and clock-skew rejection (KERB-01). See `docs/KERBEROS.md`.
- Client scopes, protocol mappers and role mappings. Consent and scope policy are enforced in the signed ID token and again at UserInfo (CLIENTS-01). See `docs/CLIENT-SCOPES.md`.
- SCIM 2.0 user provisioning on the operator bearer: bound filters, no email auto-link, and session revocation on disable and delete (SCIM-01). See `docs/SCIM.md`.

- PAR and opt-in device grants; ES256 DPoP with shared replay state and resource/refresh key continuity; opt-in CIBA poll with password+TOTP browser approval; allowlisted same-realm confidential token exchange; and signed exact-session RP logout with explicit consent (EXT-01). See `docs/OAUTH-EXTENSIONS.md`.

## Not production-ready / unresolved
- The static bootstrap admin token still administers every tenant's provisioning plane (`/v1/*`:
  tenants, realms, clients, providers, policies, organizations). Tenant views no longer use it
  (ADMIN-01), but keep `/v1/*` on a private operator network until tenant self-service provisioning exists.
- Extension profiles are deliberately constrained: CIBA has no external push channel, exchange has no external tokens or impersonation, DPoP supports ES256 without server nonces, and OIDC logout has no front/back-channel fanout. These are not upstream parity or certification claims. The CIBA/exchange restrictions were explicitly approved by the owner.
- Breached-password screening (HIBP range API, opt-in per tenant), password complexity and reuse history are available (GAP-BREACHED-PW). No per-IP/global rate limiting, bot challenges, adaptive anomaly detection, configurable OAuth access-token lifetime, or row-level security. Account lockout is account-based and does not replace trusted-edge protection. New audit rows record an operator or user actor, and ordinary changes to `audit_events` are rejected; there is still no external tamper-evident sink. Local OpenBao Transit unwrap, API-node failover, snapshot restore, and expired-row retention are exercised (OPER-01); production HSM, database HA/PITR, and an independent operations review are not.
- Live Windows AD, and a domain-joined browser presenting a Kerberos ticket, remain unverified. Kerberos evidence is a disposable MIT KDC and a local probe, not a Windows domain. LDAP evidence uses disposable OpenLDAP. External OIDC and SAML evidence uses the Rust reference IdP, not a customer identity provider.
- Keycloak 26.4.2 is a written comparison pin (COMPAT-01). The suites do not run a Keycloak package or container. The inventory in `docs/KEYCLOAK-COMPATIBILITY.md` records the gaps and is not a parity or certification claim.
- Evidence is from disposable local runs, not an independent audit or official OIDF/SAML conformance. The 2026-11-02 release decision is no-go (`docs/RELEASE-CHECKLIST.md`).
- Never expose this service publicly in its current form.

## Local verification
1. Install pinned Rust (see `rust-toolchain.toml`), Docker and Python 3.
2. `cp .env.example .env` and fill development-only secrets; never commit `.env`.
3. `docker compose up -d`, then create a venv and `pip install -r scripts/requirements-protocol-tests.txt`.
4. `cargo build --workspace --target-dir target` (the harness runs `target/debug/identity-api`).
5. `python3 scripts/database_regression.py` and
   `python3 scripts/runtime_regression.py --smoke|--oauth|--oidc|--tokens|--mfa|--security|--ldap`.
