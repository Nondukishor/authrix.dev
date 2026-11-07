# Release checklist (RELEASE-01)

Decision on 2026-11-02: **no-go**.

This page records the release gates from `PLANNER.md`. A passing local suite is not reviewer approval, an OIDF or SAML certification, or a production-readiness claim.

## Decision

| Gate | This pass | What closes it |
|---|---|---|
| Build | Pass | fmt, locked Clippy `-D warnings`, and locked workspace tests on Rust 1.99.1. 62 tests: 51 in the API, 1 in `reference_idp`, 10 in the domain crate. |
| Route source check | Pass | `scripts/check_oidc_routes.py`. |
| Comparison inventory | Pass | `scripts/check_keycloak_matrix.py`: interoperated 0, local 32, absent 43. |
| Database | Previously evidenced | `evidence/BASE-03/` and later migration evidence through 0034. Not re-run in this pass. |
| OAuth/OIDC local behavior | Previously evidenced | `evidence/OAUTH-01/`, `evidence/OIDC-01/`, `evidence/TOKENS-01/`, `evidence/EXT-01/`. |
| Official OIDF conformance | Not run | No OIDF conformance suite is installed. |
| Browser and MFA | Previously evidenced | `evidence/MFA-01/`, `evidence/ADMIN-01/`. |
| SAML local behavior | Previously evidenced | `evidence/SAML-01/`, `evidence/SAML-02/`, `evidence/SAML-03/` against the Rust reference IdP. |
| Official SAML conformance | Not run | No SAML conformance harness is installed. |
| Production operations | Blocked | OPER-01. Local OpenBao, snapshot restore, failover, and retention do not close production HSM, database HA/PITR, or a tamper-evident audit. |
| Independent review | Absent | Acceptance requires reviewer approval. No independent crypto or protocol reviewer has approved this tree. |

## Why this is not a release

- The static operator bearer still administers every tenant's `/v1/*` provisioning plane.
- There is no per-IP or global rate limit, no row-level security, and no tamper-evident audit sink.
- Keycloak 26.4.2 is a written reference. The product is not a Keycloak replacement and holds no protocol certification.
- GitHub Actions `verify-rust.yml` is a compile, unit-test, and HTTP smoke workflow. It is not the conformance or production gate.

## Evidence from this pass

`evidence/RELEASE-01/build.json` records the commands run on 2026-11-02. Earlier task directories remain the evidence for the gates that were not re-run.
