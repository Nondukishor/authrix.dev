# Auth0 dashboard reference: product implementation plan

**Prepared:** 2026-11-08  
**Reference:** the supplied Auth0 tenant dashboard, read-only navigation review, and the official Auth0 documentation linked below. Auth0 is a feature reference, not a requirement to reproduce proprietary internals or every plan-gated capability. Dashboard navigation and availability can vary by tenant, region, plan, and preview access.

## Goal and boundaries

Build a coherent buyer console for the identity service already in this repository. Buyers should be able to configure identity behavior through the Next.js/MUI dashboard, while Rust APIs remain the authority for validation, authorization, audit, tenant isolation, and protocol behavior.

Use **workspace** in the buyer experience. A workspace is the customer's project; it contains Development, Stage, UAT, Production, or other named environments. Each environment is represented by a realm internally. Never trust a workspace or environment ID supplied by the browser without resolving it from the signed-in buyer's authorized tenant and permissions.

This plan covers the reference dashboard navigation and the buyer-relevant workflows. It does not promise Auth0 parity, protocol certification, or production readiness. Plan-gated/early-access features, proprietary Auth0 internals, and optional third-party integrations are candidates only after the core workflow and security acceptance gates pass.

## Reference dashboard inventory

The reviewed navigation exposes these product areas. The child items below are the labels observed in the supplied Development tenant; feature availability and exact labels may vary.

| Auth0 area | Visible workflow groups | Local starting point |
|---|---|---|
| Home | Setup checklist, integration readiness, production guidance, support and documentation | `apps/dashboard/app/components/buyer-dashboard.tsx`; `docs/SUBSCRIPTION-DASHBOARD-PLAN.md` |
| Activity | Tenant activity and authentication trends | `apps/dashboard/app/components/activity-analytics.tsx`; Rust audit and buyer summary handlers |
| Applications | Applications, APIs, SSO Integrations, Application Profiles | `apps/dashboard/app/components/applications.tsx`, `application-integration.tsx`; client scopes and OAuth handlers |
| Authentication | Database, Social, Enterprise, Passwordless, Custom Token Exchange, Authentication Profile | `apps/dashboard/app/components/buyer-dashboard.tsx`; `backend/crates/identity-api/src/{browser,federation_oidc,federation_saml,passwordless,flows,exchange}.rs` |
| Organizations | Organizations and organization membership/configuration | `apps/dashboard/app/components/organizations.tsx`; Rust authorization and console APIs |
| User Management | Users, Enterprise Groups, Roles | `apps/dashboard/app/components/console.tsx`; `backend/crates/identity-api/src/{console_admin,authz,scim}.rs` |
| Branding | Universal Login, Custom Domains, Email Templates/Provider, Phone Templates/Provider | `apps/dashboard/app/components/buyer-dashboard.tsx`; `backend/crates/identity-api/src/{browser,buyer,recovery}.rs` |
| Security | Attack Protection, Access Control, MFA, Security Center, Monitoring | `apps/dashboard/app/components/buyer-dashboard.tsx`; `backend/crates/identity-api/src/{security_policy,login_security,mfa,operations}.rs` |
| Actions | Triggers/flows, forms, action library and related extension points | `apps/dashboard/app/components/actions-preview.tsx`; `backend/crates/identity-api/src/hooks.rs` |
| Event Streams | Tenant event destinations and delivery settings | `backend/crates/identity-api/src/operations.rs`; no buyer event-stream workflow is complete |
| Monitoring | Logs, security/activity views, action/stream delivery health | audit APIs, `activity-analytics.tsx`, and operations handlers |
| Marketplace | Discoverable identity integrations | No curated buyer catalog is complete |
| Extensions | Installable/managed add-ons | No safe buyer install workflow is complete |
| Settings | Workspace/tenant settings, team, environment, usage and billing | buyer workspace routes, `buyer.rs`, `paddle.rs`, `docs/PADDLE-BILLING.md` |

The Auth0 application detail review also surfaced the standard client configuration concepts: app type, callback/logout/web-origin URLs, credentials, and application-level settings. No live secrets or configuration values are part of this plan.

## Current repository baseline and known gaps

