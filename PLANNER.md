# Codex execution planner — Iteration 22 onward

**Baseline:** `rust-identity-iteration22-saml-slo.zip` (bundled source). This is an uncompiled and unverified prototype, *not* confirmed Keycloak-compatible.

**Objective:** Codex continuously repairs build failures, implements missing Keycloak-compatible modules, creates positive/negative tests, and collects reproducible evidence until release gates pass. The operator will run Codex locally with Rust, Docker, and network access. This file is a plan, not evidence of passing tests.

## Start here

```bash
# Work from this directory, which contains Cargo.toml
rustup toolchain install stable --component rustfmt clippy
cp .env.example .env                 # fill development-only secrets; never commit .env
# Start disposable Postgres (review compose and .env first)
docker compose up -d
cargo fmt --all -- --check
cargo check --workspace --all-targets
cargo test --workspace --all-targets
cargo clippy --workspace --all-targets -- -D warnings
python3 scripts/check_oidc_routes.py
python3 scripts/integration_smoke.py   # only after API is running
```

Use `TASKS.md` for the detailed steps, `TASK_STATUS.json` for machine-readable dependency tracking, and `PROGRESS.md` for logs. Existing GitHub Actions workflow is an initial smoke gate, not a comprehensive conformance test. Never silently edit standards requirements or mark skipped tests as green.

## Phases / strict execution order

- **P0 / Repair baseline:** environment, Cargo dependency and compiler repair, database migrations, startup and API smoke. No other feature work should obscure a broken baseline.
- **P0 / Security + protocol evidence:** OAuth/OIDC interoperability, JWT/JWKS rotation, authenticated introspection, TOTP/WebAuthn, session revocation, browser CSRF and hierarchy isolation.
- **P1 / Federation:** signed inbound SAML validation, encrypted assertions, both directions of SLO, cert rollover, external OIDC brokering, LDAP/AD, Kerberos.
- **P1 / Keycloak functional parity:** groups and composite roles, client scopes/mappers, configurable authentication flows, user/admin consoles, account actions, themes, identity provider mappers, permissions.
- **P2 / Advanced protocols and operations:** device flow, PAR, DPoP, CIBA, token exchange, SCIM, workflows, HA, SDKs, SaaS metering.
- **Keycloak parity backlog (2026-11-14):** the 33 Keycloak 26.4.2 features still `absent` in `docs/KEYCLOAK-COMPATIBILITY.md` are `KC-*` tasks with status `todo` in `TASKS.md` ("Keycloak parity backlog") and `TASK_STATUS.json`. Order: P1 first (`KC-ACCOUNT-API`, `KC-ADMIN-API`, `KC-HOSTNAME-V2`, `KC-ROLLING-UPDATES-V1`, `KC-LOGIN-V2`, then the consoles), then P2, then deprecated P3 items only on owner confirmation. Tasks marked **Decision** wait for the owner.

## Failure → repair loop

1. Capture exact command and exit code; keep an anonymized log.
2. Identify root cause; write regression test that fails on original defect when feasible.
3. Implement minimal correct fix, including migration/backward compatibility where needed.
4. Re-run failing test and affected module, then full CI gate.
5. Document outcome and move task status only after passing evidence exists.
6. Do not skip tests, `unwrap` around untrusted input, disable validation, or weaken TLS to make the test pass.

## Mandatory acceptance gates

**Build gate**: fmt, check, clippy and unit tests pass on a pinned Rust toolchain; lockfile recorded.

**Database gate**: migrations 0001-0016 apply cleanly on empty database and upgrade existing data safely; constraints prevent cross-tenant references/cycles; concurrent moves maintain invariants.

**OAuth/OIDC gate**: authorization code S256, exact redirect matching, single-use code, replay denial, state/nonce, client auth, consent, refresh rotation, revocation, introspection, discovery and userinfo tested with negative cases. Validate against OIDF conformance suite where applicable.

**Browser/MFA gate**: login with password + TOTP, passkeys, step-up ACR/AMR, timeout, cookie/session revocation and CSRF negative cases pass real browser tests.

**SAML gate**: trusted cryptographic signatures verified on the signed element consumed; schema, issuer/audience/destination, timestamps, correlation, replay, encrypted assertions and logout tested against external IdPs with malicious XML fixtures. A 501 placeholder is *not* passing parity.

**Production gate**: tenant isolation, threat model, independent crypto/protocol review, secure key handling, rotation, metrics, backups, HA, secret management, performance and recovery demonstrated. No production claim until this gate passes.

## Useful Codex opening prompt

> Read AGENTS.md, PLANNER.md, TASKS.md and TASK_STATUS.json. Start with task BASE-01 and work in dependency order. Run real commands and capture outputs in evidence. Repair failures and add missing tests. Do not ask for confirmation after each small task; continue until blocked by external credentials/infrastructure or a mandatory decision. Never mark unexecuted checks as passed. Keep PROGRESS.md and TASK_STATUS.json current.

## Scope definition

"Exactly what Keycloak has" is version-dependent and far larger than an IAM prototype. Pin a Keycloak upstream tag in `docs/KEYCLOAK-COMPATIBILITY.md` before claiming parity; maintain per-feature behavior tests and list intentional divergences (notably unlimited organization depth). Implementing *all* features must be decomposed and verified; do not substitute source stubs, schemas or 501 responses for working protocol behavior.
