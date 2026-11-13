# Auth0 feature comparison and gap backlog

Date explored: 2026-11-07
Source: Auth0 dashboard, tenant `dev-ptuvoyu7tgpfwjy0` (trial, Development tag), "Default App" settings, and the sections in the left navigation.
Compared against: this repository (`crates/identity-api`, `migrations/0001–0058`, `web/`, `TASKS.md`).

## How to read this

- **Have**: code and migrations exist, and the matching `TASKS.md` item is checked. This review did **not** re-run the tests. The evidence is under `evidence/<task-id>/`.
- **Partial**: some of it exists, but the Auth0-level behaviour is not there yet.
- **Missing**: no implementation found (a keyword scan of `crates/identity-api/src` found nothing).
- Priority for new work: **P1** = expected by B2B SaaS buyers, **P2** = competitive, **P3** = nice to have.

Auth0 is a reference for the feature set, not a copy target. Keep the security invariants in `AGENTS.md`, for example no account linking on email alone.

---

## 1. Applications / clients

| Auth0 feature | Status | Notes / where |
|---|---|---|
| App types (SPA, Regular Web, Native, M2M) | Have | `oauth_clients`, confidential/public clients (`0006`) |
| Client ID / secret, secret rotation | Have | `oauth.rs`, application revision (`0042`), deletion (`0043`) |
| Callback / logout / web-origin URL lists | Have | redirect URI validation, `rp_logout.rs` |
| First-party vs third-party (consent required) | Have | consent screens in `browser.rs` / `client_scopes.rs` |
| Application logo / description | Partial | login branding has a logo (`0051`). Per-app logo is unconfirmed |
| ID token lifetime per app | Partial | Check that it is configurable per client, not global |
| Refresh token rotation + reuse detection | Have | OAUTH-01 |
| Refresh token **idle** and **absolute** lifetimes per app | Missing | Auth0 has both, plus a rotation overlap (leeway) period |
| Multi-Resource Refresh Token (MRRT) | Missing | One RT minting tokens for several APIs |
| Token sender-constraining (DPoP) | Have | `dpop.rs` (`0031`) |
| Token sender-constraining (mTLS, `tls_client_auth`, `cnf.x5t#S256`) | Missing | Also mTLS endpoint aliases |
| Pushed Authorization Requests (PAR) | Have | `oauth.rs` (`0029`) |
| JWT-Secured Authorization Requests (JAR, `request=` object) | Missing | `oauth.rs` currently rejects `request`. A signed request object needs to be supported |
| Custom Token Exchange (RFC 8693) | Have | `exchange.rs` (`0033`). Auth0 adds pluggable "profiles" via Actions |
| OIDC Back-Channel Logout (`logout_token`, initiators) | Have | GAP-BCL (2026-11-13): RS256 `logout_token` (`typ: logout+jwt`, `events`, `sid`/`sub`, `jti`, no `nonce`), discovery metadata, per-client `backchannel_logout_uri` + `backchannel_logout_session_required`, all 5 initiators (`rp_logout`, `idp_logout`, `password_change`, `session_revoke`, `account_delete`), 4-attempt bounded retries, and SSRF-guarded HTTPS delivery (`0075`, `backchannel_logout.rs`, `docs/BACKCHANNEL-LOGOUT.md`) |
| Front-channel logout | Check | Confirm against `rp_logout.rs` |
| Google One Tap | Missing | P3 |
| Cross App Access (ID-JAG) | Missing | Early-access spec, P3 |
| Anonymous sessions | Missing | P3 |
| Addons: Auth0 acting as a **SAML IdP** / WS-Fed for an app | Partial | We are a SAML **SP** (`federation_saml*.rs`). Issuing SAML assertions to downstream apps is only in `bin/reference_idp.rs` (a test tool) |
| Per-app enabled connections | Have | `external_identity_provider_clients` (`0050`) |
| Quickstarts / SDK snippets | Partial | `application-integration.tsx`. Add per-framework quickstarts |
| SSO Integrations catalog (prebuilt SaaS apps) | Missing | P3 |
| Application Profiles | Missing | Early access in Auth0 |

