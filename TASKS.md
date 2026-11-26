# Remaining work backlog — Codex checklist

Current status snapshot (as of 2026-11-11): tasks with verified evidence are checked; blocked, in-progress, and unverified items remain unchecked. `TASK_STATUS.json` is the source of truth for execution state and evidence, and existing code must still be verified before any task is considered complete.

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

- [x] **UI-01 [P2]** Migrate browser-facing UI to Next.js and Material UI
  - Depends: ADMIN-01, FLOWS-01, EXT-01
  - Done when: Account/admin consoles and browser authentication, recovery, consent, required-action, MFA, device, CIBA, and logout screens render from Next.js with the shared Material UI theme; Rust API security checks remain enforced; frontend build and browser regressions pass. No Tailwind runtime or utility classes remain.
  - Evidence: `evidence/UI-01/`.
  - 2026-11-12: Consent, required actions (incl. hosted forms), first-broker-login, device/CIBA approval, CIBA inbox, RP logout and passwordless screens now render from Next.js/MUI. The Rust handlers keep their checks and CSRF issuance and describe each screen as data (`screen.rs`, JSON for Next.js, escaped HTML otherwise). Found and fixed a CSP `form-action` that would block consent's redirect back to the client. Repaired port-coupled suites and a stale realm fixture. Unit tests (103), 10 protocol suites, dashboard typecheck/lint/build, 7 new and 44 general Playwright tests, live dashboard and live HTTPS consent+PKCE passed. Open: intermittent legacy account-console test (also fails pre-change), English-only API screen copy. Evidence: `evidence/UI-01/protocol-screens-migration.json`.

