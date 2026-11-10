# Subscription buyer dashboard

## Product intent

The signed-in workspace should help an identity buyer reach a safe first launch:

1. choose a plan;
2. create an application;
3. configure login;
4. invite a team;
5. review security; and
6. launch.

The information architecture is inspired by established identity-console patterns,
not copied from another product. The complete target navigation is: Home, Activity,
Applications, Authentication, Organizations, User Management, Branding, Security,
Actions, Event Streams, Monitoring, Marketplace, Extensions, Settings, and Usage &
billing. Each item must be a real capability or an explicitly unavailable roadmap
item—never a decorative navigation link that implies protection is active.

## Target console experience

The reference dashboard supplied by the product owner establishes the desired
**information density and operational flow**, not a visual copy. The Identity console
will retain its own visual identity while adopting the following experience:

- A persistent, collapsible desktop sidebar with a compact mobile equivalent.
  Every item supports keyboard navigation, visible focus, deep links, and a skip-to-
  content link. Permission and plan gating is explained in-context rather than hiding
  a feature the buyer needs to discover.
- A global tenant/environment switcher showing the current tenant, locale, and a
  clear Development/Production state. Production promotion must be an explicit,
  audited operation—not a label that can be changed from the browser.
- A top command/search surface for navigation and documentation, plus contextual
  help, notifications, user account controls, and support links. Search must return
  only data authorized for the signed-in tenant.
- A compact home page with a trial/plan banner, setup progress, and three progressive
  disclosure groups: **Build your integration**, **Level up your integration**, and
  **Take it to production**. The user sees outcomes first; protocol options remain in
  Advanced configuration.
- 44px or larger interactive controls, 4.5:1 contrast, no hover-only actions, native
  buttons for selected/expanded states, meaningful loading/empty/error states, and
  responsive checks at 375/768/1024/1440px. Motion is subtle and disabled or reduced
  when the user requests reduced motion.

## Feature map

| Console area | Buyer outcome | Implementation scope and safety gate |
| --- | --- | --- |
| Home | Know what to do next | Checklist progress, plan/trial state, usage, alerts, recent security activity, and safe launch readiness. |
| Activity | Investigate changes | Tenant-scoped user/application/API-client/connection totals and audit timeline with actor, target, time, filters, retention policy, and export authorization. |
| Applications | Integrate safely | Create, edit, disable, test, and delete apps; exact callback/logout URLs; scopes; connection selection; one-time secret display and rotation; integration snippets. |
| Authentication | Choose sign-in methods | Database/password policy, passkeys, passwordless, social and enterprise connections, identifier policy, and per-application connection enablement. Each connection needs provider-specific validation. |
| Organizations | Operate B2B tenancy | Unlimited-depth hierarchy, membership, organization roles, invitations, branding/application assignment, and organization-aware login. |
| User Management | Manage identities | Search, invite, profile, verification, sessions, factors, required actions, enable/disable, recovery, role assignment, and lifecycle audit. |
| Branding | Own login appearance | Realm defaults plus application and organization overrides, a realm PNG logo and sign-in preview with contrast-aware button text, and HTTPS ownership verification for custom domains. Broader asset support and sign-in routing remain open. |
| Security | Reduce identity risk | Tenant-wide, audited password minimum length, browser-session lifetime, account-based failed-login lockout, and existing realm MFA/email/terms policy. Breached-password checks, per-IP/global attack protection, adaptive anomaly signals, and configurable OAuth access-token lifetime still require additional services or protocol policy. No toggle becomes active without enforceable server policy. |
| Actions | Safely extend flows | The webhook template library configures the existing tenant-authorized, signed outbound hooks. Arbitrary code actions remain unavailable until versioning, review, sandboxing, permissions, timeouts, egress controls, logs, and rollback are implemented and verified. |
| Event Streams | Export events safely | Signed/retried delivery to approved destinations, schemas, secret rotation, backoff/DLQ status, tenant boundaries, and PII minimization. |
| Monitoring | Detect and respond | Auth success/failure, latency, attack, MFA, M2M, and quota dashboards; threshold alerts; status and incident links. |
| Marketplace | Discover vetted additions | Curated/internally reviewed connections or integrations only; permissions, ownership, version, license, and removal review must be shown before install. |
| Extensions | Configure approved add-ons | Tenant-scoped, versioned extensions with entitlement, review, audit, rollback, and isolation. This is not arbitrary third-party code execution. |
| Settings | Govern the workspace | Team membership, dashboard roles, environments, tenant metadata, localization, notifications, domains, billing contacts, data retention, and account-level audit. |
| Usage & billing | Understand commercial state | MAU and feature metering, quota thresholds, plan comparison, invoice/payment state when authorized, and sales-assisted Enterprise workflow. |

