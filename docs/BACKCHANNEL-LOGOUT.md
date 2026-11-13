# OIDC Back-Channel Logout 1.0 (GAP-BCL)

**Status:** Implemented (`migrations/0075_backchannel_logout.sql`, `backend/crates/identity-api/src/backchannel_logout.rs`, `backend/crates/identity-api/src/oidc.rs`, `backend/crates/identity-api/src/buyer.rs`, `apps/dashboard/app/components/buyer-dashboard.tsx`).

## Overview

Each OAuth/OIDC client (`oauth_clients`) in a workspace environment (`realm`) can register an HTTPS `backchannel_logout_uri` and `backchannel_logout_session_required` flag (default `true`). When a session or account terminates, the identity server signs an OpenID Connect Back-Channel Logout 1.0 `logout_token` JWT and delivers it via an asynchronous, SSRF-guarded `POST` to every Relying Party that holds an active grant on that session.

## Discovery Metadata

`GET /realms/{realm_id}/.well-known/openid-configuration` advertises:

- `"backchannel_logout_supported": true`
- `"backchannel_logout_session_supported": true`

## Per-Client Configuration & Policy

- **Operator API (`POST /v1/clients`):** Accepts optional `backchannel_logout_uri` and `backchannel_logout_session_required` (defaults to `true`).
- **Buyer API (`/realms/{realm_id}/buyer-api/applications` and `/realms/{realm_id}/buyer-api/application-metadata`):** Returns and updates `backchannel_logout_uri` and `backchannel_logout_session_required` on interactive applications (`spa`, `regular_web`, `native`).
- **Validation Rules:**
  - `backchannel_logout_uri` must be a valid `https://` URL between 9 and 2048 characters, with no fragment (`#`), no wildcard (`*`), no control characters, no embedded userinfo credentials, and no private/loopback/link-local/metadata IP literal (`federation_net::remote_url`).
  - `machine_to_machine` applications cannot register a `backchannel_logout_uri` (enforced both in `buyer::validate_application_policy` and by the database check constraint `oauth_clients_m2m_no_redirects`).

## `logout_token` Structure (OIDC Back-Channel Logout 1.0 §2.4)

- **JWS Header:**
  - `alg`: `"RS256"`
  - `typ`: `"logout+jwt"`
  - `kid`: Active realm RS256 signing key identifier from `realm_signing_keys`
- **JWT Claims:**
  - `iss`: `"{issuer_base}/realms/{realm_id}"`
  - `sub`: User UUID (`users.id`)
  - `aud`: Client identifier (`oauth_clients.client_id`)
  - `iat`: Issued-at Unix timestamp (seconds)
  - `exp`: `iat + 120` (2-minute lifetime)
  - `jti`: Unique UUIDv4 per signed token
  - `events`: `{"http://schemas.openid.net/event/backchannel-logout": {}}`
  - `sid`: Base64url-encoded SHA-256 of the session binding hash (`rp_logout::sid(session_hash)`), matching the `sid` claim emitted in the RP's `id_token`
  - **`nonce`:** Strictly omitted (`nonce` is prohibited by OIDC Back-Channel Logout 1.0 §2.4).

## Logout Initiators

Deliveries are enqueued transactionally in `backchannel_logout_deliveries` across all five initiator classes:

1. **`rp_logout`:** Relying Party-initiated logout (`POST /realms/{realm_id}/protocol/openid-connect/logout`).
2. **`idp_logout`:** Identity Provider-initiated logout (`POST /browser/logout`, `POST /v1/logout`, `POST /realms/{realm_id}/broker/{alias}/logout`, `POST /realms/{realm_id}/broker/{alias}/saml/logout`, and inbound SAML IdP-initiated `SLO`).
3. **`password_change`:** Password updates (`POST /v1/credentials/password`, `POST /realms/{realm_id}/account-api/password`, `POST /browser/reset-password/confirm`, and `POST /browser/required-actions` `UPDATE_PASSWORD` via `user_credentials_backchannel_logout_trigger`).
4. **`session_revoke`:** Explicit session revocation (`DELETE /v1/sessions/{id}`, `POST /v1/sessions/revoke-all`, `DELETE /realms/{realm_id}/account-api/sessions/{id}`, `DELETE /realms/{realm_id}/admin-api/orgs/{org_id}/users/{user_id}/sessions`, TOTP enrollment session cleanup, and refresh-token reuse retirement). MFA step-up session replacement (`retire_stepped_up`) is tagged `step_up` and excluded so upgrading assurance during sign-in does not log out RPs.
5. **`account_delete`:** User disable, SCIM deprovisioning, LDAP deprovisioning, or hard user deletion (`PUT /realms/{realm_id}/admin-api/orgs/{org_id}/users/{user_id}/enabled`, `DELETE / PUT / PATCH /realms/{realm_id}/scim/v2/Users/{user_id}`, `federation_ldap::revoke_user`, and `DELETE FROM users` via `users_backchannel_logout_delete_trigger` / `users_backchannel_logout_update_trigger`).

## Delivery Worker, Bounded Retries & SSRF Guard

- `backchannel_logout::spawn_worker` polls due `pending` rows using `FOR UPDATE SKIP LOCKED` with a 30-second lease.
- Each delivery re-validates `backchannel_logout_uri` through `federation_net::remote_url` and sends `POST` with `Content-Type: application/x-www-form-urlencoded`, `Cache-Control: no-store`, `Pragma: no-cache`, and body `logout_token=<jwt>` via `federation_net::client()`.
- HTTP `2xx` (`200 OK` or `204 No Content`) settles the delivery as `delivered`.
- HTTP `400 Bad Request` or SSRF policy failure settles immediately as `failed` without retry (per OIDC Back-Channel Logout 1.0 §2.8).
- Transient `5xx`, timeout, or network errors retry up to `max_attempts = 4` with `[1s, 5s, 30s]` backoff before settling as `failed`.
- Every attempt records a `backchannel_logout.delivered` audit event in `audit_events`.