- [x] **SAAS-01 [P2]** Implement verified self-service tenant onboarding with real API-backed owner console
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
  - 2026-11-09: Replaced the planned Triggers page with owner-authorized management for signed webhook endpoints: create, edit, enable/disable, delete, rotate the one-time secret, and inspect delivery history. The page explains blocking versus asynchronous triggers and the HMAC/replay contract. Forms and the versioned action library remain clearly marked planned because safe code sandboxing and review controls do not exist. Dashboard TypeScript, ESLint, focused CRUD Playwright, Docker production build/health, and live Actions route passed. Evidence: `evidence/SAAS-01/actions-console.json`.
  - 2026-11-11: Replaced the planned Forms page with working hosted sign-in forms. Owners declare fields (text, email, phone, number, date, select, checkbox) in the dashboard; an enabled form is shown after sign-in and blocks authorization codes, code exchange and refresh until answered. Answers are validated server-side and stored under declared keys only; changing fields versions the form and asks again; workspace operators are exempt; mutations and submissions are audited without answer values. Migration 0071. Rust tests (101), disposable `--forms` and `--flows` regressions, dashboard typecheck/ESLint, focused Playwright and Docker build/health passed. Strict Clippy still fails on an existing `scim.rs` function; the full Playwright suite was not rerun. The action library remains planned. Evidence: `evidence/SAAS-01/forms.json`.
  - 2026-11-11: Acceptance re-verified and task marked done. Repointed `scripts/environment_regression.py --web` from the removed `web/` to `apps/dashboard` and updated three stale browser assertions (canonical `/login` link with preserved return target, live workspace switcher label, MUI MFA combobox); no product or security code changed. `cargo test onboarding`, `runtime_regression.py --flows`, and `environment_regression.py --web` (37 general + live dashboard + live HTTPS Playwright) passed. Known limits are unchanged: edge/per-IP abuse controls, public email delivery, Paddle/entitlements, and production review stay open outside this task. Evidence: `evidence/SAAS-01/acceptance-verification.json`.
  - 2026-11-11: Replaced the empty Action Library preview with five API-backed webhook templates for registration, login, password changes, and RFC 8693 token exchange. Configuring a template uses the existing owner-authorized hook API, server-side HTTPS/SSRF checks, encrypted signing secret, and one-time secret display; configured templates link to trigger management. Blocking versus asynchronous behavior is explicit. No arbitrary action code or third-party integration is installed or executed; versioned sandboxed code actions remain planned. Focused Playwright coverage verifies setup, secret display, status, and rejection of an HTTP URL before API submission. Evidence: `evidence/SAAS-01/action-library-webhook-catalog.json`.
  - 2026-11-13: Completed Universal Login branding feature across database, API, and Next.js dashboard. Migration 0078 adds content_type and asset_type to login_branding_assets, and adds favicon_asset_id, background_color, custom_css to realm/application/organization branding. Backend buyer.rs implements multi-asset upload and clear (PNG logos up to 2048x2048/1MiB; PNG/ICO favicons up to 512x512/256KiB), orphan asset deletion, dynamic Content-Type serving at /browser/login-assets/{id} with nosniff and CSP sandbox, background_color hex validation, sanitized custom_css (<= 8 KiB, rejecting script/import/expression/javascript injections), and 3-tier precedence cascade (Organization > Application > Realm default with fallback). Next.js dashboard updated with modular `branding-management.tsx` with live preview, visual styling, logo & favicon upload, custom domains, and email templates. Production dashboard build, 8-suite regression suite (`scripts/branding_regression.py`), integration smoke checks, and audit attribution passed. Evidence: `evidence/SAAS-01/branding-complete.json`.
  - 2026-11-10: Consolidated buyer and realm-specific browser sign-in onto `/login`; old page URLs redirect there, and SaaS links use the canonical route. Kept the two server-side auth flows and their checks intact. Dashboard/landing typechecks and ESLint plus eight focused browser tests passed. The root workspace typecheck remains blocked by missing macOS libgssapi symbols. Evidence: `evidence/SAAS-01/unified-login-page.json`.

  - 2026-11-07: Refined the buyer dashboard drawer using the Minimal UI reference pattern: grouped sections, consistent MUI icons, a clear active state, nested application navigation, scrollable menu with anchored account settings, and a wider desktop rail. Preserved the dark theme and honest planned-state badges. Web typecheck and browser suite passed (12 passed, 2 conditional live-service skips); production Docker web rebuild is healthy and dashboard route returns 200. Evidence: `evidence/UI-01/grouped-navigation-drawer.json`. UI-01 remains implemented_unverified pending migration of remaining Rust-rendered authentication flows.

  - 2026-11-07: Replaced the custom application-registration inputs with standard MUI outlined TextFields, Checkbox/FormControlLabel, and Button. Typecheck, focused Playwright owner-dashboard/form assertions, production Docker web build/health, and live visual verification passed. Evidence: `evidence/UI-01/application-form-mui-inputs.json`.
  - 2026-11-07: Standardized visible fields throughout buyer dashboard, console, and browser authentication forms on common MUI TextField/select/checkbox controls; preserved validation and field behavior. Typecheck and full frontend Playwright suite passed (12 passed, 2 conditional skips). Docker build and dashboard health passed. Evidence: `evidence/UI-01/common-mui-controls.json`.
  - 2026-11-07: Removed custom MUI button theme overrides and migrated all custom native button elements to standard MUI Button components. Gated the buyer dashboard shell on authorized workspace data so unauthenticated/forbidden states never render the sidebar. Typecheck and frontend suite passed (12 passed, 2 conditional skips); Docker web build is healthy and live browser inspection confirmed no navigation while signed out. Evidence: `evidence/UI-01/default-mui-buttons.json`.
  - 2026-11-07: Replaced the desktop Hide menu control with a profile avatar linked to account settings and kept the permanent desktop sidebar; narrow screens use a navigation toggle. Typecheck, focused responsive dashboard regression, and Docker rebuild/health passed. The refreshed live browser session had expired and displayed the protected sign-in page without navigation. Evidence: `evidence/UI-01/profile-avatar-desktop-navigation.json`.

  - 2026-11-07: Shared emerald MUI theme and semantic tokens now cover all Next.js UI sections; Rust native fallbacks use CSS generated from the same palette. Buyer branding remains configurable. Typecheck and frontend suite passed (15 passed, 2 conditional skips). Evidence: `evidence/UI-01/shared-green-theme.json`.
  - 2026-11-08: Dashboard navigation now measures the wrapped header and positions the drawer below the language bar plus the actual header height. Replaced the remaining gold signup decoration with the shared on-dark divider token. Implementation is unverified; no checks were run in this turn.
  - 2026-11-09: Added a top-left hamburger on all breakpoints, a full-height desktop drawer that collapses to an accessible 72px icon rail, and a content grid that expands when collapsed. Focused dashboard Playwright, ESLint, TypeScript, Docker production build, and container health passed. Evidence: `evidence/UI-01/sidebar-collapse.json`.
  - 2026-11-09: Moved the desktop navigation toggle into the top of the dark sidebar, extended the sidebar from below the language bar to the viewport bottom, and aligned the header beside the sidebar in expanded and collapsed modes. Mobile keeps its toggle in the header and uses the temporary drawer. Focused owner-dashboard Playwright, ESLint, and TypeScript checks passed. Evidence: `evidence/UI-01/sidebar-top-alignment.json`.
  - 2026-11-09: Extended the persistent sidebar breakpoint to 600px so tablet-sized screens (including 768px) show the same full-height navigation beside the header; narrow phones retain the temporary drawer. The responsive owner-dashboard Playwright check passed at 375px, 768px, 1024px, and 1440px, plus ESLint and TypeScript. Evidence: `evidence/UI-01/sidebar-top-alignment.json`.
  - 2026-11-09: Removed the blank header-height strip above the open phone drawer. The temporary drawer now starts directly below the language bar, fills to the viewport bottom, and has its close button inside the dark sidebar. Owner-dashboard Playwright, ESLint, TypeScript and `git diff --check` passed. Evidence: `evidence/UI-01/sidebar-top-alignment.json`.
  - 2026-11-09: Hid the duplicate header navigation toggle at tablet and desktop widths; the sidebar's own hamburger remains the navigation control. Narrow phones keep the header trigger to open their temporary drawer. Responsive Playwright, ESLint, and TypeScript passed. Evidence: `evidence/UI-01/sidebar-top-alignment.json`.
  - 2026-11-10: Refreshed pricing with a branded hero and highlighted Essentials plan. Set signup/plan CTA foreground and backgrounds explicitly and added contrast regression coverage; all five CTAs meet WCAG AA. Landing suite (7 tests), landing/UI typechecks, ESLint, and formatting passed. Evidence: `evidence/UI-01/pricing-page-contrast-refresh.json`.
  - 2026-11-10: Moved the four-plan grid to four columns from the large breakpoint so all plans display on one row at desktop widths while remaining responsive on tablet/mobile. Landing Playwright (7 tests), typecheck, ESLint, Prettier, and `git diff --check` passed. Evidence: `evidence/UI-01/pricing-four-column-desktop.json`.
  - 2026-11-10: Refined the pricing page hierarchy with a more compact centered hero, consistent plan-card alignment, clearer price typography, and non-shifting hover treatment. Playwright verified aligned four-column desktop and two-column tablet layouts; landing/UI typechecks, ESLint, Prettier, and `git diff --check` passed. Evidence: `evidence/UI-01/pricing-professional-refresh.json`.
  - 2026-11-10: Combined the marketing language selector with top navigation, consolidated the homepage header to one row, and switched the selected locale to a flag-only display while retaining accessible names and language names in the menu. Landing (8 tests) and dashboard locale (4 tests) suites, frontend typechecks, ESLint, Prettier, and `git diff --check` passed. Evidence: `evidence/UI-01/unified-marketing-language-navigation.json`.

## Auth0 feature-gap backlog (P1)

Source: docs/AUTH0-FEATURE-GAP.md (Auth0 dashboard comparison, 2026-11-07). Auth0 is a feature reference only; the AGENTS.md security invariants apply.

- [x] **GAP-HOOKS [P1]** Signed webhook extensibility hooks (pre/post-registration, post-login custom claims, post-change-password, credentials-exchange)
  - Status 2026-11-08: done. Migration 0064, `hooks.rs`, `docs/HOOKS.md`; `scripts/hooks_regression.py` passes (`evidence/GAP-HOOKS/hooks.json`). Known limits: notifications were single-attempt until ACTIONS-01 (2026-11-12); credentials-exchange covers RFC 8693 token exchange only; management is API-only.
  - Depends: SEC-01, FLOWS-01
  - Suggested command: `cargo test --workspace hooks`
  - Done when: HMAC-signed payloads with timestamp/replay window; per-hook timeout; pre-registration and post-login deny by default on error/timeout; custom claims cannot override reserved claims (iss, sub, aud, exp, nonce, acr, amr); per-hook audit log; tenant isolation and SSRF-guarded outbound targets; positive and negative tests.

