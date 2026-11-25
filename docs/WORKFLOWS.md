# Configurable Lifecycle Workflows (`KC-WORKFLOWS`)

This server provides data-defined user lifecycle automation workflows per realm (`realm_workflows` and `workflow_executions`). Workflows are strictly declarative data — no scripts, expressions, or arbitrary code are accepted or executed.

It is not Keycloak's experimental Workflows SPI or a general BPMN/DAG workflow engine.

## Triggers, Conditions, and Steps

### Triggers

- `user.inactive` — matches enabled users in the realm whose last recorded `session.started` audit event (or `users.created_at` when they have never signed in) is at least `conditions.inactive_days` (`1..=3650`) in the past. Re-triggers only if the user signs in after a completed execution and later becomes inactive again.
- `user.unverified` — matches enabled users in the realm with `email_verified = false` whose `created_at` is at least `conditions.unverified_hours` (`0..=8760`) in the past.
- `user.created` — matches enabled users in the realm whose `created_at` is at least `conditions.after_seconds` (`0..=2592000`, default `0`) in the past.

Optional filter fields on `conditions`:
- `email_verified` (`bool`)
- `has_role_id` (`UUID`, verified to belong to the workflow's realm)
- `in_organization_id` (`UUID`, verified to belong to the workflow's realm)

### Ordered Steps (`1..=8`)

- `{"type": "require_action", "action": "VERIFY_EMAIL" | "UPDATE_PASSWORD" | "CONFIGURE_TOTP" | "UPDATE_PROFILE" | "TERMS_AND_CONDITIONS"}`
- `{"type": "revoke_sessions"}` — deletes `mfa_pending` and `user_sessions` and revokes active `oauth_tokens` in the realm.
- `{"type": "disable_user"}` — sets `users.enabled = false` in the realm and revokes active `mfa_pending`, `user_sessions`, and `oauth_tokens`.
- `{"type": "notify_webhook", "url": "https://...", "timeout_ms": 2000}` — sends an SSRF-guarded HTTPS POST signed with `Identity-Signature: t=<unix>,v1=<hmac_sha256>` using the workflow's AES-256-GCM-sealed `wfsec_...` secret (returned once on creation or secret rotation). Payloads carry identifiers only (`execution_id`, `workflow_id`, `workflow_name`, `tenant_id`, `realm_id`, `trigger`, `user_id`, `occurred_at`).

## Scheduler, Safe-Failure Isolation, and Operator API

- `workflows::spawn_worker` evaluates due enabled workflows in the background using `FOR UPDATE SKIP LOCKED` leases (`schedule_interval_seconds` between `2` and `86400`), preventing duplicate runs across concurrent API instances.
- Workspace-operator accounts (`roles.workspace_operator = true`) and transient brokered sessions are never matched by automated lifecycle rules.
- Candidate users are isolated: if a step fails (such as `notify_webhook` returning HTTP 5xx, timing out, or failing delivery-time SSRF validation), remaining steps for that user are skipped, `workflow_executions` records `status = 'failed'` with `failed_step` and `error_code` (capped at 3 failed runs per user), `audit_events` records `workflow.step_failed`, and other users and workflows continue unaffected.

### Operator Endpoints (`Authorization: Bearer <ADMIN_API_TOKEN>`)

- `GET /v1/realms/{realm_id}/workflows`
- `POST /v1/realms/{realm_id}/workflows`
- `PUT /v1/realms/{realm_id}/workflows/{workflow_id}`
- `POST /v1/realms/{realm_id}/workflows/{workflow_id}/rotate-secret`
- `DELETE /v1/realms/{realm_id}/workflows/{workflow_id}`
- `POST /v1/realms/{realm_id}/workflows/evaluate`
- `GET /v1/realms/{realm_id}/workflows/{workflow_id}/executions`
