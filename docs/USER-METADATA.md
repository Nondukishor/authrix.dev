# Custom Profile Attributes: user_metadata and app_metadata

## Overview

GAP-USER-META introduces custom profile attributes split by trust and write boundaries:

* **`user_metadata`**: User-facing preferences and profile data (e.g., UI theme, language preferences). Readable and editable by the authenticated user through the account console (`PUT /realms/{realm_id}/account-api/metadata` and `PUT /realms/{realm_id}/account-api/profile`), as well as by administrators. Relying parties must not make authorization decisions based on `user_metadata`.
* **`app_metadata`**: Administrator-controlled attributes (e.g., subscription tier, tenant-assigned customer ID, license flags). Editable only by the operator API (`/v1/tenants/{tenant_id}/users/{user_id}/metadata`) and delegated organization administrators with `admin:users:manage` permissions. It is **never** returned to or accepted from the self-service account console or any non-administrator API.

Both attributes are stored on the `users` table as `jsonb` columns with database-level schema constraints.

---

## Validation & Constraints

Both `user_metadata` and `app_metadata` must be JSON objects that satisfy the following security and operational limits:

| Constraint | Limit | Description |
|---|---|---|
| Type | Object | Must be a JSON object (`{}`). Arrays, strings, numbers, booleans, and null are rejected. |
| Compact Size | 16 KiB (16,384 bytes) | Maximum byte length of compact serialized JSON. Stored database limit allows up to 32 KiB for jsonb representation. |
| Max Nesting Depth | 4 levels | The root object is depth 1; `{"a":{"b":{"c":1}}}` is depth 3. Nesting beyond 4 is rejected. |
| Keys Per Object | 64 | Maximum keys in any single object in the hierarchy. |
| Total Keys | 256 | Maximum total key count across the entire object tree. |
| Key Length | 1–64 characters | Key names must match `[A-Za-z_][A-Za-z0-9_.-]{0,63}` and begin with a letter or underscore. |
| Prototype Pollution | Denied | Keys `__proto__`, `constructor`, and `prototype` are strictly forbidden. |
| Array Length | 100 items | Arrays within metadata may contain at most 100 elements. |
| Control Characters | No NUL | String values must not contain NUL (`\0`) bytes. |

Writes replace the entire object. Partial patching must be performed by reading and replacing the object.

---

## Access Control & Privilege Boundaries

### 1. Account Console (Self-Service)
* `GET /realms/{realm_id}/account-api`: Returns `user_metadata` only. `app_metadata` is completely omitted from the response.
* `PUT /realms/{realm_id}/account-api/metadata`: Replaces the signed-in user's own `user_metadata`.
* `PUT /realms/{realm_id}/account-api/profile`: Accepts optional `user_metadata` alongside first/last name and email.
* **Privilege Escalation Defense**: If any request to self-service endpoints contains the key `app_metadata` (even with a `null` value), the server immediately rejects the request with `403 Forbidden` (`app_metadata can only be changed by an administrator`).

### 2. Delegated Organization Admin Console
* `GET /realms/{realm_id}/admin-api/orgs/{org_id}/users/{user_id}`: Returns both `user_metadata` and `app_metadata`.
* `PUT /realms/{realm_id}/admin-api/orgs/{org_id}/users/{user_id}/metadata`: Allows delegated administrators with `admin:users:manage` over `org_id` to update `user_metadata`, `app_metadata`, or both.
* **Self-Grant Defense**: An administrator cannot modify their own account through the organization admin console (`manageable` rejects self-targeted operations), preventing administrators from granting themselves application metadata.

### 3. Operator API
* `GET /v1/tenants/{tenant_id}/users/{user_id}/metadata`: Returns `{ "user_metadata": {...}, "app_metadata": {...} }`.
* `PUT /v1/tenants/{tenant_id}/users/{user_id}/metadata`: Replaces either or both metadata objects. The request body enforces `#[serde(deny_unknown_fields)]` to reject malformed or unrecognized members.

---

## Integration with Protocol Mappers

OpenID Connect / OAuth2 client scopes can map custom metadata into token claims:

* **Mapper Types**: `user_metadata` and `app_metadata`.
* **Configuration**:
  * `claim`: Target claim name (e.g. `tier` or `preferences`).
  * `property`: Optional top-level key inside the metadata object. If specified, only that attribute is mapped; if omitted, the entire metadata object is mapped into the claim.
  * `id_token`: Include claim in signed ID tokens.
  * `userinfo`: Include claim in UserInfo endpoint responses.
* **Omission**: If the configured attribute is missing, null, or an empty object, no claim is added.
* **Reserved Claim Protection**: Metadata mappers cannot target reserved protocol claims (`sub`, `iss`, `aud`, `exp`, `nbf`, `iat`, `nonce`, `acr`, `amr`, `azp`, `auth_time`, `at_hash`, `c_hash`, `sid`).

---

## Integration with Hooks and Actions

* **Webhook Events**: Outbound webhook events (`post-login`, `pre-registration`, `post-registration`, `credentials-exchange`) include `user_metadata` and `app_metadata` in the `event.user` payload.
* **WebAssembly Actions**: Actions receive `user_metadata` and `app_metadata` within `event.user`. The action runner input buffer is sized to 64 KiB (`MAX_INPUT_BYTES`) to handle two full 16 KiB metadata payloads without truncation.

---

## SCIM 2.0 Behavior

* SCIM 2.0 (RFC 7643/7644) does **not** map `user_metadata` or `app_metadata`.
* The SCIM service strictly adheres to the core `urn:ietf:params:scim:schemas:core:2.0:User` schema.
* Requests containing unrecognized attributes (such as `app_metadata` or `userMetadata`) or unknown extension schemas are refused with `400 Bad Request`.
* SCIM user deprovisioning (tombstone) resets `user_metadata` and `app_metadata` to `'{}'::jsonb`.

---

## Audit Logging

All metadata modifications are audited under the appropriate actor:
* **Account updates**: Audited as `account.metadata_updated`.
* **Admin/Operator updates**: Audited as `user.metadata_updated`.
* **Audit Details**: The audit event records the modified field names (e.g., `{"fields": ["user_metadata"]}` or `{"fields": ["user_metadata", "app_metadata"]}`).
* **Data Redaction**: Values of metadata are never included in audit event logs.
