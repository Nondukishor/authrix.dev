# Remaining work backlog — Codex checklist

All tasks start unchecked. Existing code must still be verified. Dependencies and evidence rules are in `TASK_STATUS.json`.

- [x] **BASE-01 [P0]** Establish pinned Rust/Cargo toolchain, lockfile, local service bootstrap
  - Depends: none
  - Suggested command: `cargo --version; rustc --version; docker compose config`
  - Done when: Toolchain and services available; commands/evidence recorded.

- [x] **BASE-02 [P0]** Repair compile, fmt, dependencies and Clippy failures across all crates
  - Depends: BASE-01
  - Suggested command: `cargo fmt --all -- --check; cargo check --workspace --all-targets; cargo clippy --workspace --all-targets -- -D warnings`
  - Done when: All succeed with exit 0; no warnings hidden.

- [x] **BASE-03 [P0]** Apply migrations 0001-0016 to fresh DB and upgrade path; test rollback/retries
  - Depends: BASE-02
  - Suggested command: `cargo test --workspace --all-targets`
  - Done when: DB tests show clean constraints, transaction safety, and idempotence or documented migration policy.

- [x] **BASE-04 [P0]** Server health, admin authentication, tenants, realms, hierarchy and authorizations
  - Depends: BASE-03
  - Suggested command: `python3 scripts/integration_smoke.py`
  - Done when: Automated smoke passes; unauthorized/cross-tenant and hierarchy-cycle cases reject.

- [x] **OAUTH-01 [P0]** OAuth auth-code + S256 + consent + confidential clients + refresh rotation tests
  - Depends: BASE-04
  - Suggested command: `cargo test --workspace oauth`
  - Done when: Run positive and malformed/replay/redirect/scope/client-auth negative cases.
  - Reverified Basic scheme casing, OAuth form encoding, and rejection of ambiguous authentication. Evidence in `evidence/OAUTH-01/auth-header-fix.json`.

- [x] **OIDC-01 [P0]** Discovery, JWKS, ID token claims, auth_time, AMR/ACR and UserInfo conformance
  - Depends: OAUTH-01
  - Suggested command: `cargo test --workspace oidc`
  - Done when: Issuer/aud/nonce/azp/exp validated; independent OIDC provider profile evidence.

- [x] **TOKENS-01 [P0]** Persistent signing-key rollover and introspection with confidential-client access
  - Depends: OIDC-01
  - Suggested command: `cargo test --workspace token`
  - Done when: JWKS overlap, kid rollover, inactive revoked/expired tokens, client isolation.

- [x] **MFA-01 [P0]** TOTP, passkeys, browser login, step-up and browser session revocation
  - Depends: BASE-04
  - Suggested command: `cargo test --workspace mfa`
  - Done when: Real browser and API happy/negative cases; origin, RP ID, CSRF, replay, ACR verified.
  - Verified: `scripts/mfa_regression.py` and `scripts/mfa_browser.py` passed against an isolated PostgreSQL database after the authentication-epoch hardening. Evidence: evidence/MFA-01/runtime-results.json and evidence/SEC-01/security-flow-runtime.json.

- [x] **SEC-01 [P0]** Audit OAuth, browser, privilege escalation and tenant boundaries
  - Depends: TOKENS-01, MFA-01
  - Suggested command: `cargo test --workspace --all-targets`
  - Done when: Threat model + negative tests + review notes for critical paths.
  - Verified: delegated-assignment flow gating, session-bound strong passkey enrollment, credential-change serialization, cross-tenant isolation, and real-browser MFA regressions passed. Evidence: evidence/SEC-01/security-flow-runtime.json and evidence/SEC-01/security-review-2026-11-05.json. This does not constitute independent review or protocol certification.

- [x] **FED-OIDC [P1]** External OIDC discovery, upstream validation, safe linking and broker logout
  - Depends: SEC-01
  - Suggested command: `cargo test --workspace federation`
  - Done when: Provider interop and malicious discovery/nonce/issuer/SSRF tests.

