# Per-Tenant Email Templates & Email Provider (`GAP-EMAIL-TPL`)

## Overview

Each tenant can customize the five transactional email templates (`verify_email`, `reset_password`, `welcome`, `invite`, and `mfa`) and configure a tenant-scoped outbound email provider (`smtp` with mandatory TLS or `api` over SSRF-guarded HTTPS). When no tenant provider is configured or enabled, delivery falls back to the process-wide `SMTP_URL` / `MAILTRAP_TOKEN` transport when available.

## Database Schema (`0076_email_templates_and_provider.sql`)

- `tenant_email_providers`:
  - `tenant_id UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE`
  - `kind TEXT NOT NULL CHECK (kind IN ('smtp', 'api'))`
  - `enabled BOOLEAN NOT NULL DEFAULT TRUE`
  - `from_address TEXT NOT NULL`
  - `from_name TEXT`
  - `smtp_url TEXT`
  - `api_url TEXT`
  - `encrypted_credential BYTEA NOT NULL` — AES-256-GCM ciphertext sealed via `OidcConfig::seal_bound` with AAD `identity-tenant-email-provider:v1:{tenant_id}`.
- `tenant_email_templates`:
  - `(tenant_id, kind)` composite primary key where `kind IN ('verify_email', 'reset_password', 'welcome', 'invite', 'mfa')`.
  - `enabled BOOLEAN NOT NULL DEFAULT TRUE`
  - `subject TEXT NOT NULL`
  - `intro TEXT NOT NULL`
  - `button_label TEXT NOT NULL DEFAULT ''`
  - `closing TEXT NOT NULL`

## Template Kinds & Allowlisted Variables

Templates use `{{variable}}` placeholders from a strict per-template allowlist. Unknown variables, unclosed/unmatched braces, executable template syntax (`{{{`, `{%`, `<%`, `${`), raw HTML tags (`<` or `>`), and control characters in single-line fields are rejected with `400 Bad Request`.

| Template Kind | Default Enabled | Allowlisted Variables | Notes |
| --- | --- | --- | --- |
| `verify_email` | `true` | `brand_name`, `user_email`, `action_url`, `expires_minutes` | Sent for owner onboarding, user signup, and admin verification resend. |
| `reset_password` | `true` | `brand_name`, `user_email`, `action_url`, `expires_minutes` | Sent for password recovery requests. |
| `welcome` | `false` | `brand_name`, `user_email`, `action_url` | Sent automatically after `/browser/verify-email` succeeds when enabled by the tenant. |
| `invite` | `true` | `brand_name`, `user_email`, `organization_name`, `action_url`, `expires_days` | Sent when an organization administrator invites a user. |
| `mfa` | `true` | `brand_name`, `user_email`, `code`, `expires_minutes` | Sent for email MFA challenges. Must include `{{code}}` and cannot include a button label or URLs. |

During rendering:
- Subject lines strip `\r`, `\n`, `\0`, and control characters to prevent SMTP header injection.
- Multipart HTML bodies HTML-escape both static template copy and every interpolated variable value (`&`, `<`, `>`, `"`, `'`).

## Provider Security Invariants

- **SMTP (`kind = "smtp"`)**:
  - Must use `smtps://` or `smtp://...?tls=required`. Plaintext or opportunistic TLS URLs are rejected (`400`).
  - Passwords must never be embedded in `smtp_url`; the password is supplied in `credential` and encrypted at rest.
  - Private, loopback, link-local, and metadata IP/host targets are rejected at both configuration time and DNS resolution time unless explicitly allowlisted for local test harnesses via `FEDERATION_ALLOW_PRIVATE_HOSTS`.
- **HTTPS API (`kind = "api"`)**:
  - Validated with `federation_net::remote_url` (`https://` only, no credentials or fragments, public host/IP) and dispatched through the SSRF-guarded `federation_net::client()` with `Authorization: Bearer <credential>`.
- **Secret Handling**:
  - `GET /realms/{realm_id}/buyer-api/email-provider` returns `has_credential: true|false` and never returns the plaintext credential.
  - Audit events (`tenant.email_provider.updated`, `tenant.email_provider.deleted`, `tenant.email_provider.tested`, `tenant.email_template.updated`, `tenant.email_template.reset`, `tenant.email_template.test_sent`) never record credentials or tokens.

## Buyer API Endpoints

All endpoints require a same-origin browser session (`identity_session` cookie + `Origin` header on state-changing requests) with `admin:branding:manage` at the tenant root organization:

- `GET /realms/{realm_id}/buyer-api/email-provider`
- `PUT /realms/{realm_id}/buyer-api/email-provider`
- `DELETE /realms/{realm_id}/buyer-api/email-provider`
- `POST /realms/{realm_id}/buyer-api/email-provider/test`
- `GET /realms/{realm_id}/buyer-api/email-templates`
- `PUT /realms/{realm_id}/buyer-api/email-templates/{kind}`
- `DELETE /realms/{realm_id}/buyer-api/email-templates/{kind}`
- `POST /realms/{realm_id}/buyer-api/email-templates/{kind}/preview`
- `POST /realms/{realm_id}/buyer-api/email-templates/{kind}/test-send`
