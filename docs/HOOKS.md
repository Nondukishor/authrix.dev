# Extensibility hooks (GAP-HOOKS)

Signed outbound HTTPS webhooks that run at fixed points of the identity flow. Code: `backend/crates/identity-api/src/hooks.rs`, migration `0064_realm_hooks.sql`. Regression: `PG_BIN=… python3 scripts/hooks_regression.py`.

## Triggers

Each environment (realm) can register **one hook per trigger**.

| Trigger | When | Kind | Answer |
|---|---|---|---|
| `pre_registration` | Hosted sign-up (`POST /browser/signup`), before the user is created | Decision | `{"allow": true}` or `{"allow": false}` |
| `post_registration` | After a hosted sign-up commits | Notification | Any 2xx |
| `post_login` | Authorization-code exchange, device-code and CIBA token grants, before tokens are issued | Decision | `{"allow": true, "claims": {…}}` |
| `post_change_password` | After a self-service change, an email reset, the `UPDATE_PASSWORD` required action, or an operator password set | Notification | Any 2xx |
| `credentials_exchange` | RFC 8693 token exchange (`exchange.rs`), before the exchanged token is issued | Decision | `{"allow": true, "claims": {…}}` |

- Users are tenant-wide. A `post_change_password` event therefore goes to every enabled `post_change_password` hook in the user's tenant. It never goes to another tenant.
- A refresh-token rotation does not call `post_login`. Its claims are copied forward from the original grant.
- Not covered:
  - JIT users from federation, SCIM and the operator API (none of these is a sign-up).
  - `client_credentials`, because that grant does not exist yet.

## Decision rules (fail closed)

A decision trigger denies unless the hook returns a 2xx response, within its timeout, whose body is a JSON object with `"allow": true`. These cases all deny:

- a timeout, connection failure or non-2xx status;
- a body that is not JSON, or larger than 256 KiB;
- an unknown top-level key (only `allow`, `claims` and `reason` are allowed);
- a `"reason"` value is accepted but ignored;
- a target URL that fails the SSRF guard;
- a signing secret that cannot be decrypted;
- a delivery that cannot be audited.

What a denial looks like to the caller:

| Trigger | Result of a denial |
|---|---|
| Sign-up | 403. No user is created. |
| Code exchange | `invalid_grant`, and the code stays consumed. |
| Device or CIBA grant | `access_denied`, and the request is marked denied. |
| Token exchange | `invalid_grant`. |

## Custom claims

`claims` is accepted only from `post_login` and `credentials_exchange`.

**Limits.** At most 32 keys and 4 KiB serialized. Each key is 1–128 characters with no control characters.

**Reserved names.** These cannot be set: `iss`, `sub`, `aud`, `exp`, `nbf`, `iat`, `jti`, `nonce`, `acr`, `amr`, `auth_time`, `azp`, `sid`, `at_hash`, `c_hash`, `s_hash`, `cnf`, `scope`, `client_id`, `act`, `may_act`, `events`, `active`, `token_type`, `token_kind`.

**A reserved name denies the request; it is not dropped.** The deny is recorded with outcome `reserved_claim`.

**Where accepted claims appear:**
- in the ID token;
- in introspection of the access and refresh tokens (protocol members always win);
- in tokens issued later in the same refresh family.

## Request format

`POST <url>` with `Content-Type: application/json` and these headers:

- `Identity-Hook-Id: <hook uuid>`
- `Identity-Delivery-Id: <uuid, unique per delivery>`
- `Identity-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>." + raw body)>`

```json
{"id":"<delivery id>","trigger":"post_login","created_at":1762560000,
 "tenant_id":"…","realm_id":"…","hook_id":"…",
 "event":{"user":{"id":"…","username":"…","email":"…","email_verified":true},
          "client":{"client_id":"…"},"grant_type":"authorization_code","scope":"openid",
          "authentication":{"amr":["pwd"],"acr":"…","auth_time":1762559990}}}
```

Payloads never contain passwords, password hashes, codes, tokens or secrets.

**Receivers must:**
1. Compute the HMAC over the **raw** body.
2. Compare it in constant time.
3. Reject a `t` more than **300 seconds** from their own clock.
4. Reject a delivery `id` they have already seen.

The reference implementations are `hooks::verify` (Rust) and `Receiver.verify` in the regression script.

## Transport

- Targets must be absolute HTTPS URLs with a public host: no credentials, no fragment, at most 2048 characters. The URL is checked when it is saved and again at every delivery.
- Delivery goes through the federation client: public IP addresses after DNS resolution, no redirects, no proxy, and a bounded response body.
- The timeout is set per hook: 100–5000 ms, default 2000 ms.
- For disposable test environments only, `FEDERATION_ALLOW_PRIVATE_HOSTS` and `FEDERATION_CA_FILE` relax the address and trust checks.
- Notifications are sent once, in the background, with no retry. Durable retries and dead-letter handling belong to GAP-LOGSTREAM.

## Management API

All endpoints are under `/realms/{realm}/buyer-api/hooks`.

**Access.** Each call needs:
- a browser session;
- a same-origin request for writes;
- `admin:authentication:manage` permission in the realm's tenant.

Another tenant's hook returns 404.

| Method | Path | Body | Result |
|---|---|---|---|
| GET | `` | — | Hooks, without secrets |
| POST | `` | `{trigger, url, timeout_ms?}` | 201 `{hook, secret}`. The secret is shown once, 409 if the trigger is already used |
| PATCH | `/{id}` | `{url?, timeout_ms?, enabled?}` | The updated hook |
| POST | `/{id}/rotate-secret` | — | `{hook, secret}`. The old secret stops working at once |
| DELETE | `/{id}` | — | 204 |
| GET | `/{id}/deliveries` | — | The latest 50 deliveries: time, trigger, outcome, HTTP status, duration |

**Secret storage.** Secrets look like `whsec_…`. They are stored only AES-256-GCM encrypted under the key-encryption key, with AAD bound to the realm and the hook.

**Audit.**
- Configuration changes are audited as `hook.created`, `hook.updated`, `hook.secret_rotated` and `hook.deleted`.
- Every delivery is audited as `hook.delivered`, with actor kind `system`.
- Delivery outcomes: `allowed`, `delivered`, `denied`, `reserved_claim`, `claims_too_large`, `invalid_response`, `timeout`, `http_error`, `unreachable`, `insecure_url`, `secret_unavailable`, `client_unavailable`.
