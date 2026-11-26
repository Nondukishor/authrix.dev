# Keycloak-Compatible Admin REST API (`KC-ADMIN-API`)

This server exposes a Keycloak-shaped `/admin/realms/{realm_id}/...` REST surface alongside the native `/v1` operator API and `/realms/{realm_id}/admin-api` console API.

It is not a full Keycloak Admin REST API parity claim; only the endpoints documented below are implemented, and every endpoint enforces strict tenant and realm isolation with zero global-admin bypass for user callers.

## Authentication & Authorization

Every `/admin/realms/{realm_id}/...` request authenticates via one of:
1. **Realm-bound OAuth user access token** (`Authorization: Bearer <token>` issued in `realm_id`, non-transient) whose user holds the required `admin:*` permission in `realm_id` (or `workspace_operator` in the owning tenant).
2. **Browser session cookie + CSRF `Origin`** (for Admin Console v2) with the same permission check.
3. **Operator bearer token** (`ADMIN_API_TOKEN`) for infrastructure automation (audited as `actor_kind = 'operator'`).

Cross-realm tokens, transient brokered sessions, revoked tokens, and unprivileged users are denied (`401`/`403`).

## Supported Endpoints

- `GET/PUT /admin/realms/{realm_id}` (`admin:authentication:manage`)
- `GET/POST /admin/realms/{realm_id}/users` (`admin:users:read` / `admin:users:manage`)
- `GET/PUT/DELETE /admin/realms/{realm_id}/users/{user_id}` (`admin:users:read` / `admin:users:manage`)
- `PUT /admin/realms/{realm_id}/users/{user_id}/reset-password` (`admin:users:manage`, enforced via `security_policy::check_password`)
- `GET /admin/realms/{realm_id}/users/{user_id}/sessions` & `POST /admin/realms/{realm_id}/users/{user_id}/logout` (`admin:sessions:manage`)
- `GET/POST /admin/realms/{realm_id}/groups` & `DELETE /admin/realms/{realm_id}/groups/{group_id}` (`admin:users:read` / `admin:organizations:manage`)
- `GET/POST /admin/realms/{realm_id}/roles` & `DELETE /admin/realms/{realm_id}/roles/{role_name}` (`admin:users:read` / `admin:roles:manage`; `workspace_operator` roles cannot be deleted)
- `GET/POST /admin/realms/{realm_id}/clients` & `PUT/DELETE /admin/realms/{realm_id}/clients/{client_id}` (`admin:authentication:manage`)
- `GET /admin/realms/{realm_id}/identity-provider/instances` & `DELETE .../instances/{alias}` (`admin:authentication:manage`; secrets redacted)
- `GET /admin/realms/{realm_id}/events` (`admin:audit:read`; details redacted via `streams::redact`)