## 2. APIs (resource servers)

| Feature | Status | Notes |
|---|---|---|
| Register APIs with audience/identifier | Partial | Client scopes exist (`0027`). Confirm a first-class "API / resource server" entity with its own token settings |
| Per-API scopes/permissions + RBAC claim in access tokens | Partial | Roles and permissions exist (AUTHZ-01). Need a "add permissions to access token" toggle |
| M2M client-credentials grants per API | Have | confidential clients + scopes |
| Default audience (tenant) | Missing | |
| `resource` parameter (RFC 8707) compatibility | Missing | |

## 3. Authentication connections

| Feature | Status | Notes |
|---|---|---|
| Database (username/password) | Have | |
| Password policy (length, complexity, history, dictionary, no personal info) | Partial | GAP-BREACHED-PW (2026-11-08): length 12–128, 1–4 required character classes, history of the last 0–12 passwords, breached-password check (`docs/PASSWORD-POLICY.md`). No dictionary or personal-information check |
| Custom database (bring your own user store / lazy migration) | Missing | Auth0 uses scripts. We could use a webhook or a lazy-migration connector |
| Social: Google, GitHub, Microsoft, Apple, Facebook, LinkedIn… | Have | GAP-SOCIAL (2026-11-08): presets for Google, Microsoft (single Entra tenant), Apple, LinkedIn (OIDC) and GitHub, Facebook (OAuth 2.0 with pinned endpoints). See `docs/SOCIAL-CONNECTIONS.md`. Tested against mocks only; no other providers |
| Enterprise: SAML | Have | SAML-01..03 |
| Enterprise: OIDC | Have | FED-OIDC |
| Enterprise: AD/LDAP | Have | LDAP-01 |
| Enterprise: Kerberos | Have | KERB-01 (no direct Auth0 equivalent, which is a strength) |
| Enterprise presets: Okta, Entra ID, Google Workspace, ADFS, PingFederate | Missing | Presets on top of SAML/OIDC, with directory sync for Entra/Workspace |
| Self-service enterprise SSO setup for customers | Missing | Auth0 "Self-Service Enterprise Configuration": the customer admin configures SSO, SCIM and domain themselves. Fits our N-level orgs |
| Home realm discovery (email domain to IdP) | Check | Verified custom domains (`0052`) exist. Confirm domain-to-connection routing |
| Passwordless: email OTP / magic link | Have | GAP-PASSWORDLESS (2026-11-08): opt-in per realm. Code and link, single use, 5 minutes, browser-bound and tied to the PKCE authorization request. See `docs/PASSWORDLESS.md`. Not available for buyer dashboard sign-in |
| Passwordless: SMS OTP | Missing | Needs a phone provider |
| Passkeys / WebAuthn as primary login | Have | `webauthn.rs`, MFA-01 |
| Authentication profiles (identifier-first, etc.) | Partial | Authentication flows (FLOWS-01). Check for an identifier-first UX toggle |

## 4. Organizations (B2B)

| Feature | Status | Notes |
|---|---|---|
| Organizations with members and roles | Have | **Stronger than Auth0**: unlimited N-level hierarchy with inheritance (AUTHZ-01) |
| Per-org branding | Have | scoped login branding (`0049`) |
| Per-org enabled connections | Partial | Check that connections can be scoped to an org node |
| Member invitations (email, expiring link, role on accept) | Partial | Invite code exists in `console_admin.rs`. Confirm org-scoped invitations with roles |
| Org login prompt / `organization` param / org names in auth API | Check | |
| Auto-membership via enterprise connection | Missing | |
| Machine-to-machine org access | Missing | |

## 5. User management