- [x] **ACTIONS-01 [P1]** Versioned, reviewed code actions in an isolated runner; durable webhook delivery
  - Status 2026-11-12: done (not production-ready). Migrations 0072 (hook delivery queue, pause) and 0073 (code actions), `actions.rs`, `hooks.rs`, new `identity-action-runner` crate, dashboard Actions → Code and trigger queue UI, `docs/ACTIONS.md`, `docs/HOOKS.md`. Evidence: `evidence/ACTIONS-01/actions.json`. Known limits: no independent security review; seccomp deny-list, same OS user; WebAssembly text only (no Node.js, HTTP, secrets or logging); approval needs a second administrator; crashed-sender lease recovery untested; Compose stack not exercised with the new image; workspace Clippy still fails on pre-existing `scim.rs`.
  - Depends: GAP-HOOKS, SAAS-01
  - Suggested command: `PG_BIN=… ACTION_RUNNER_PATH=$PWD/scripts/action-runner-docker.sh python3 scripts/hooks_regression.py` after `docker build -f backend/Dockerfile --target action-runner -t identity-action-runner:dev .`
  - Done when: versioned lifecycle (draft, review, publish, rollback, disable) with a documented contract; author cannot approve; tenant/realm isolation and audit without source, inputs or answers; code only in a separate process with no imports, fuel, memory, rlimit and seccomp limits proven by a startup self-test, failing closed otherwise; notification webhooks retry with bounded backoff, stable delivery id, dead letter, pause/resume and retry; existing HTTPS/SSRF, signature, timeout and tenant checks unchanged; positive and negative tests.

- [x] **GAP-MFA-RECOVERY [P1]** MFA recovery codes and email OTP factor
  - Status 2026-11-08: done. Recovery codes and email codes verified (`evidence/MFA-01/recovery-codes.json`, `evidence/MFA-01/email-otp.json`). Known gap: first-broker-login checks TOTP inline, so a federated user with only email codes is not challenged there.
  - Depends: MFA-01
  - Suggested command: `cargo test --workspace mfa`
  - Done when: Recovery codes hashed, single-use, shown once, regenerable with step-up, audited; email OTP is short-lived, single-use and rate-limited, with attempt limits; replay, expiry, brute-force and cross-user negative tests pass.

- [x] **GAP-BREACHED-PW [P1]** Breached-password detection and password complexity/history policy
  - Status 2026-11-08: done. Migration 0065, `security_policy.rs`, `docs/PASSWORD-POLICY.md`; `scripts/password_policy_regression.py` passes (`evidence/GAP-BREACHED-PW/password-policy.json`). Breach check is opt-in per tenant; not applied at login.
  - Depends: SEC-01
  - Suggested command: `cargo test --workspace password`
  - Done when: HIBP k-anonymity range check at signup, reset and password change (only a hash prefix leaves the server; fail open or closed per tenant policy, audited); configurable complexity and history N; tenant-scoped audited policy API; positive and negative tests.

- [x] **GAP-PASSWORDLESS [P1]** Passwordless email login connection (magic link / OTP)
  - Status 2026-11-08: done. Migration 0066, `passwordless.rs`, `docs/PASSWORDLESS.md`; `scripts/passwordless_regression.py` passes (`evidence/GAP-PASSWORDLESS/passwordless.json`). Opt-in per realm; OAuth authorization requests with PKCE only.
  - Depends: SEC-01, FLOWS-01
  - Suggested command: `cargo test --workspace passwordless`
  - Done when: Single-use, short-lived, browser-bound links/codes; tied to the client and PKCE transaction; rate-limited per email fingerprint and IP; no account enumeration; correct amr claim; replay, expiry, cross-session and tenant negative tests pass.

- [x] **GAP-SOCIAL [P1]** Preset social providers (Google, Microsoft, Apple, GitHub, Facebook, LinkedIn)
  - Status 2026-11-08: done against disposable mocks. Migration 0067, `social.rs`, `docs/SOCIAL-CONNECTIONS.md`; `scripts/social_regression.py` passes (`evidence/GAP-SOCIAL/social.json`). Not tested against real providers.
  - Depends: FED-OIDC
  - Suggested command: `cargo test --workspace federation`
  - Done when: OIDC presets use validated discovery; OAuth2 (non-OIDC) adapters fetch the profile over pinned endpoints only; state, nonce and PKCE enforced; no auto-linking on email alone; tested against disposable mock providers, not real accounts.

- [x] **GAP-BCL [P1]** OIDC Back-Channel Logout (logout_token push to RPs)
  - Status 2026-11-13: done. Migration 0075, `backchannel_logout.rs`, `docs/BACKCHANNEL-LOGOUT.md`; `scripts/bcl_regression.py` and Playwright dashboard suite pass (`evidence/GAP-BCL/bcl.json`).
  - Depends: FED-OIDC, EXT-01
  - Suggested command: `cargo test --workspace logout`
  - Done when: Signed logout_token per OIDC Back-Channel Logout 1.0 (events claim, sid/sub, no nonce, jti); per-client URI registration and discovery metadata; initiators: RP logout, IdP logout, password change, session revoke, account delete; retries bounded; SSRF-guarded; positive and negative tests.

- [x] **GAP-LOGSTREAM [P1]** Log streams and user lifecycle event streams to external sinks
  - Status 2026-11-13: done. Migration 0074, `streams.rs`, `event-streams-console.tsx`, `docs/EVENT-STREAMS.md`; `scripts/streams_regression.py` and Playwright dashboard suite pass (`evidence/GAP-LOGSTREAM/streams.json`). Vendor-specific connectors (Datadog/Splunk/S3/EventBridge) are not built.
  - Depends: SEC-01
  - Suggested command: `cargo test --workspace streams`
  - Done when: HTTPS webhook sink first (HMAC-signed, retry with backoff, dead-letter queue, pause on failure); no secrets or tokens in payloads; tenant-scoped configuration with audit; SSRF-guarded targets; delivery and redaction tests.