- [x] **SAML-01 [P1]** Signed SAML ACS, encrypted assertion crypto binding, replay/wrapping tests
  - Depends: SEC-01
  - Suggested command: `cargo test --workspace saml`
  - Done when: Validate exact signed assertion consumed; IdP interop and malicious fixtures pass.
  - Verified: `runtime_regression.py --saml` (signed malicious fixtures plus the Rust reference IdP for signed and encrypted assertions). Evidence: evidence/SAML-01/saml-runtime.json.

- [x] **SAML-02 [P1]** IdP-initiated and SP-initiated SLO incl HTTP-POST and SessionIndex coordination
  - Depends: SAML-01
  - Suggested command: `cargo test --workspace slo`
  - Done when: Signed request/response, replay, correlated session termination and IdP logout tests.
  - Verified: `runtime_regression.py --saml` (mock IdP over both bindings plus the Rust reference IdP front-channel logout chain). Evidence: evidence/SAML-02/saml-runtime.json.

- [x] **SAML-03 [P1]** SP encryption/signing key lifecycle and metadata rollover
  - Depends: SAML-02
  - Suggested command: `cargo test --workspace saml`
  - Done when: Decrypt with active/retiring keys, publish correct certs and interoperable metadata.
  - Verified: `saml_keys` unit tests and `runtime_regression.py --saml` rollover phases through the Rust reference IdP, which keeps the last signing certificate. Evidence: evidence/SAML-03/saml-runtime.json.

- [x] **LDAP-01 [P1]** LDAP/AD connection, secure bind, synchronization and user mappings
  - Depends: SEC-01
  - Suggested command: `cargo test --workspace ldap`
  - Done when: TLS, paging, incremental sync, disable/deprovision, conflict handling.

- [x] **KERB-01 [P1]** Kerberos/SPNEGO authentication where supported
  - Depends: LDAP-01
  - Suggested command: `cargo test --workspace kerberos`
  - Done when: Validated ticket flow and downgrade protections.
  - Verified: `cargo test --workspace` and `runtime_regression.py --kerberos` against a disposable MIT KDC. Evidence: evidence/KERB-01/regressions.json.

- [x] **AUTHZ-01 [P1]** Groups, nested group roles, composite roles, N-level organizational inheritance
  - Depends: BASE-04
  - Suggested command: `cargo test --workspace authorization`
  - Done when: Cycle checks, permission boundaries, delegated admin and effective-access tests.

- [x] **FLOWS-01 [P1]** Required actions, conditional authentication flows and first-broker-login UX
  - Depends: MFA-01
  - Suggested command: `cargo test --workspace flows`
  - Done when: Required actions enforced before grants; recover/verify flows pass.
  - Verified: `cargo test --workspace flows` and `runtime_regression.py --flows` (Mailpit SMTP + OIDC mock), plus `--fed`/`--saml` first-broker-login checks and a mutation check. Evidence: evidence/FLOWS-01/regressions.json.

- [x] **ADMIN-01 [P1]** Admin and account web consoles with secured APIs
  - Depends: AUTHZ-01, FLOWS-01
  - Suggested command: `npm test`
  - Done when: No global-admin shortcut in tenant views; role-scoped UI/API E2E.
  - Verified: `npm test` (10 Playwright tests in Google Chrome against a disposable API) and a mutation check, plus the full regression with all 12 runtime modes. Swagger includes a developer quick-start and the registered API/protocol routes (109 paths; browser pages/assets excluded); targeted OpenAPI tests pass. Passkey registration start and SAML logout correctly have no request body, SAML logout documents browser-cookie authentication, and unsupported SCIM Groups documents its implemented 404. Evidence: evidence/ADMIN-01/regressions.json and evidence/ADMIN-01/swagger-documentation.json. Docs: docs/ADMIN-CONSOLES.md.