| Feature | Status | Notes |
|---|---|---|
| Users CRUD, block/unblock, sessions revoke | Have | ADMIN-01 |
| Roles, groups, composite roles | Have | AUTHZ-01 |
| Enterprise groups (synced from IdP) | Partial | LDAP sync + SCIM groups. Need SAML/OIDC group claim mapping UI |
| `user_metadata` / `app_metadata` custom profile attributes | Missing | No custom attribute store found |
| Account linking (explicit, verified) | Have | first-broker-login linking with safe rules |
| User import / export (bulk JSON/CSV jobs) | Missing | SCIM covers inbound provisioning, but there is no bulk job API |
| Impersonation | Have | `exchange.rs` |
| SCIM 2.0 provisioning | Have | SCIM-01 |

## 6. Branding & messaging

| Feature | Status | Notes |
|---|---|---|
| Universal Login customization (logo, colors) | Have | `0047`, `0049`, `0051` |
| Full page template / custom CSS / prompt text overrides | Partial | |
| Custom domains (verified) | Have | `0052` |
| Email templates (verify, reset, welcome, invite, MFA) editable per tenant | Have | GAP-EMAIL-TPL (2026-11-13): `0076`, `email.rs`, `email-branding.tsx`, `docs/EMAIL-TEMPLATES.md`. Editable `verify_email`, `reset_password`, `welcome`, `invite`, and `mfa` templates with allowlisted `{{variable}}` placeholders, HTML escaping, preview, and test send |
| Email provider config per tenant (SMTP / SES / SendGrid…) | Have | GAP-EMAIL-TPL (2026-11-13): per-tenant `smtp` (mandatory TLS + SSRF guard) and `api` (SSRF-guarded HTTPS) providers with AES-256-GCM encrypted credentials bound to `tenant_id` (`docs/EMAIL-TEMPLATES.md`) |
| Phone templates + phone provider (Twilio, etc.) | Missing | |
| Localization (Auth0 has ~70 languages) | Partial | Uncommitted `web/i18n` + `messages/en.json, bn.json`. Rust-rendered pages still English only |
| Custom error page | Missing | |

## 7. Security

| Feature | Status | Notes |
|---|---|---|
| Brute-force protection (per account) | Have | lockout policy (`0048`, `login_security.rs`) |
| Suspicious IP throttling (many accounts, one IP) | Partial | Rate limits exist. Confirm per-IP, cross-account throttling with allow-lists |
| Breached password detection (HIBP k-anonymity) | Have | GAP-BREACHED-PW: checked at sign-up, change, reset, required action and admin-created users. Fail open or closed per tenant, and audited. Not checked at login |
| Bot detection / CAPTCHA (Turnstile/hCaptcha) | Missing | |
| Access Control: edge IP/geo/ASN allow/deny rules with monitor mode | Missing | P2 |
| Security Center dashboard (credential stuffing, signup attack, MFA bypass trends) | Partial | Activity analytics (`0056`) exists. Threat classification is missing |
| Supplemental signals / risk score for policies | Missing | |
| MFA: TOTP | Have | |
| MFA: WebAuthn security keys and platform biometrics | Have | |
| MFA: recovery codes | Missing | P1. Users locked out after losing their device |
| MFA: email OTP | Missing | |
| MFA: SMS / voice | Missing | Needs a phone provider |
| MFA: push (Guardian-like app) | Missing | P3 |
| MFA: Duo | Missing | P3 |
| MFA policy: never / always / adaptive | Partial | Step-up and conditional flows exist. No risk-based adaptive MFA |
| Remember trusted browser (idle/max lifetime) | Missing | |
| Show factor chooser on enrollment | Check | |

## 8. Extensibility (Actions / Forms)