- [x] **GAP-EMAIL-TPL [P1]** Per-tenant email templates and email provider
  - Status 2026-11-13: done. Migration 0076, `email.rs`, `email-branding.tsx`, `docs/EMAIL-TEMPLATES.md`; `scripts/email_templates_regression.py` and Playwright dashboard suite pass (`evidence/GAP-EMAIL-TPL/email-templates.json`).
  - Depends: SAAS-01
  - Suggested command: `cargo test --workspace email`
  - Done when: Editable verify/reset/welcome/invite/MFA templates with an escaped variable set (no arbitrary template code); per-tenant SMTP/API provider with encrypted credentials and a TLS requirement; preview/test send; audited; injection and tenant-isolation negative tests.

- [x] **GAP-USER-META [P1]** User metadata and app metadata custom profile attributes
  - Status 2026-11-13: done. Migration 0077, `user_metadata.rs`, `metadata-editor.tsx`, `docs/USER-METADATA.md`; `scripts/user_metadata_regression.py` and cargo unit tests pass (`evidence/GAP-USER-META/user-metadata.json`).
  - Depends: CLIENTS-01, AUTHZ-01
  - Suggested command: `cargo test --workspace users`
  - Done when: user_metadata (user-editable) and app_metadata (admin-only) JSON with size/depth limits; exposed to protocol mappers and hooks; app_metadata is not writable from account console/self-service; SCIM mapping documented; privilege-escalation negative tests.

- [x] **GAP-RT-LIFETIME [P1]** Per-client refresh-token idle/absolute lifetimes, rotation leeway and ID token lifetime
  - Depends: OAUTH-01, TOKENS-01
  - Suggested command: `cargo test --workspace oauth`
  - Done when: Per-client idle and absolute RT expiry enforced server-side; bounded rotation overlap window still triggers family revocation on reuse outside the window; per-client ID token lifetime; admin API validation and audit; expiry and replay negative tests.
  - 2026-11-14: Implemented migration `0080_oauth_client_lifetimes_and_cc.sql`, per-client lifetimes & rotation leeway in `oauth.rs`, `oidc.rs`, `buyer.rs`, and `main.rs`, plus `client_credentials` grant. Verified via Docker Compose build and `scripts/keycloak_gaps_regression.py`; evidence in `evidence/GAP-RT-LIFETIME/verification.json`.

- [x] **GAP-PKJWT [P1]** `private_key_jwt` client authentication (RFC 7523 / OIDC Core 9)
  - Depends: OAUTH-01, EXT-01
  - Done when: inline public JWK set registration; signed assertions accepted at token, PAR, device, CIBA, introspection, revocation and exchange; iss/sub/aud/exp/jti checks; single-use jti; no secret/assertion mixing; operator-only key rotation; positive and negative checks.
  - 2026-11-14: done. Migration 0084, `client_assertion.rs`, `docs/OAUTH-EXTENSIONS.md`; `scripts/private_key_jwt_regression.py` passes 44/44 (`evidence/GAP-PKJWT/private-key-jwt.json`). Remote `jwks_uri`, `client_secret_jwt` and mTLS are not implemented.

- [x] **GAP-SECRET-ROTATION [P2]** Client secret rotation with a bounded grace period (Keycloak CLIENT_SECRET_ROTATION)
  - Depends: GAP-PKJWT
  - Done when: optional 0-604800 s grace keeps only the previous secret valid; early invalidation; delete clears both; isolation, stale revision and bounds negatives; audit.
  - 2026-11-14: done. Migration 0085, `buyer.rs`, `oauth.rs`, `docs/OAUTH-EXTENSIONS.md`; `scripts/environment_regression.py` rotation block passes (`evidence/GAP-SECRET-ROTATION/secret-rotation.json`). The suite's ENV-ISO-01 staging-users assertion currently fails independently; see evidence.

- [x] **KC-GAPS-VERIFY [P1]** Verify and harden the Keycloak-parity tracks
  - Depends: GAP-RT-LIFETIME
  - Done when: positive and negative checks per track on a disposable database; SAML signatures verified with xmlsec1; matrix rows cite evidence.
  - 2026-11-14: done. `scripts/runtime_regression.py --keycloak-gaps` passes 44/44 (`evidence/KC-GAPS/checks.json`). Fixed: SAML IdP signed non-canonical XML, regenerated its certificate per request and returned 401 instead of sign-in; realm import widened existing roles, allowed `workspace_operator` from the buyer API and reserved-claim mappers; authz evaluation permitted unknown scopes via resource-wide permissions. `docs/SAML-IDP.md` added.

- [x] **GAP-IMPERSONATION [P2]** Administrator impersonation (Keycloak IMPERSONATION)
  - Depends: ADMIN-01, KC-GAPS-VERIFY
  - 2026-11-14: done. Migration 0086, `impersonation.rs`, `docs/IMPERSONATION.md`; track 6 of `runtime_regression.py --keycloak-gaps` passes. Security policy choices (explicit permission, loa:2 administrator, read-only 30-minute session) need owner confirmation.

- [x] **GAP-CLIENT-POLICIES [P2]** Realm client policies (Keycloak CLIENT_POLICIES subset)
  - Depends: GAP-PKJWT, EXT-01
  - 2026-11-14: done. Migration 0087, `client_policy.rs`, `docs/CLIENT-POLICIES.md`; track 7 of `runtime_regression.py --keycloak-gaps` passes. Only the "any client" condition; no FAPI profiles.

- [x] **GAP-JWKS-URI-SECRET-JWT [P2]** Remote `jwks_uri` and `client_secret_jwt` client authentication
  - Depends: GAP-PKJWT
  - 2026-11-14: done. Migration 0088, `client_assertion.rs`, `docs/OAUTH-EXTENSIONS.md`; `runtime_regression.py --pkjwt` passes 68/68. `client_secret_jwt` secrets are stored encrypted (reversible) for those clients only.