## Home checklist and production path

The Home checklist should use completed state derived from server-side resources, not
client-side flags:

1. Create an application and register exact HTTPS callback/logout URLs.
2. Configure the allowed login methods and test an authorization-code + PKCE flow.
3. Invite teammates and assign least-privilege dashboard roles.
4. Configure organizations, users, and required factors where applicable.
5. Set Universal Login branding and preview it at tenant/application/organization scope.
6. Review session, password, MFA, breach, and attack-protection policies.
7. Configure audit retention, monitoring thresholds, and required event-stream targets.
8. Validate custom-domain DNS/TLS before allowing it to receive authentication traffic.
9. Complete a production-readiness review and promote an explicitly reviewed
   environment. Promotion has a rollback plan and immutable audit record.

## Commercial model and current truth

The proposed model is monthly active users (MAU) with Free, Essentials,
Professional, and Enterprise tiers. The owner supplied proposed USD pricing of
$0, $35/month, $240/month, and custom. The accompanying proposed MAU targets are
25,000, 500, 500, and custom. An MAU is one unique tenant user with a successful
interactive sign-in or refresh activity in a UTC calendar month; it is not a
count of login attempts. These proposed values supersede the earlier Developer,
Growth, and Enterprise planning values, but are not published offers or enforced
limits.

The dashboard deliberately distinguishes **selected plan** from **effective plan**.
Paddle is the selected payment provider. The server now has a tenant-bound
transaction checkout path and a webhook handler that verifies the raw-body HMAC,
rejects stale signatures, checks the transaction, plan, configured price ID, and
server-created checkout reference, and records event IDs for idempotency. Only a
verified `transaction.completed` event can update the stored subscription plan;
subscription lifecycle events update its active/suspended state. Checkout is
disabled unless `PADDLE_CHECKOUT_ENABLED=true`, and credentials/catalog IDs are
not configured in this workspace. Feature entitlement enforcement, sandbox
provider verification, and a complete lifecycle test remain open. Free and
Enterprise selection stays an audited manual-review request. A selected plan by
itself never changes access.

## Implemented foundation

- `tenant_subscriptions` records the effective tier and manual-review state.
- `tenant_monthly_active_users` deduplicates activity by tenant, identity, and UTC
  month. Successful interactive session creation writes the record transactionally.
- Only a browser-session workspace owner with explicit buyer permissions may read
  subscription data, request a plan, list applications, or create an application.
- The Branding section manages realm defaults and application/organization overrides
  for sign-in name, welcome message, and primary color. Resolution order is organization,
  application, then realm. The optional `organization_id` authorization context selects
  presentation only; it does not grant membership or access. Owner-only updates validate
  plain text and six-digit hex colors and write actor-attributed audit events. Clearing
  an override restores inheritance. The editor shows the resolved scope and a live
  contrast-aware preview. The realm can store a validated PNG logo (1 MiB maximum,
  2048-pixel maximum dimension) and serve it from the sign-in origin. Broader asset
  support and custom-domain ingress/certificate automation remain open. Custom-domain
  ownership checks use a guarded HTTPS challenge; a verified domain is not yet routed
  for authentication traffic.
- Application registration is realm- and tenant-bound, validates exact HTTPS
  redirect/logout URLs, returns a confidential secret only once, and audits the
  mutation. The Applications screen also supports audited redirect editing and
  confidential secret rotation, using a revision to reject stale mutations.
  Application disable revokes outstanding grants and blocks client authentication.
  Deletion follows disable, clears the stored secret hash, and reserves the client
  ID while retaining historical references. The dashboard assigns existing
  realm-local scopes and provides OIDC integration settings. The public-client
  test requires an exact dashboard HTTPS callback and exercises authorization
  code, S256 PKCE, UserInfo, and grant cleanup. Confidential clients run the flow
  from their own server. The callback passes both mocked negative browser cases
  and a live HTTPS browser round trip against a disposable API and database.