The current implementation is materially beyond the older feature-gap snapshot in `docs/AUTH0-FEATURE-GAP.md`. That file's “missing” list predates migrations 0059–0068 and must not be treated as current truth without rechecking its task evidence.

Already present, subject to the evidence referenced by task status: Rust OAuth/OIDC and browser flows; applications and scopes; user/organization/role/group administration; SAML/OIDC/LDAP federation foundations; passwordless and social connections; tenant security policy; branding precedence; hooks; activity analytics; workspaces with environment realms; and a Next.js/MUI console. The current UI already exposes real areas for applications, APIs, authentication, users, organizations, branding, and security, plus explicit previews for unfinished areas.

Open work that affects this plan:

- **Environment isolation is incomplete and under implementation.** Migration 0069 and initial realm-bound authentication/creation checks are in progress. The user confirmed the Development-only legacy mapping; the selected environment context must govern directory data and authorization after cutover. Until database and runtime regressions pass, do not assume the deployed system isolates directory data by environment.
- **Dashboard baseline is not fully verified.** `UI-01` is `implemented_unverified`. The current working tree contains ongoing theme/i18n/popover changes; the previous run had 5 failing browser checks (owner signup heading semantics, login field accessible name, keyboard skip-link order, and related route audits). Do not call that work complete until the failures are repaired and the suite passes.
- **P1 security/product gaps remain:** OIDC back-channel logout, external log/event streams, tenant-managed email templates/providers, user/app metadata, and per-client refresh-token idle/absolute lifetime and rotation leeway. See `TASK_STATUS.json` for acceptance details.
- **Operations and release are gates, not UI polish:** `OPER-01` and `RELEASE-01` remain blocked pending operational evidence, independent review, and release decisions.
- **Billing is not an entitlement system yet.** Paddle checkout stays disabled without configured sandbox credentials/catalog, complete lifecycle verification, and server-side feature/limit enforcement.

## Delivery phases

Each feature slice includes the Rust data/API behavior and the Next.js/MUI workflow together. Do not ship dashboard controls that call placeholder APIs, and do not claim a feature from schema presence alone.

### Phase 0 — Finish the active dashboard baseline

**Depends on:** current Next.js/MUI shell.  
**Rust:** no unrelated protocol changes; only fix API issues uncovered by the existing regression suite.  
**Next.js:** repair and verify shared green theme, English/Bengali translation coverage for buyer-facing pages, mobile layout, keyboard order, login/signup labels, notification popover, and workspace/environment menu.

**Acceptance:** typecheck, lint, production build, and the affected browser suite pass at desktop and mobile widths; no visible legacy palette, hidden/duplicate primary headings, inaccessible inputs, popovers outside the viewport, or broken Escape/focus return. Record exact command and output under `evidence/UI-01/`, then update `TASK_STATUS.json`, `TASKS.md`, and `PROGRESS.md` accurately.

### Phase 1 — Workspace/environment identity boundary

**Depends on:** Phase 0 and the data ownership/migration design in [`ENVIRONMENT-IDENTITY-ISOLATION-DESIGN.md`](ENVIRONMENT-IDENTITY-ISOLATION-DESIGN.md). The default backfill needs owner confirmation before migration.  
**Rust:** inventory realm- and tenant-scoped foreign keys; define environment ownership for users, organizations, groups, roles, memberships, connections, and clients; add safe migrations and backfill/compatibility behavior; enforce the boundary in every read/write API and token/session lookup; audit environment mutations. Keep operator-wide infrastructure separate from buyer data.

**Next.js:** show a workspace with its named environments; every identity-management view operates on the selected environment and clearly displays it. Environment creation/switching is permission-aware; Production changes require the existing reviewed promotion controls rather than relabeling.

**Acceptance:** disposable-database migration and rollback/upgrade evidence; positive same-environment operations; negative cross-environment and cross-tenant cases for users, groups, roles, memberships, clients, login, tokens, and organization inheritance; browser tests prove switching context cannot display or mutate another environment's data. The legacy mapping is approved: preserve existing identities in Development only without cloning; the owner can manage all environments through workspace-operator permissions.

### Phase 2 — Applications, APIs, and integrations