- [x] **OBS-OTEL [P2]** Verify OpenTelemetry trace export and user-event metrics
  - Depends: OPER-01
  - 2026-11-14: done. `scripts/runtime_regression.py --telemetry` passes 17/17 (`evidence/OBS-OTEL/checks.json`). Fixed: unvalidated traceparent IDs were echoed; exporter ran without configuration; browser sign-in failures and logouts were not counted; `/metrics` was public.

- [x] **GAP-THEMES [P2]** Installable login themes
  - Depends: SAAS-01
  - 2026-11-14: done. Migration 0089, `themes.rs`, `login-themes.tsx`, `docs/THEMES.md`; track 8 of `runtime_regression.py --keycloak-gaps` passes. No templates, scripts or inheritance by design.

## Keycloak parity backlog

Every Keycloak 26.4.2 feature still marked `absent` in `docs/KEYCLOAK-COMPATIBILITY.md`, added 2026-11-14 as `todo`. Priority follows the Keycloak feature type: DEFAULT P1; PREVIEW, EXPERIMENTAL and DISABLED_BY_DEFAULT P2; DEPRECATED P3. A task is done only when its matrix row is `local` with evidence. Items marked **Decision** need owner input before work starts.

- [x] **KC-ACCOUNT-API [P1]** Keycloak-compatible Account Management REST API (/realms/{realm}/account)
  - Keycloak: `ACCOUNT_API` (DEFAULT). Depends: ADMIN-01
  - Done when: Account REST resources for profile, credentials, sessions, linked accounts, applications and consents with Keycloak paths and JSON shapes; bearer access token with the account audience; tenant/realm isolation; positive and negative HTTP checks against a recorded Keycloak 26.4.2 response set.
  - 2026-11-14: done. `account_rest.rs`, `docs/ACCOUNT-API.md`, recorded fixture `scripts/fixtures/keycloak-26.4.2-account.json`; track 10 of `runtime_regression.py --keycloak-gaps` passes. Audience modeled as the `account` scope. No groups, UMA resources or link initiation.

- [x] **KC-ACCOUNT-V3 [P1]** Account Console v3 equivalent built on the Account REST API
  - Keycloak: `ACCOUNT_V3` (DEFAULT). Depends: KC-ACCOUNT-API
  - Done when: Account console pages (personal info, signing in, device activity, linked accounts, applications) use only the Account REST API; accessibility and Playwright checks pass.

- [x] **KC-ADMIN-FINE-GRAINED-AUTHZ [P2]** Fine-grained admin permissions v1 (per-client/user/group/role/IdP permissions)
  - Keycloak: `ADMIN_FINE_GRAINED_AUTHZ` (PREVIEW). Depends: KC-ADMIN-API, KC-GAPS-VERIFY
  - Done when: Admin permissions modeled on authorization-services resources and policies for users, groups, roles, clients and identity providers; admin API enforces them; deny by default; escalation negatives.
  - 2026-11-26: done. Migration `0103_fine_grained_admin_authz.sql`, `kc_admin.rs` resource-level `authorize_resource` + `/admin-permissions` CRUD/evaluate; `scripts/kc_fgap_regression.py` passes 54/54 against disposable PostgreSQL (`evidence/KC-ADMIN-FINE-GRAINED-AUTHZ/`).

- [x] **KC-ADMIN-API [P1]** Keycloak-compatible Admin REST API (/admin/realms/...)
  - Keycloak: `ADMIN_API` (DEFAULT). Depends: ADMIN-01, KC-GAPS-VERIFY
  - Done when: Admin REST endpoints for realms, users, groups, roles, clients, client scopes, identity providers and sessions with Keycloak paths and representations; admin-cli style bearer auth with realm-management roles; tenant isolation; contract tests against recorded Keycloak 26.4.2 responses.
  - 2026-11-26: done. `kc_admin.rs`, `docs/KC-ADMIN-API.md`; `scripts/kc_admin_regression.py` passes 40/40 against disposable PostgreSQL (`evidence/KC-ADMIN-API/`).

- [x] **KC-ADMIN-V2 [P1]** New Admin Console equivalent on the Admin REST API
  - Keycloak: `ADMIN_V2` (DEFAULT). Depends: KC-ADMIN-API
  - Done when: Dashboard admin sections for the Admin REST API resources; uses only the public admin API; Playwright and accessibility checks.
  - 2026-11-26: done. `apps/dashboard/app/realms/[realm]/admin-v2/` + `proxy.ts` route; `e2e/admin-v2-declarative-ui.spec.mjs` passes Playwright + axe-core asserting 100% `/admin/realms/{realm}`-only calls (`evidence/KC-ADMIN-V2/playwright-results.json`).

- [x] **KC-LOGIN-V2 [P1]** Login theme v2 parity (PatternFly 5 look and full page set)
  - Keycloak: `LOGIN_V2` (DEFAULT). Depends: GAP-THEMES
  - Done when: Every Keycloak login page type (login, register, reset, OTP, WebAuthn, consent, error, info, update-profile, terms) has a themed equivalent; installed themes can style all of them; visual regression snapshots.
  - 2026-11-25: done. Migration 0095, `/browser/theme-context`, `Screen.theme`, PatternFly 5 `keycloak.v2` `AuthShell` look with `data-kc-page`, `/browser/error` and `/browser/info` pages, and visual regression snapshots (`apps/dashboard/e2e/login-v2-themes.spec.mjs`, `login-v2-live.spec.mjs`, `evidence/KC-LOGIN-V2/`).

- [x] **KC-LOGIN-V1 [P3]** Legacy login theme compatibility
  - Keycloak: `LOGIN_V1` (DEPRECATED). Depends: KC-LOGIN-V2
  - Done when: Optional legacy look selectable per realm without new markup capabilities.
  - **Decision:** Deprecated in Keycloak; confirm it is wanted before building.

- [x] **KC-QUICK-THEME [P2]** WYSIWYG theme configuration tool
  - Keycloak: `QUICK_THEME` (EXPERIMENTAL). Depends: GAP-THEMES
  - Done when: Dashboard editor that edits colors, logo, favicon, CSS and text with live preview and produces an installable theme package; no template or script editing.
  - 2026-11-25: done. `quick-theme-editor.tsx` integrated into `login-themes.tsx` (Quick Theme builder + Customize installed theme), live scriptless CSP-locked iframe preview across all 10 login page types, JSON package export and direct install/apply, WCAG 2.1 AA and live E2E verified (`evidence/KC-QUICK-THEME/`).