| Feature | Status | Notes |
|---|---|---|
| Hooks at pre-registration, post-registration, post-login, credentials-exchange, password-reset, post-change-password, send-phone-message | Partial | GAP-HOOKS (2026-11-08): signed HTTPS webhooks per environment for pre-registration, post-registration, post-login (custom claims), post-change-password (covers reset) and credentials-exchange (RFC 8693). Fail closed, per-hook timeout and audit log. Notifications retry up to 6 times with backoff, dead-letter and pause (ACTIONS-01). See `docs/HOOKS.md`. No send-phone-message (no SMS provider) |
| Add custom claims to tokens in post-login | Partial | Protocol mappers (CLIENTS-01) cover static mappings. Reviewed code actions (ACTIONS-01) can add non-reserved claims; they are WebAssembly, not Node.js |
| Forms (progressive profiling, custom prompts mid-login) | Partial | Declarative hosted forms shown after sign-in, with a dashboard builder (`forms.rs`, 2026-11-11). No sign-up forms, conditional logic or multi-step flows; answers are not mapped to profile attributes |
| Marketplace / integrations | Missing | P3 |
| Actions library / versioning / logs | Partial | ACTIONS-01: versioned code actions with four-eyes review, publish, rollback and per-execution audit, run in an isolated runner (`docs/ACTIONS.md`); webhook template library; per-hook delivery log and queue. No Node.js/npm runtime, no action secrets store, no execution log output (actions have no logging capability) |

## 9. Monitoring & events

| Feature | Status | Notes |
|---|---|---|
| Tenant logs (searchable auth events) | Have | audit actor (`0035`), buyer audit read (`0044`) |
| Activity dashboard | Have | `activity-analytics.tsx`, `0056` |
| Log streams (webhook, Datadog, Splunk, S3, etc.) | Partial | GAP-LOGSTREAM (2026-11-13): environment-scoped HTTPS webhook streams (`0074`, `streams.rs`, `docs/EVENT-STREAMS.md`) with HMAC-SHA256 signing, category filtering (`authentication`, `user_lifecycle`, `security`, `management`), defense-in-depth secret/token redaction, 6-attempt retry with backoff, dead-letter queue, auto-pause on failure, and dashboard UI. Vendor-specific connectors (Datadog/Splunk/S3/EventBridge) are not built |
| Event Streams (user.created / updated / deleted to webhook / EventBridge) | Partial | GAP-LOGSTREAM (2026-11-13): `user.created`, `user.updated`, and `user.deleted` (including SCIM soft-deletes) stream to subscribed HTTPS webhook sinks (`docs/EVENT-STREAMS.md`). No AWS EventBridge connector |
| Metrics / tracing / backup / HA | Partial | OPER-01 still open |

## 10. Tenant settings

| Feature | Status | Notes |
|---|---|---|
| Multi-environment tenants (dev/staging/prod tags) | Have | realm environments (`0041`, `0057`, `0058`) |
| Tenant members (team admins) | Have | workspace team roles (`0045`) |
| Signing keys rotate/revoke | Have | TOKENS-01, RSA keys (`0018`) |
| Encryption keys / KMS / BYOK | Partial | `kms.rs`. OPER-01 covers HSM |
| ID token / userinfo encryption (JWE) | Missing | P3 |
| Session policy: persistent vs non-persistent, idle and max lifetimes | Partial | session lifetime in the security policy. Add idle vs absolute and persistent/non-persistent |
| Allowed ACR values list | Partial | `acr_values` handled. Add a tenant allow-list |
| `iss` in authorization response (RFC 9207) | Check | |
| `alg` in JWKS entries | Check | |
| Device flow user code format (charset / mask) | Partial | Device flow exists (`device.rs`). Make the code format configurable |
| Dynamic Client Registration (RFC 7591/7592) | Missing | P2. Needed for MCP / AI-agent clients |
| Client ID Metadata Document (CIMD) registration | Missing | P2, same MCP use case |
| Generic error in public signup (anti-enumeration) | Check | |
| Readiness check (production checklist) | Missing | `docs/RELEASE-CHECKLIST.md` exists, but not as an in-app check |
| Billing / subscription plans | Have | Paddle (`0055`), tiers (`0054`) |

---

## Where we are already ahead of Auth0

- Unlimited-depth organization hierarchy with inherited roles. Auth0 orgs are flat.
- Kerberos/SPNEGO and native LDAP federation, without an on-prem agent.
- CIBA (`ciba.rs`), which needs Enterprise in Auth0.
- SCIM 2.0 server built in.
- Self-hostable Rust server with Keycloak-compatible protocol behaviour.

---

## Proposed development backlog (ordered)