**Depends on:** Phase 1 authorization and environment boundaries.  
**Rust:** finish an explicit resource-server/API model (identifier/audience, signing and token policy, scopes/permissions, RBAC claims); connect applications, allowed grants, callback/logout/web-origin lists, scopes, connection access, and credential lifecycle; add missing standards behavior only where requirements call for it (for example RFC 8707 `resource`). Keep exact redirect matching and secret one-time display/rotation protections.

**Next.js:** deliver the Applications submenu, APIs, SSO Integrations, and Application Profiles as honest workflows. Add search/filter, detail/edit screens, standard MUI forms, generated quickstarts/snippets, and a safe PKCE test-login flow. Do not expose confidential secrets again after creation/rotation.

**Acceptance:** app/API lifecycle tests; invalid redirect and grant negatives; secret redaction and stale-revision tests; cross-environment isolation; PKCE browser round-trip; snippets compile or run against documented sample parameters. Application Profiles remain labeled unavailable if the product model does not yet support them.

### Phase 3 — Identity directory and organization operations

**Depends on:** Phase 1; client scope work from Phase 2 where needed.  
**Rust:** complete user/app metadata with strict size/depth and privilege rules; role/group administration and assignment; invitations; organization connection policy and membership; optional import/export jobs; audit attribution for every mutation. Preserve deny-by-default hierarchical authorization and never link identities by email alone.

**Next.js:** searchable users table and user detail/actions; Enterprise Groups and Roles; organization tree/detail/member screens; invitations and role assignment; safe metadata editing; bulk work only as asynchronous, auditable jobs.

**Acceptance:** tenant/environment negative cases, escalation negatives (self-service cannot write admin metadata or grant elevated roles), invitation expiry/replay, role inheritance, pagination/search, and table accessibility tests.

### Phase 4 — Authentication and connection management

**Depends on:** Phases 1–3 and existing protocol/security foundations.  
**Rust:** finish connection lifecycle and per-application/per-organization assignment; add safe managed presets for enterprise providers; complete identifier-first/home-realm discovery if desired; define a vetted custom-database/lazy-migration contract before any custom code execution; finish back-channel logout and per-client token-lifetime behavior where enabled.

**Next.js:** Database, Social, Enterprise, Passwordless, Custom Token Exchange, and Authentication Profile screens; connection test/disable flows; organization login configuration; explicit protocol-specific help and configuration validation.

**Acceptance:** provider test fixtures with exact issuer, audience, state/nonce/PKCE and callback checks; SSRF, account-linking, cross-tenant, replay, and disabled-provider negatives; connection changes audited and reversible. No real customer IdP credentials in tests.

### Phase 5 — Branding, messaging, and localization

**Depends on:** Phase 0 and Phase 4 connection/branding scopes.  
**Rust:** maintain organization/application/workspace branding precedence; implement safe editable email templates and encrypted per-tenant email-provider configuration; add phone delivery only after provider and abuse-control decisions; keep template interpolation escaped and restricted to an allowlisted variable set.

**Next.js:** Universal Login preview/editor, Custom Domains lifecycle, email template/provider screens, localized buyer-visible and hosted-auth pages. Domain verification must not imply production traffic routing until TLS/ingress exists.

**Acceptance:** precedence and reset-to-inherit cases; template injection and secret-redaction tests; provider TLS/tenant-isolation negatives; visual/accessibility coverage for English and Bengali. Other locales are separately scoped by demand and translation review.

### Phase 6 — Security controls and security center

**Depends on:** Phases 1–5 and runtime telemetry from Phase 7 where a policy consumes risk signals.  
**Rust:** complete rate/attack protections, access allow/deny rules, session and token policy, MFA policy, suspicious activity signals, and policy audit. Adaptive controls must fail safely and must not weaken existing credential, CSRF, PKCE, session, signature, or tenant checks.

**Next.js:** Attack Protection, Access Control, MFA, Security Center, and Monitoring summaries; explain enforcement mode, scope, effect, and last updated actor; require clear confirmation for lockout-impacting policy changes.

**Acceptance:** attack/abuse tests; allow/deny precedence; policy-boundary tests; MFA and session revocation; tenant/environment isolation; audited policy diffs; no secret values in logs/UI.