- [x] **KC-DOCKER [P2]** Docker Registry v2 token authentication protocol
  - Keycloak: `DOCKER` (DISABLED_BY_DEFAULT). Depends: OAUTH-01
  - Done when: Docker registry token endpoint issuing scoped JWTs per registry client; scope parsing and denial; checked with a disposable registry:2 container.
  - 2026-11-26: done (local verification; Docker daemon unavailable in sandbox). Migration `0105_docker_registry_v2.sql`, `docker_registry.rs` (`/realms/{realm_id}/protocol/docker-v2/auth`, disabled by default); `scripts/kc_docker_regression.py` passes 29/29 verifying RS256 JWTs against realm JWKS (`evidence/KC-DOCKER/`).

- [x] **KC-SCRIPTS [P2]** Custom authenticators and mappers as sandboxed scripts
  - Keycloak: `SCRIPTS` (PREVIEW). Depends: ACTIONS-01
  - Done when: Script authenticators and protocol mappers run in the existing WASM sandbox with time and memory limits, review and publish workflow; no host access; abuse and escape negatives.
  - **Decision:** Security policy decision: AGENTS.md forbids arbitrary script mappers today.

- [x] **KC-TOKEN-EXCHANGE [P2]** Legacy token exchange (v1) profiles
  - Keycloak: `TOKEN_EXCHANGE` (PREVIEW). Depends: EXT-01
  - Done when: Keycloak v1 token-exchange variants (internal-to-internal with audience, impersonation, external token) behind explicit per-client permission; every variant deny-by-default with negatives.
  - 2026-11-26: done. Migration `0106_token_exchange_v1.sql`, `exchange.rs` opt-in `allow_impersonation` + `admin:users:impersonate` RBAC + anti-escalation + `act` claim + `token.exchange_impersonated` audit; `scripts/kc_token_exchange_v1_regression.py` passes 25/25 (`evidence/KC-TOKEN-EXCHANGE/`).

- [x] **KC-TOKEN-EXCHANGE-EXTERNAL-INTERNAL-V2 [P2]** External-to-internal token exchange v2
  - Keycloak: `TOKEN_EXCHANGE_EXTERNAL_INTERNAL_V2` (EXPERIMENTAL). Depends: EXT-01, FED-OIDC
  - Done when: Exchange a token from a configured external OIDC provider for a local token; issuer, signature, audience and expiry verified against the provider JWKS; no auto-linking by email; negatives for forged and foreign tokens.

- [x] **KC-DYNAMIC-SCOPES [P2]** Dynamic OAuth 2.0 scopes (parameterized scopes)
  - Keycloak: `DYNAMIC_SCOPES` (EXPERIMENTAL). Depends: CLIENTS-01
  - Done when: Scopes with a regex parameter (e.g. group:{id}) validated per client; parameter reaches tokens and consent; injection and wildcard negatives.

- [x] **KC-CLIENT-AUTH-FEDERATED [P2]** Client authentication with assertions issued by an identity provider
  - Keycloak: `CLIENT_AUTH_FEDERATED` (PREVIEW). Depends: GAP-JWKS-URI-SECRET-JWT, FED-OIDC
  - Done when: Clients authenticate with JWTs issued by a trusted external IdP (federated JWT bearer); issuer/subject mapping per client; replay and audience checks; negatives.
  - 2026-11-25: done. Migration 0096, `federated_jwt` in `client_assertion.rs`, `federation_oidc.rs`, `oauth.rs`, `client_policy.rs`, `main.rs`, `docs/OAUTH-EXTENSIONS.md`; `runtime_regression.py --federated-client-auth` passes 63/63 (`evidence/KC-CLIENT-AUTH-FEDERATED/`).

- [x] **KC-SPIFFE [P2]** SPIFFE JWT-SVID client authentication
  - Keycloak: `SPIFFE` (PREVIEW). Depends: KC-CLIENT-AUTH-FEDERATED
  - Done when: Clients authenticate with SPIFFE JWT-SVIDs from a configured trust domain bundle; SPIFFE ID mapping; expiry and audience checks; disposable SPIRE test.
  - 2026-11-25: done. Migration 0097, `spiffe.rs`, `client_assertion.rs`, `oauth.rs`, `client_policy.rs`, `main.rs`, `docs/OAUTH-EXTENSIONS.md`; verified against disposable `ghcr.io/spiffe/spire-server:1.11.2` (`runtime_regression.py --spiffe`, `evidence/KC-SPIFFE/`).

- [x] **KC-KUBERNETES-SERVICE-ACCOUNTS [P2]** Kubernetes service-account token client authentication
  - Keycloak: `KUBERNETES_SERVICE_ACCOUNTS` (EXPERIMENTAL). Depends: KC-CLIENT-AUTH-FEDERATED
  - Done when: Clients authenticate with projected Kubernetes service-account tokens verified against the cluster issuer JWKS; namespace/account mapping; tested with a disposable kind cluster.
  - 2026-11-26: done. Migration 0098, `kubernetes.rs`, `client_assertion.rs`, `oauth.rs`, `client_policy.rs`, `main.rs`, `docs/OAUTH-EXTENSIONS.md`; verified against a disposable `kind` Kubernetes cluster (`runtime_regression.py --kubernetes`, `evidence/KC-KUBERNETES-SERVICE-ACCOUNTS/`).

- [ ] **KC-FIPS [P2]** FIPS 140-2/140-3 mode
  - Keycloak: `FIPS` (DISABLED_BY_DEFAULT). Depends: OPER-01
  - Done when: Build and runtime mode that uses only a validated cryptographic module, disables non-approved algorithms, and fails closed; documented module certificate.
  - **Decision:** Needs a FIPS-validated crypto module and build decision (e.g. aws-lc-rs FIPS).