- Activity provides a tenant-root-authorized metadata view of up to 100 recent
  audit events, with exact action and time-window filters. Retention controls and
  authorized CSV export are pending. User Management and Organizations link to
  the existing scoped administration console for invitations, user search,
  account actions, and role grants where authorized. Workspace owners can create
  child organizations, rename, move within authorized branches, and delete empty
  leaves. Workspace directory viewer and user administrator roles can be granted
  or revoked through the existing scoped role workflow. The owner role stays
  operator-managed outside onboarding. Custom team policy and membership transfer
  controls remain open.
- Overview displays live MAU, application, organization, and recent relevant audit
  counts alongside the launch checklist. Unimplemented areas are explicitly marked
  planned rather than presented as controls.

## Entitlements and access policy

Hard limits must deny access for security-sensitive or expensive features; warnings
should appear at 50%, 80%, and 100% without changing a subscription automatically.
Tenant-owner browser APIs are restricted to the tenant represented by the session.
Cross-tenant provisioning, KMS, global federation, and operator infrastructure stay
operator-only. Every plan, quota, billing, credential, security, and administrative
mutation belongs in the append-only audit trail.

## Delivery sequence

1. **Console shell and Home:** tenant/environment switcher, permission-aware sidebar,
   deep-linked command search, progress model, notification model, responsive/keyboard
   tests, and a truthful trial/plan banner.
2. **Applications and integration:** edit/disable/delete, callback/logout validation,
   scopes, one-time credential rotation, snippets, safe test-login, and positive/
   negative tenant-isolation and invalid-redirect coverage.
3. **Identity operations:** Activity explorer, Users, Organizations, dashboard team
   roles, environments, and all administrative audit attribution.
4. **Authentication and branding:** Universal Login editor/preview, tenant/app/org
   precedence, passwordless/social/enterprise connections, verified custom-domain ownership,
   and browser/session policy configuration.
5. **Security and monitoring:** breached-password and attack protection, MFA policy,
   session/token controls, monitoring metrics, quota thresholds, and alert routing.
6. **Streams and commercial controls:** CSV export, event streams, delivery health,
   MAU/MFA/M2M/organization/connection metering, Paddle checkout/webhook lifecycle,
   and server-side entitlement enforcement. Paddle stays disabled until the offer
   and entitlement rules are verified against its sandbox.
7. **Reviewed extensibility:** Marketplace catalog, extensions, actions, and no-code
   forms only after sandbox, egress, secret, tenancy, review, licensing, and rollback
   controls are defined and tested.

The first console slice delivers deep-linked sections, a collapsible menu,
section-name filtering, explicit planned states, and a Home checklist that
reads registration progress from the current realm’s application list. The
workspace label shows the authorized organization scope. The switcher lists the
current tenant’s enabled realms. Opening another tenant requires a known realm
ID and authentication in that tenant. Each realm retains its own authentication
flow gate.

Existing buyers can start from the Plans page or dashboard entry and sign in
with their verified email and password. After authentication they first see a
workspace chooser listing only enabled realms from the tenant bound to their
browser session. Selecting a workspace opens its dashboard. The server resolves
only an active, verified buyer-owner account; email lookup is throttled, errors
do not disclose whether an account exists, and tenant lockout and MFA policy
remain in force. If one email identifies accounts in multiple tenants, sign-in
fails closed. Workspace API credentials are never exposed in the chooser.
Arbitrary redirect URLs are not accepted.

Environment lifecycle is stored per realm. Existing and new realms begin in
Development. Promotion requires a browser session with a tenant-root subtree
promotion grant, a completed review attestation and reference, and a rollback
plan. Rollback requires confirmation and an incident or review reference. Both
operations check the current revision and commit the lifecycle update together
with an append-only audit event that identifies the tenant, realm, and actor.
Lifecycle transitions retain the realm’s existing traffic routing and identity
configuration. Readiness is owner-attested. Automated readiness signals are pending.
The header shows current subscription notices and MAU threshold warnings derived
from authorized summary data, with API documentation and usage links.
The 50%, 80%, and 100% thresholds are informational. Notification persistence,
delivery preferences, and alert routing remain pending.

The Authentication page supports role-based MFA policy selection from the
current tenant's roles. Role choices are returned only to an authorized
workspace policy manager; foreign-tenant role IDs are rejected by the policy
update API. This does not configure authentication providers or replace
organization/application-specific policy.