### Phase 7 — Audit explorer, monitoring, and event streams

**Depends on:** Phase 1 scoping and Phase 6 event taxonomy.  
**Rust:** searchable, paginated audit/authentication events with stable filters and retention; durable event outbox; external HTTPS stream delivery with SSRF-safe destination validation, signing, bounded retry/backoff, dead-letter/pause behavior, and secret/token redaction; delivery-health metrics.

**Next.js:** Activity filters/table and event detail; monitoring dashboards; stream destination lifecycle, event categories, delivery status/retry guidance, and retention/export controls.

**Acceptance:** event ordering/idempotency; retry and dead-letter tests; hostile/private destination rejection; redaction snapshots; tenant isolation; retention/export authorization; accessibility and large-result paging.

### Phase 8 — Actions, Forms, Marketplace, and Extensions

**Depends on:** Phase 4 flow model, Phase 7 audit/delivery, and a reviewed sandbox/egress model.  
**Rust:** evolve the existing signed webhook hooks only if needed; define a restricted execution model before offering buyer code. Add catalog/install metadata only with explicit license, trust, update, rollback, and permission reviews. Marketplace and extension installation must not become arbitrary code execution or unrestricted outbound networking.

**Next.js:** triggers/flow binding, versioned action library, execution logs, form workflows, curated integrations and extension lifecycle; show permission and data access before installation.

**Acceptance:** sandbox isolation, time/resource limits, egress policy, signing/version integrity, failure behavior, replay protection, rollback, licensing and audit tests. If these controls are not available, keep the areas informational instead of exposing install/run controls.

### Phase 9 — Plans, usage, team governance, and release operations

**Depends on:** stable entitlement catalog from Phases 2–8 and complete operations evidence.  
**Rust:** enforce purchased entitlements/quotas at the service boundary; complete Paddle sandbox lifecycle/idempotency and reconciliation; complete team governance, account audit, metrics, tracing, backup/restore exercise, key management review, and incident runbooks.

**Next.js:** Settings for workspace/team/environment, usage/limits, subscription/payment state, and a truthful readiness checklist. Separate manual Enterprise sales request from activated entitlement.

**Acceptance:** sandbox purchase/cancel/refund/failure cases, duplicate/out-of-order webhook handling, server-side entitlement denial, quota concurrency, backup restore, recovery drill, independent security review, and documented release go/no-go. Do not mark `OPER-01` or `RELEASE-01` complete without their evidence.

## Execution rules for each implementation slice

1. Recheck the relevant `TASK_STATUS.json` task and dependencies before coding; the current branch already contains broad staged and unstaged work, so preserve unrelated edits.
2. Trace the Rust route, authorization helper, schema/migration, frontend caller, and existing tests before changing behavior.
3. Implement one coherent vertical slice (migration/API/authorization/audit/UI/test/docs) and record runnable evidence in `evidence/<task-id>/`.
4. For every security-sensitive operation, test an authorized case and at least one unauthorized, cross-tenant, or invalid-input case.
5. Run only the smallest sufficient proof first, then the repository's required gates for affected crates/pages. Never mark an unrun suite passed.
6. Keep sidebar entries visibly planned until the underlying workflow is complete. Do not add disabled-looking controls that appear functional.

## Planning references

- Existing product intent and current SaaS design: [`SUBSCRIPTION-DASHBOARD-PLAN.md`](SUBSCRIPTION-DASHBOARD-PLAN.md)
- Protocol/feature tracking (older comparison; refresh before using as source of truth): [`AUTH0-FEATURE-GAP.md`](AUTH0-FEATURE-GAP.md)
- Machine-readable task dependencies and evidence: [`../TASK_STATUS.json`](../TASK_STATUS.json)
- Auth0 Actions product overview: [Auth0 Actions](https://auth0.com/docs/customize/actions)
- Auth0 event streams: [Auth0 Events](https://auth0.com/docs/customize/events)
- Auth0 organizations: [Auth0 Organizations](https://auth0.com/docs/manage-users/organizations)
- Auth0 Marketplace: [Auth0 Marketplace](https://marketplace.auth0.com/)