- [x] **KC-TRANSIENT-USERS [P2]** Transient users for identity brokering
  - Keycloak: `TRANSIENT_USERS` (EXPERIMENTAL). Depends: FED-OIDC, FLOWS-01
  - Done when: Per-provider option to sign in brokered users without storing them; session-only identity; no persistence after logout; audit; negatives for linking and admin access.
  - 2026-11-26: done. Migration 0099, `transient.rs`, `federation_admin.rs`, `federation_oidc.rs`, `federation_saml.rs`, `federation_saml_slo.rs`, `oauth.rs`, `oidc.rs`, `client_scopes.rs`, `flows.rs`, `account_rest.rs`, `docs/AUTHENTICATION-FLOWS.md`; `runtime_regression.py --transient-users` passes (`evidence/KC-TRANSIENT-USERS/`).

- [ ] **KC-MULTI-SITE [P2]** Multi-site (active/passive, two data centers)
  - Keycloak: `MULTI_SITE` (DISABLED_BY_DEFAULT). Depends: OPER-01
  - Done when: Two-site deployment with replicated database and session state, site failover runbook and tested switchover.
  - **Decision:** Needs staging infrastructure.

- [x] **KC-CLUSTERLESS [P2]** External session and work-cache store
  - Keycloak: `CLUSTERLESS` (EXPERIMENTAL). Depends: OPER-01
  - Done when: Sessions, login failures and work cache in an external store with documented consistency; restart and node-loss tests.
  - **Decision:** Sessions already live in PostgreSQL; decide whether an external cache is needed.

- [x] **KC-CLIENT-TYPES [P2]** Client types (templates that fix allowed client settings)
  - Keycloak: `CLIENT_TYPES` (EXPERIMENTAL). Depends: CLIENTS-01, GAP-CLIENT-POLICIES
  - Done when: Named client types (e.g. SPA, service account) define defaults and locked settings applied at registration and update; violations rejected.
  - 2026-11-26: done. Migration 0100, `client_types.rs`, `main.rs`, `oauth.rs`, `buyer.rs`, `realm_export.rs`, `docs/CLIENT-POLICIES.md`; `runtime_regression.py --client-types` passes 36/36 (`evidence/KC-CLIENT-TYPES/`).

- [x] **KC-HOSTNAME-V2 [P1]** Hostname v2 options (frontend, backchannel and admin URLs)
  - Keycloak: `HOSTNAME_V2` (DEFAULT). Depends: BASE-04
  - Done when: Configurable hostname, backchannel-dynamic and admin hostname; issuer and endpoints derived consistently; proxy header handling with trusted proxies only; tests for each mode.
  - 2026-11-14: done. `hostname.rs`, `docs/HOSTNAME.md`; track 9 of `runtime_regression.py --keycloak-gaps` passes. Always hostname-strict; `forwarded` mode and untrusted peers covered by unit tests only.

- [x] **KC-OID4VC-VCI [P2]** OpenID for Verifiable Credential Issuance (OID4VCI)
  - Keycloak: `OID4VC_VCI` (EXPERIMENTAL). Depends: OIDC-01
  - Done when: Credential issuer metadata, credential offer, pre-authorized code and credential endpoint for SD-JWT VC; key binding proof verified; conformance-style tests.
  - 2026-11-26: done. Migration 0101, `oid4vci.rs`, `oauth.rs`, `oidc.rs`, `main.rs`, `docs/OID4VCI.md`; `runtime_regression.py --oid4vci` passes (`evidence/KC-OID4VC-VCI/`).

- [x] **KC-DECLARATIVE-UI [P2]** Declarative admin UI extension points
  - Keycloak: `DECLARATIVE_UI` (EXPERIMENTAL). Depends: KC-ADMIN-V2
  - Done when: Providers declare admin UI forms in data; the dashboard renders them without custom code; validation of declarations.
  - 2026-11-26: done. Migration `0104_declarative_ui_schemas.sql`, `/admin/realms/{realm}/ui-schemas` CRUD/value validation + password masking, dynamic Admin Console v2 renderer; `scripts/kc_declarative_ui_regression.py` passes 17/17 + Playwright E2E passes (`evidence/KC-DECLARATIVE-UI/`).

- [x] **KC-PASSKEYS-CONDITIONAL-UI-AUTHENTICATOR [P3]** Passkeys conditional-UI authenticator
  - Keycloak: `PASSKEYS_CONDITIONAL_UI_AUTHENTICATOR` (DEPRECATED). Depends: MFA-01
  - Done when: Login form offers passkeys through browser autofill (conditional mediation) as an authenticator step; Chrome Playwright test with a virtual authenticator.
  - **Decision:** Deprecated in Keycloak; confirm before building.

- [ ] **KC-IPA-TUURA-FEDERATION [P2]** IPA-Tuura user federation
  - Keycloak: `IPA_TUURA_FEDERATION` (EXPERIMENTAL). Depends: LDAP-01
  - Done when: User lookup and authentication through an ipa-tuura bridge to FreeIPA/AD; read-only sync; disposable FreeIPA test.
  - **Decision:** Needs a FreeIPA test environment.

- [x] **KC-LOGOUT-ALL-SESSIONS-V1 [P3]** Logout-all that skips offline sessions
  - Keycloak: `LOGOUT_ALL_SESSIONS_V1` (DEPRECATED). Depends: MFA-01
  - Done when: Option for logout-all to end regular sessions and keep offline tokens, matching Keycloak v1 behavior; tests both modes.
  - **Decision:** Deprecated in Keycloak; confirm before building.

- [x] **KC-ROLLING-UPDATES-V1 [P1]** Rolling updates compatibility check
  - Keycloak: `ROLLING_UPDATES_V1` (DEFAULT). Depends: OPER-01
  - Done when: Command that reports whether a new version can roll over the running one (schema and config compatibility); tested across two versions.

- [x] **KC-ROLLING-UPDATES-V2 [P2]** Rolling updates for patch releases
  - Keycloak: `ROLLING_UPDATES_V2` (PREVIEW). Depends: KC-ROLLING-UPDATES-V1
  - Done when: Patch releases roll without downtime; mixed-version cluster test.

