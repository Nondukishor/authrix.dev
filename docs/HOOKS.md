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
- `Identity-Delivery-Id: <uuid, unique per event>`: the same for every retry of one event
- `Identity-Delivery-Attempt: <1-6>`
- `Identity-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>." + raw body)>`: `t` is the send time, so every attempt is signed afresh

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
4. Treat a delivery `id` they have already processed as a duplicate: acknowledge it with 2xx and do nothing. Retries and manual redeliveries reuse the `id`.

The reference implementations are `hooks::verify` (Rust) and `Receiver.verify` in the regression script.

## Transport

- Targets must be absolute HTTPS URLs with a public host: no credentials, no fragment, at most 2048 characters. The URL is checked when it is saved and again at every delivery.
- Delivery goes through the federation client: public IP addresses after DNS resolution, no redirects, no proxy, and a bounded response body.
- The timeout is set per hook: 100–5000 ms, default 2000 ms.
- For disposable test environments only, `FEDERATION_ALLOW_PRIVATE_HOSTS` and `FEDERATION_CA_FILE` relax the address and trust checks.
- Decision triggers are never retried: the caller is waiting, and any failure denies.

## Notification delivery (ACTIONS-01)

`post_registration` and `post_change_password` events are stored in `hook_deliveries` (migration 0072) and sent by a background worker in every API instance.

- **Attempts.** At most 6 per event. After failed attempt *n* the next one waits 10 s, 60 s, 5 min, 30 min, then 2 h (about 2.6 h in total). Any non-2xx answer, timeout, unreachable host, unsafe URL or undecryptable secret counts as a failure.
- **Idempotency.** One event has one delivery id for all attempts. A worker leases due rows with `FOR UPDATE SKIP LOCKED` for 60 s, so two instances never send the same attempt. A sender that crashes leaves its lease to expire and the attempt is retried, so delivery is at least once; receivers deduplicate on the id.
- **Dead letters.** After the sixth failure the event is `dead` and its hook is **paused** (`paused_reason: failures`, audited as `hook.paused` by `system`). A paused hook still queues new events but sends nothing until an owner resumes it.
- **Retry.** An owner can requeue a dead event with a fresh attempt budget. It keeps its delivery id. Pending and delivered events cannot be requeued.
- **Bodies.** The event body is stored until delivery, then removed. Dead letters keep it so they can be retried. Delivered and dead rows are deleted after 30 days.
- Only notification hooks can be paused. A blocking hook can be disabled instead; pausing one is refused, because skipping it would bypass the decision.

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
| PATCH | `/{id}` | `{url?, timeout_ms?, enabled?, paused?}` | The updated hook. `paused` applies to notification hooks only (400 otherwise) |
| POST | `/{id}/rotate-secret` | — | `{hook, secret}`. The old secret stops working at once |
| DELETE | `/{id}` | — | 204 |
| GET | `/{id}/deliveries` | — | The latest 50 delivery attempts: time, trigger, outcome, HTTP status, duration |
| GET | `/{id}/queue` | — | The latest 50 queued events: id, status (`pending`, `delivered`, `dead`), attempts, next attempt, last outcome. Never the body |
| POST | `/{id}/queue/{delivery}/retry` | `{}` | 202. Requeues a dead event; 409 for any other status |

**Secret storage.** Secrets look like `whsec_…`. They are stored only AES-256-GCM encrypted under the key-encryption key, with AAD bound to the realm and the hook.

**Audit.**
- Configuration changes are audited as `hook.created`, `hook.updated` (including pause and resume), `hook.secret_rotated`, `hook.delivery_retried` and `hook.deleted`.
- Every delivery attempt is audited as `hook.delivered`, with actor kind `system`, its `delivery_id` and `attempt`. Automatic pauses are audited as `hook.paused`.
- Delivery outcomes: `allowed`, `delivered`, `denied`, `reserved_claim`, `claims_too_large`, `invalid_response`, `claim_conflict` (the webhook tried to replace a code action's claim), `timeout`, `http_error`, `unreachable`, `insecure_url`, `secret_unavailable`, `client_unavailable`.

Code actions on blocking triggers run before the webhook; see `docs/ACTIONS.md`.