- [x] **CLIENTS-01 [P1]** Client scopes, protocol mappers, grants, role mapping and policies
  - Depends: OIDC-01
  - Suggested command: `cargo test --workspace client`
  - Done when: Mappings and consent scope enforced through signed claims.
  - Verified: `cargo test --workspace` and `runtime_regression.py --clients`. Signed ID tokens checked with PyJWT. Evidence: evidence/CLIENTS-01/regressions.json. Docs: docs/CLIENT-SCOPES.md.

- [x] **SCIM-01 [P2]** SCIM 2.0 provisioning API and bulk PATCH operations
  - Depends: LDAP-01
  - Suggested command: `cargo test --workspace scim`
  - Done when: Schema/filters/patch/deprovision tests.
  - Verified: `cargo test --workspace` and `runtime_regression.py --scim`. A mutation that skipped session deletion failed the suite. Evidence: evidence/SCIM-01/regressions.json. Docs: docs/SCIM.md.

- [x] **EXT-01 [P2]** Device authorization, PAR, DPoP, CIBA, exchange and advanced logout
  - Depends: OIDC-01
  - Suggested command: `cargo test --workspace oauth`
  - Done when: Protocol-specific positive, replay and client-auth test suites.
  - Verified (2026-10-30): six constrained profiles in docs/OAUTH-EXTENSIONS.md; 60 Rust tests, all 16 runtime suites, Chrome approval and a DPoP mutation check. Owner approved the restricted CIBA/exchange policies. Evidence: evidence/EXT-01/regressions.json.

- [ ] **OPER-01 [P2]** Metrics, structured audit, tracing, backup/recovery, HA, KMS/HSM
  - Depends: SEC-01
  - Suggested command: `docker compose config`
  - Done when: Disaster recovery runbook and exercise; security operations review.
  - Blocked: local metrics, tracing, backup/restore, API failover, OpenBao Transit unwrap, retention, and audit attribution pass (`scripts/kms_regression.py`, `scripts/audit_regression.py`, evidence/OPER-01/). New audit rows record operator or user, and ordinary update/delete/truncate are rejected. HTTPS Transit rotation, rewrap, and a local PostgreSQL 17 WAL recovery drill pass as of 2026-11-04. Local standby promotion, two-container writer reconnection, live API pool recovery after backend termination and across a local writer switch, and Docker Compose API health/authentication checks pass. Production key custody and recovery, deployment HA/PITR, an external tamper-evident audit sink, and independent operations review remain open. Docs: docs/OPERATIONS-RUNBOOK.md.

- [x] **COMPAT-01 [P1]** Pin Keycloak version, map full feature inventory and interoperability results
  - Depends: ADMIN-01, SAML-03, FED-OIDC, KERB-01, CLIENTS-01
  - Suggested command: `cargo test --workspace --all-targets`
  - Done when: Parity matrix links test evidence or documented intentional differences.
  - Verified: Keycloak 26.4.2 (`60dc235ca35db219c25f4ae601d5b91a9a7d31ee`) is a written reference. The suites start `target/debug/reference_idp` and do not pull or run a Keycloak image. `scripts/check_keycloak_matrix.py` requires every `Profile.java` feature, a difference or an existing evidence file, and rejects a Keycloak image in the SAML and broker scripts. Docs: docs/KEYCLOAK-COMPATIBILITY.md. Evidence: evidence/COMPAT-01/.

- [ ] **RELEASE-01 [P1]** Security review, conformance, release checklist and go/no-go
  - Depends: COMPAT-01, SEC-01
  - Suggested command: `cargo test --workspace --all-targets`
  - Done when: No outstanding critical defects, verified evidence, reviewer approval.
  - Blocked: build gate passed on 2026-11-02 (fmt, locked Clippy, 62 tests, route check, comparison inventory). Decision is no-go. Still blocked on independent reviewer approval, official OIDF and SAML conformance harnesses, and the OPER-01 production gates. Docs: docs/RELEASE-CHECKLIST.md. Evidence: evidence/RELEASE-01/.