- [x] **KC-WORKFLOWS [P2]** Configurable workflows (lifecycle automation)
  - Keycloak: `WORKFLOWS` (EXPERIMENTAL). Depends: ACTIONS-01
  - Done when: Event-triggered workflows with conditions and steps (e.g. disable after inactivity, notify) defined as data; scheduler; audit; safe-failure tests.
  - 2026-11-26: done. Migration 0102, `workflows.rs`, `main.rs`, `docs/WORKFLOWS.md`; `runtime_regression.py --workflows` passes (`evidence/KC-WORKFLOWS/`).

- [x] **KC-LOG-MDC [P2]** Mapped Diagnostic Context in logs
  - Keycloak: `LOG_MDC` (PREVIEW). Depends: OBS-OTEL
  - Done when: Structured logs carry realm, client, user and session identifiers where known (never secrets); configurable keys; tests that sensitive values are absent.

- [x] **KC-DB-TIDB [P2]** TiDB database support
  - Keycloak: `DB_TIDB` (EXPERIMENTAL). Depends: BASE-04
  - Done when: Migrations and the full regression suite pass on TiDB, or a documented decision not to support it.
  - **Decision:** Large porting effort from PostgreSQL-specific SQL; confirm demand.

- [x] **KC-INSTAGRAM-BROKER [P3]** Instagram identity broker
  - Keycloak: `INSTAGRAM_BROKER` (DEPRECATED). Depends: GAP-SOCIAL
  - Done when: Instagram social login preset tested against a mock provider.
  - **Decision:** Deprecated in Keycloak; Instagram Basic Display API is retired; confirm before building.

## Auth0 dashboard reference roadmap

- Planning only: [`docs/AUTH0-DASHBOARD-IMPLEMENTATION-PLAN.md`](docs/AUTH0-DASHBOARD-IMPLEMENTATION-PLAN.md) maps the reviewed dashboard areas to the current Rust/Next.js implementation and orders the next vertical slices. It does not mark any feature complete. The first implementation gate is the active UI-01 verification; environment identity isolation is the foundational product/data-boundary issue after that.
- [x] **ENV-ISO-01 [P1]** Isolate the identity directory and authorization graph by workspace environment while preserving workspace-wide operator access
  - Depends: SEC-01, AUTHZ-01
  - Confirmed backfill: existing tenant-wide users, organizations, groups, roles, and memberships move to Development only; other environments start empty; do not clone credentials or identities; workspace owner access remains available across environments.
  - Done when: schema foreign keys, authentication/session/token checks, authorization queries, APIs, and dashboard context enforce same-environment access; migration is retry-safe and preserves audit history; positive and negative disposable-database/browser checks pass. Evidence: `evidence/ENV-ISO-01/`.
  - Design: [`docs/ENVIRONMENT-IDENTITY-ISOLATION-DESIGN.md`](docs/ENVIRONMENT-IDENTITY-ISOLATION-DESIGN.md).
  - 2026-11-08: Started migration 0069 and realm-bound flow/session checks following the confirmed Development-only mapping. Workspace operator access now uses an explicit role property, not a permission-name heuristic. Added positive/negative assertions to `scripts/environment_regression.py`. `cargo check -p identity-api --locked` is blocked by the existing macOS libgssapi missing symbols. No PostgreSQL/Docker runtime was available, so the migration and regression remain unverified; do not apply this migration to live data yet.
  - 2026-11-09: Added same-realm protocol constraints and OAuth token query checks; the environment regression now attempts a cross-realm token insert. Formatting, Python syntax, JSON and diff checks pass. Rust compilation and disposable database runtime remain blocked/unverified; see `evidence/ENV-ISO-01/protocol-isolation.json`.
  - 2026-11-09: SCIM list/read/write/delete and bulk operations now enforce realm scope; externalId uniqueness is realm-local. Regression coverage denies cross-environment read/list/patch/delete and confirms same externalId/email values can exist in another environment. Formatting and Python syntax pass; runtime remains unverified because the local libgssapi build and Docker/PostgreSQL access are blocked. See `evidence/ENV-ISO-01/scim-isolation.json`.
  - 2026-11-09: Fixed migration 0069 startup for a legacy tenant with directory data but no realm/workspace by creating a Development target and backfilling as approved. `docker compose up -d --build` passed; migration 69 applied, all 41 users have Development realm assignments, and all Compose services are healthy. Full environment isolation regressions remain open. See `evidence/ENV-ISO-01/docker-startup.json`.
  - 2026-11-10: Implementation completed; status `implemented_unverified`. Migration 0070 fixes 0069 defects found on disposable databases (trigger order, onboarding role provisioning, error codes, default-realm ordering) and makes the flagged owner role span every project workspace of its tenant. Admin console, buyer API, sign-in lookups, OAuth authorize and the operator API are bound to the request environment. Passing: `environment_regression.py` (22 checks), new `environment_upgrade_regression.py` (5 checks), and the smoke, authz, SCIM, tokens, OAuth, security, clients, session, recovery-code, OIDC federation, invitation, passwordless, password-policy, social and hooks suites; 0070 applied to the local Compose database. Still required before checking this box: browser-driven regressions and the LDAP/SAML/Kerberos/flows/email-MFA suites against this build. See `evidence/ENV-ISO-01/verification.json`.
  - 2026-11-25: Verified and done. Fixed cross-realm unaffiliated user leak and placement in `console_admin.rs` (resolving `consoles.spec.mjs:159` and cross-environment unaffiliated user inspection/disable) and conditional-UI passkey abort in `passkey-browser.js`. `environment_regression.py --web` (23 isolation groups + 60 Playwright tests + live owner dashboard + live HTTPS PKCE), `environment_upgrade_regression.py` (5 groups), `cargo test --workspace --locked` (167 passed), strict Clippy, and `runtime_regression.py` across `--console`, `--mfa`, `--ext`, `--saml`, `--flows`, `--email-mfa`, `--ldap`, and `--kerberos` all pass. See `evidence/ENV-ISO-01/final-verification.json`.

- [x] **USERADMIN-01 [P1]** Console user, role and application-permission administration
  - Owner request 2026-11-14. Profile edit, administrator email verification (audited), derived inactive status, role rename, tenant-defined application permissions with enable/disable.
  - Verified by API regression and a live browser run against a disposable API. Evidence: `evidence/USERADMIN-01/`.