The Authentication page also supports owner-managed OIDC connections for social
and enterprise providers. Issuers must pass HTTPS OIDC discovery through the
existing SSRF-guarded federation client before enablement. Client secrets are
encrypted with the server-held OIDC encryption key, are never returned to the
dashboard, and are kept out of audit details. Owners assign each connection to
enabled applications in the same realm; broker login checks that assignment,
and disabling a connection revokes its broker sessions. This is not yet
self-service SAML, LDAP/AD, or passkey policy configuration. Additional custom
asset types and custom-domain ingress/certificate automation remain open.

Custom domains are owner-managed per realm. The API accepts a bare public DNS
hostname, creates a cryptographically random one-time challenge, and verifies
that exact challenge at `/.well-known/identity-domain-verification/{token}` over
HTTPS using the guarded federation networking client. IP literals, local/test
suffixes, redirects, TLS failures, and mismatched challenge bodies are rejected.
Verification and deletion are audited, and a hostname is globally unique across
realms. The dashboard exposes the challenge URL, verification result, and removal
action. This proves control of the hostname over HTTPS; it does not provision a
certificate or ingress route, so verified domains cannot receive sign-in traffic
until deployment routing is configured separately.

The Security page reads and updates an authorized tenant security policy from
the Rust API. Password minimum length (12-128 UTF-8 bytes), session lifetime
(5 minutes-24 hours), failed-login threshold (3-20 attempts), failure window
(1-60 minutes), and lockout duration (1 minute-24 hours) are enforced by the
API and mutation-audited. Lowering session lifetime clamps existing sessions
to the configured maximum; raising it does not extend existing sessions.
Password policy applies when credentials are set or changed; it does not
retroactively invalidate existing passwords. Account lockout is shared across
the tenant and also blocks passkey-login initiation for a locked username,
but passkey failures are not counted as password failures.

Realm MFA, verified-email, terms, password-recovery, and recent-event status
remain visible alongside the tenant controls. Breached-password screening,
per-IP/global rate limiting, bot challenges, adaptive anomaly detection, and
configurable OAuth access-token lifetime are not implemented. Account lockout
is not a substitute for trusted edge controls, and this feature does not
complete the broader security roadmap or production-readiness review.

## Experience and accessibility requirements

Use the existing Next.js/Material UI visual language: high-contrast dark text, white
surfaces, a trust-oriented primary action, and a warm accent only for upgrade and
attention states. Keep protocol fields behind advanced configuration. Controls need
clear labels, inline validation, visible keyboard focus, 44px targets, reduced-motion
support, useful loading/empty/error states, and responsive verification at 375, 768,
1024, and 1440px. Upgrade prompts appear only when a buyer asks for a gated feature.

## Acceptance evidence

Before this plan can be considered complete, record build, migration, runtime,
browser, and security results under `evidence/SAAS-01/`. Include positive and
negative cases for owner permissions, tenant isolation, forged subscription state,
quota bypass, invalid redirect URLs, credential rotation, and audit attribution.
Do not claim payment collection, Auth0 compatibility, or production readiness from
this dashboard work.

## Local dashboard review

From the repository root, start the configured Compose stack with
`./scripts/run-identity-docker.sh` and open `http://localhost:3000`. Use the
dashboard link for a verified development workspace, or start at Plans and
complete workspace signup and email verification. In Applications, register
a disposable app to exercise redirects, scope assignment, and the lifecycle
actions. Check Activity for the corresponding events. User Management and
Organizations link to the scoped administration console.

The built-in public-client test requires the dashboard itself to be served over
HTTPS. Register the exact callback displayed under the application's
integration settings. The disposable browser harness provides HTTPS for local
verification and exercises the flow without customer accounts:

```sh
PKG_CONFIG_PATH=/opt/homebrew/opt/krb5/lib/pkgconfig cargo build -p identity-api --locked
PG_BIN=/Applications/Postgres.app/Contents/Versions/latest/bin python3 -u scripts/environment_regression.py --web
```

To review organization lifecycle and team roles, sign in as a verified
workspace owner. Open **Organizations**, then **Open organization
administration**. Select an organization and expand **Manage organization**.
Create two disposable child organizations, move one under the other, and
rename it. Delete the empty leaf by entering its current name. To exercise
team governance, select a disposable user who is a member of the organization
and grant or revoke **Workspace directory viewer** or **Workspace user
administrator**. Open **Activity** from the buyer dashboard and filter for
`organization.moved` or `role.delegated_assignment`.