- [ ] **UI-01 [P2]** Migrate browser-facing UI to Next.js and Material UI
  - Depends: ADMIN-01, FLOWS-01, EXT-01
  - Done when: Account/admin consoles and browser authentication, recovery, consent, required-action, MFA, device, CIBA, and logout screens render from Next.js with the shared Material UI theme; Rust API security checks remain enforced; frontend build and browser regressions pass. No Tailwind runtime or utility classes remain.
  - Evidence: `evidence/UI-01/`.

- [ ] **SAAS-01 [P2]** Implement verified self-service tenant onboarding with real API-backed owner console
  - Depends: SEC-01
  - Done when: Public onboarding atomically provisions an isolated tenant, realm, verified-email-gated owner, root organization, and least-privilege owner grant; abuse controls and negative tests pass; selected plan is stored without claiming billing/entitlements; Next.js signup and dashboard use same-origin APIs, show real authorized organization/user data, and fail closed for unauthenticated or unauthorized users.
  - Evidence: `evidence/SAAS-01/`. This task is not production-readiness or billing approval.
  - 2026-11-06: buyer-dashboard foundation is in progress. It adds owner-only plan requests, MAU recording, and realm-bound application creation; see `docs/SUBSCRIPTION-DASHBOARD-PLAN.md`. Docker/runtime acceptance evidence remains required.
  - 2026-11-06: console navigation and Home browser checks passed with API mocks. SAAS-01 remains implemented and unverified pending live runtime acceptance.
  - 2026-11-06: tenant and environment switching, audited promotion and rollback, live two-tenant isolation checks, and all eight frontend browser tests passed. Broader onboarding and billing acceptance remains open.
  - 2026-11-06: verified subscription notices, MAU thresholds, redirect editing, and secret rotation. The full dashboard acceptance scope remains open.
  - 2026-11-06: application lifecycle and scope assignment, OIDC integration settings, browser test callback, and tenant audit timeline implemented. Live HTTPS browser test and remaining delivery phases are open.
  - 2026-11-06: live HTTPS test login passed. Added scoped administration links from Users and Organizations. Remaining Identity operations and later phases stay open.
  - 2026-11-06: organization lifecycle and scoped team-role presets implemented. Custom team policy, membership transfer, and later dashboard phases remain open.
  - 2026-11-06: membership transfer passed live API checks after correcting the disposable owner fixture permissions. Custom team policy and later plan phases remain open.
  - 2026-11-06: began authentication and branding phase. Buyer dashboard now reads and updates the existing server-enforced realm authentication policy with audit attribution.
  - 2026-11-06: added an authorized tenant-role catalog and an accessible role-based MFA selector. Disposable API checks covered role isolation, authorization, accepted/rejected policy updates and audit attribution; all frontend regressions, including live HTTPS login, passed. Provider configuration, custom domains, billing, and broader SAAS-01 acceptance remain open.
  - 2026-11-06: added a live browser regression proving the signed-in buyer dashboard loads tenant summary, branding, and authentication policy/roles from the real disposable Rust API through the same-origin frontend proxy. The static homepage panel remains explicitly a design preview. Evidence: `evidence/SAAS-01/live-dashboard-api.json`.
  - 2026-11-06: replaced the Security menu's generic Planned state with a live policy posture view. Advanced attack protections and configurable controls were explicitly disclosed; broader SAAS-01 acceptance remains open.
  - 2026-11-07: added tenant-wide, audited API controls for password minimum length, session lifetime, and account failed-login lockout. Server-side enforcement, authorization, validation, audit attribution, dashboard behavior, and browser regressions pass. Evidence: `evidence/SAAS-01/security-policy-controls.json`. Broader SAAS-01 acceptance remains open.
  - 2026-11-07: added realm-wide Universal Login branding and completed application/organization override precedence. Owner-only APIs support read/write/clear with audit attribution; unknown and foreign targets fail closed. Disposable precedence and tenant-isolation checks, browser tests, live dashboard API test, HTTPS login, and webpack production build passed. Custom assets/domains and provider connections remain open. Evidence: `evidence/SAAS-01/branding-precedence.json`.
  - 2026-11-07: added owner-managed OIDC social/enterprise connections with guarded HTTPS discovery, encrypted client-secret storage, per-application assignments, audited mutations, and broker login enforcement. Disposable HTTPS provider/API checks and live browser/dashboard/HTTPS login regressions passed. Buyer-managed SAML/LDAP configuration, custom assets/domains, billing/entitlements, and broader onboarding acceptance remain open. Evidence: `evidence/SAAS-01/authentication-connections.json`.
  - 2026-11-07: added owner-managed realm PNG logos with strict size/dimension/CRC/decompression checks, public serving only while attached to an enabled realm, same-origin dashboard preview, live sign-in display, and audited upload/removal. Disposable API and HTTPS browser checks passed. Other asset types and verified custom domains remain open. Evidence: `evidence/SAAS-01/branding-logo-assets.json`.
  - 2026-11-07: added owner-managed custom-domain ownership verification using a random one-time HTTPS challenge through the guarded federation client. Challenge mismatch, unsafe hostname, tenant/realm boundary, duplicate hostname, delete, audit, and dashboard verification cases passed in the disposable regression. Verification does not provision ingress or certificates, so sign-in routing remains deployment work. Evidence: `evidence/SAAS-01/custom-domain-verification.json`.
  - 2026-11-07: added an existing-buyer sign-in entry from Plans, signup, and the dashboard. Buyers provide the realm ID from their workspace sign-in/verification link; the app validates it and routes through the existing identity login page back to the buyer dashboard. No email-based workspace lookup or arbitrary return URL is used. Browser regression, web typecheck, and production build passed. Evidence: `evidence/SAAS-01/buyer-sign-in-entry.json`.
  - 2026-11-07: updated buyer sign-in to accept the verified signup email and password without asking for a realm ID. The API resolves only one unambiguous active buyer account, selects its enabled primary realm, preserves account lockout and MFA, uses a keyed email throttle, and returns generic failures for missing/ambiguous accounts. Disposable API/browser, Rust build/fmt, and web build checks passed. If an email maps to multiple buyer workspaces, use that workspace's specific link. Evidence: `evidence/SAAS-01/buyer-email-password-login.json`.
  - 2026-11-07: Activity now shows readable sign-in labels, actor, browser, device, trusted client IP when available, and time; raw event codes and UUIDs are hidden. Disposable integration verified the configured IP header is accepted and spoofed `X-Forwarded-For` ignored; tenant/permission isolation, UI, and Docker health checks passed. Evidence: `evidence/SAAS-01/activity-device-browser-ip.json`.
  - 2026-11-07: Reworked public home and plan pages around the buyer path from tier selection to verified workspace, confidential OAuth application, authorization-code + PKCE token exchange, and dashboard governance. Added buyer-provided Free/Essentials/Professional/Enterprise USD pricing and MAU proposal, clearly marked draft. Paddle was selected, but checkout and paid entitlements remain pending Paddle price IDs and credentials. Browser checks passed. Evidence: `evidence/SAAS-01/public-buyer-journey.json`.
  - 2026-11-07: Added disabled-by-default Paddle checkout creation for Essentials/Professional and signed webhook handling with raw-body HMAC, five-second replay window, tenant-bound checkout correlation, exact price/transaction matching, event deduplication, and subscription lifecycle state. Before creating a transaction, the API also verifies the configured catalog price is active USD monthly at the supplied $35/$240 amount. Added dashboard checkout actions, OpenAPI docs, migration 0055, and sandbox setup guidance. Rust (67 tests), strict Clippy, web build, Playwright (11 passed/2 conditional skips), disposable 55-migration flow regression, and Docker health checks passed. Paddle API/sandbox fulfillment and paid entitlements remain unverified; checkout stays disabled. Evidence: `evidence/SAAS-01/paddle-billing-implementation.json`.
  - 2026-11-07: Replaced the Activity event cards with a semantic table for event, actor, browser, device, IP address, and time. The table scrolls within a labeled keyboard-focusable region on narrow screens. Typecheck/build passed; Playwright passed 11 tests with 2 conditional live-service skips; Docker health and Activity route returned 200. Evidence: `evidence/SAAS-01/activity-table.json`.
  - 2026-11-07: Added tenant-wide Activity overview cards for total users, applications, enabled API-capable OAuth clients, and buyer-managed connections. Counts use the caller's tenant and require tenant-root audit permission. Disposable regression verified exact counts, unauthorized denial, and cross-tenant isolation. Rust (67 tests), Clippy, frontend build, Playwright (11 passed/2 conditional skips), live HTTPS integration, and Docker health checks passed. Evidence: `evidence/SAAS-01/activity-overview-counts.json`.
  - 2026-11-07: Added tenant-scoped Activity analytics for daily active users, D1/D7 cohort retention, signups, and failed password logins, with accessible responsive graphs and expandable data tables. The disposable regression verifies count baselines, retention maturity, audit permission, and cross-tenant isolation; API, browser chart, live dashboard, HTTPS login, Rust tests, frontend build, and Clippy passed. Signups and failed-login history start at migration 0056; prior user creation times are not inferred. Docker was rebuilt; all four services are healthy, dashboard/API smoke checks passed, and migration 0056 is applied. Evidence: `evidence/SAAS-01/activity-analytics.json`.
  - 2026-11-07: Reorganized the Applications menu into Application, APIs, SSO Integration, and Application Profile. The sections lead to registration, OAuth token integration, OIDC connection assignment, and app-specific redirect/scope/secret/lifecycle controls. Frontend build, browser navigation/live-login regressions, and Docker health checks passed. Evidence: `evidence/SAAS-01/applications-submenu.json`.
  - 2026-11-07: Buyer email/password sign-in now lands on a tenant-isolated workspace chooser listing enabled environments; selecting a workspace opens its dashboard. Added tenant-bound API regression coverage, including unauthenticated and foreign-tenant denial and credential omission. Fixed MUI sidebar vertical flex sizing after browser diagnostics found the Applications submenu overlapping Activity/Authentication. Disposable runtime and live browser/HTTPS PKCE checks passed; web typecheck, Rust fmt/unit test, Docker build/health, and visual alignment check passed. Evidence: `evidence/SAAS-01/workspace-first-dashboard.json`. SAAS-01 remains open for billing entitlements and broader delivery/security acceptance.
  - 2026-11-07: Added a “Create another workspace” tile to the signed-in chooser. It opens the current tenant’s Organization Administration page, where the existing delegated realm-management flow creates additional workspaces in Development; the empty state links to first-workspace plan selection. Web typecheck/build, Docker rebuild/health, focused browser tests (2 passed), and live chooser inspection passed. Evidence: `evidence/SAAS-01/workspace-creation-entry.json`.
  - 2026-11-07: Workspace creation now offers Development, Testing, Staging, and Production; Development is the default and Production requires `admin:environments:promote`. Audited promotion/rollback supports staging/testing sources. Customer-facing dashboard, setup, branding, and creation copy now says “workspace”; API routes remain backward-compatible. Typecheck, format check, Docker web production build/health, and three focused browser tests passed. Backend tenant-isolation/production authorization regression was added but not run because the host Rust build is blocked by local libgssapi symbols. Evidence: `evidence/SAAS-01/workspace-environment-choices.json`.
  - 2026-11-07: Replaced the workspace chooser’s Organization Administration redirect with a focused creation dialog containing only name and environment. It checks workspace-management scope, gates Production in the UI, posts through the tenant-scoped admin endpoint, and refreshes the chooser after success. Typecheck, focused Playwright modal/payload check, Docker build, and web health passed. Evidence: `evidence/SAAS-01/workspace-creation-dialog.json`.
  - 2026-11-07: Reworked the model to project workspace → Development/Stage/UAT/Production environments. Each environment remains a separate realm for issuer, application, and sign-in configuration. Added migration 0058, tenant-scoped workspace APIs, Development-first creation, Production permission/audit handling, environment selection, and tenant-bound regression coverage. Removed the obsolete realm-creation console form and label-only transition endpoint; documented that users, organizations, roles, and memberships remain tenant-wide. Frontend build/typecheck, 3 focused Playwright tests, Rust formatting, Python syntax checks, Docker API/web builds, migration/backfill presence, service health, and page/API smoke checks passed. The API integration regression was not run. Evidence: `evidence/SAAS-01/workspace-environment-hierarchy.json`.
  - 2026-11-07: Successful email verification now opens a clear success page with a workspace-owner login action or a validated application sign-in destination. Added the success page to the Next.js proxy allowlist. Four recovery unit tests, web typecheck, two focused Playwright checks, API/web Docker builds, container health, API health, and the live success route passed. The full flows integration suite was not run. Evidence: `evidence/SAAS-01/email-verification-success.json`.

  - 2026-11-07: Refined the buyer dashboard drawer using the Minimal UI reference pattern: grouped sections, consistent MUI icons, a clear active state, nested application navigation, scrollable menu with anchored account settings, and a wider desktop rail. Preserved the dark theme and honest planned-state badges. Web typecheck and browser suite passed (12 passed, 2 conditional live-service skips); production Docker web rebuild is healthy and dashboard route returns 200. Evidence: `evidence/UI-01/grouped-navigation-drawer.json`. UI-01 remains implemented_unverified pending migration of remaining Rust-rendered authentication flows.

  - 2026-11-07: Replaced the custom application-registration inputs with standard MUI outlined TextFields, Checkbox/FormControlLabel, and Button. Typecheck, focused Playwright owner-dashboard/form assertions, production Docker web build/health, and live visual verification passed. Evidence: `evidence/UI-01/application-form-mui-inputs.json`.
  - 2026-11-07: Standardized visible fields throughout buyer dashboard, console, and browser authentication forms on common MUI TextField/select/checkbox controls; preserved validation and field behavior. Typecheck and full frontend Playwright suite passed (12 passed, 2 conditional skips). Docker build and dashboard health passed. Evidence: `evidence/UI-01/common-mui-controls.json`.
  - 2026-11-07: Removed custom MUI button theme overrides and migrated all custom native button elements to standard MUI Button components. Gated the buyer dashboard shell on authorized workspace data so unauthenticated/forbidden states never render the sidebar. Typecheck and frontend suite passed (12 passed, 2 conditional skips); Docker web build is healthy and live browser inspection confirmed no navigation while signed out. Evidence: `evidence/UI-01/default-mui-buttons.json`.
  - 2026-11-07: Replaced the desktop Hide menu control with a profile avatar linked to account settings and kept the permanent desktop sidebar; narrow screens use a navigation toggle. Typecheck, focused responsive dashboard regression, and Docker rebuild/health passed. The refreshed live browser session had expired and displayed the protected sign-in page without navigation. Evidence: `evidence/UI-01/profile-avatar-desktop-navigation.json`.

  - 2026-11-07: Shared emerald MUI theme and semantic tokens now cover all Next.js UI sections; Rust native fallbacks use CSS generated from the same palette. Buyer branding remains configurable. Typecheck and frontend suite passed (15 passed, 2 conditional skips). Evidence: `evidence/UI-01/shared-green-theme.json`.