### P1: close the gaps buyers ask about first
1. **GAP-HOOKS**: signed webhook extensibility at pre-registration, post-login (with custom claims), post-registration, post-change-password and credentials-exchange. Timeouts, deny by default on failure for pre-* hooks, and per-hook logs.
2. **GAP-MFA-RECOVERY**: one-time recovery codes (hashed, shown once, regenerate) plus an email OTP factor.
3. **GAP-BREACHED-PW**: HIBP k-anonymity check at signup, reset and login, plus a complexity/history password policy.
4. **GAP-PASSWORDLESS**: email magic link / OTP connection, with rate limits and single-use codes.
5. **GAP-SOCIAL**: preset social providers (Google, Microsoft, Apple as OIDC; GitHub, Facebook, LinkedIn need OAuth2 adapters). No auto-linking on email.
6. **GAP-BCL**: OIDC Back-Channel Logout (`logout_token`, sid/sub, initiators: RP logout, IdP logout, password change, session revoke, account delete).
7. **GAP-LOGSTREAM**: log streams (HTTPS webhook first, then Datadog/Splunk/S3) and event streams for user lifecycle events.
8. **GAP-EMAIL-TPL**: per-tenant email templates and a per-tenant email provider.
9. **GAP-USER-META**: `user_metadata` / `app_metadata` with size limits, exposed to hooks and mappers.
10. **GAP-RT-LIFETIME**: per-client refresh token idle/absolute lifetimes and rotation leeway. Per-client ID token lifetime.

### P2: competitive
11. **GAP-JAR**: signed request objects (RFC 9101), with optional "require JAR" per client.
12. **GAP-MTLS**: mTLS client auth and certificate-bound tokens (RFC 8705).
13. **GAP-DCR**: Dynamic Client Registration plus CIMD for MCP/agent clients. Off by default.
14. **GAP-SELF-SSO**: customer-admin self-service SSO/SCIM/domain setup scoped to an org node.
15. **GAP-ENT-PRESETS**: Entra ID, Okta, Google Workspace, ADFS and PingFederate presets.
16. **GAP-BOT**: CAPTCHA (Turnstile/hCaptcha) on risk, plus per-IP cross-account throttling with allow-lists.
17. **GAP-SECCENTER**: threat dashboard (credential stuffing, signup attack, MFA bypass) built on activity analytics.
18. **GAP-TRUSTED-BROWSER**: remember-this-browser for MFA with idle/max lifetimes.
19. **GAP-ORG-INVITE**: org-scoped invitations, auto-membership via enterprise connection, M2M org access.
20. **GAP-IMPORT-EXPORT**: bulk user import/export jobs (bcrypt/argon2 hash import).
21. **GAP-SESSION-POLICY**: persistent vs non-persistent sessions, idle vs absolute lifetimes.
22. **GAP-I18N-SERVER**: finish the `web/i18n` work and localize the Rust-rendered login pages.
23. **GAP-SAML-IDP**: act as a SAML IdP for downstream apps (the Auth0 "SAML2 Web App" addon).

### P3: later
24. SMS/voice MFA and SMS passwordless (phone provider abstraction).
25. Adaptive / risk-based MFA.
26. Push MFA app, Duo.
27. Access Control edge rules (IP/geo/ASN, monitor mode).
28. MRRT, Google One Tap, anonymous sessions, Cross App Access (ID-JAG).
29. Forms conditional logic and sign-up forms, marketplace and integrations catalog.
30. JWE-encrypted ID tokens, an in-app production readiness check, and a custom error page.

### Open items still in TASKS.md
- OPER-01 (metrics, tracing, backup, HA, KMS/HSM), RELEASE-01 (security review and go/no-go), UI-01 (Next.js/MUI migration), SAAS-01 (self-service onboarding).

## Items marked "Check"
Confirm these by reading code or running a test before you plan work on them: front-channel logout, home realm discovery routing, per-org connections, org param in the auth API, factor chooser, RFC 9207 `iss`, JWKS `alg`, generic signup errors.
