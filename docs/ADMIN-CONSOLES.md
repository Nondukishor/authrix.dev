# Account and admin web consoles (ADMIN-01)

Two browser consoles per realm, served by the API itself:

- `/realms/{realm}/console/account`: self-service for the signed-in user.
- `/realms/{realm}/console/admin`: organization-scoped user administration.

They are a static HTML shell, `/console/console.js` and `/console/console.css`. The script calls
JSON APIs under `/realms/{realm}/account-api` and `/realms/{realm}/admin-api`. There is no build step
and no third-party script.

## Who can get in

Both consoles authenticate **only** with the browser session cookie (`identity_session`).

- **Bearer tokens are refused.** Any request carrying an `Authorization` header gets 401 `console APIs accept only browser sessions`. That includes the bootstrap `ADMIN_API_TOKEN`, so the platform-operator secret is never a shortcut into a tenant view.
- **Signing in.** Opening a console without a session, or with a session of another tenant, redirects to `/browser/login?return_to=/realms/{realm}/console/{kind}`. The login, MFA, step-up, required-action and broker pages accept exactly these two console paths as return targets, and nothing appended to them.
- **The flow gate.** Before the page or any API call is served, the realm's authentication-flow gate (FLOWS-01) must be open. Otherwise the page redirects to step-up or to the required action, and the API answers 403 `interaction_required`; the script then reloads the page so the server can route the browser.
- **Writes.** Every state-changing call must carry `Origin` equal to `BROWSER_ORIGIN`. The session cookie is `SameSite=Lax` and `HttpOnly`.
- **Response headers.** Pages send `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`, together with `X-Frame-Options: DENY`, `no-store` and `Referrer-Policy: same-origin`. API responses are `no-store` and `nosniff`.
- **Rendering.** The script renders all server data as text nodes and never uses `innerHTML`.

## Account console

| Feature | API | Rules |
|---|---|---|
| Profile | `GET /account-api`, `PUT /account-api/profile` | A changed email is unverified. When the realm requires verification, the next request goes through VERIFY_EMAIL. |
| Password | `POST /account-api/password` | The current password is required when one exists; it is verified like a login and throttled per account. 12–1024 bytes. Other sessions end. Refused (409) for LDAP-managed users. |
| Authenticator | `POST /account-api/totp` | Adds a pending CONFIGURE_TOTP for the user. The verified enrollment page then runs, followed by step-up when the realm requires OTP. |
| Sessions | `GET /account-api/sessions`, `DELETE /account-api/sessions/{id}` | Own sessions only. |
| Passkeys | `DELETE /account-api/passkeys/{id}` | Adding a passkey uses `/browser/passkeys` and requires a recent (five-minute) loa:2 session; the registration ceremony is bound to that session. The last sign-in method cannot be removed. |
| Linked accounts | `DELETE /account-api/linked-accounts/{alias}` | Same last-method rule. |

## Admin console: authorization model

There is no global or tenant "super admin" in the console. Each admin call names an organization
(`/admin-api/orgs/{org}/...`), and the caller needs an `admin:*` permission **at that
organization**, computed by `effective_permissions`. That covers direct roles, group and parent-group
roles, composite roles, and inheritance down the N-level organization tree.

| Permission | Allows |
|---|---|
| `admin:users:read` | Organization tree, user list/search and user detail within reach |
| `admin:users:manage` | Enable/disable (disabling ends sessions and revokes OAuth tokens), add required actions |
| `admin:sessions:manage` | End all of a user's sessions and revoke their OAuth tokens |
| `admin:roles:assign` | Grant and revoke roles (existing AUTHZ-01 delegation rules) |

**Reach.** Reach is the organization itself. If the permission comes from a `subtree` grant, reach also includes every descendant at any depth. A `local` grant never reaches children.

**Managing another user requires all of the following:**
1. The target is not the caller. Your own account is managed from the account console.
2. Every active membership the target has, and every organization where the target holds a role grant (direct or through any group), lies inside the caller's reach. Otherwise the response is 403. A target with no membership in reach gets 404.
3. At each organization where the target holds grants, the caller holds every permission the target holds there, and subtree reach where the target's grant is subtree-scoped. This is computed with `held_permissions` (migration 0025), which ignores the target's enabled flag, so a disabled, more privileged administrator cannot be re-enabled by a junior one.

**Role grant and revoke.** Both go through `authz::may_delegate`. The caller needs `admin:roles:assign` at the assignment's organization, every permission of the role (composites expanded), and subtree reach for a subtree-scoped assignment. Revocation uses the same rule, so you can only remove what you could have granted.

All console writes are audited with the acting user (`actor_id`).

## Step-up session retirement

A browser step-up (`/browser/mfa` with an existing `identity_session` cookie) now deletes that
lower-assurance session after issuing the new one, and moves its OIDC/SAML broker logout bindings
across. The E2E suite shows that the old cookie stops working.

## Verified

`npm test`, which is `scripts/runtime_regression.py --console`, starts a disposable database and API,
then runs Playwright 1.64.1 in the installed Google Chrome. The 10 browser tests cover:

- the bootstrap token rejected on every tenant view;
- security headers;
- account profile, password and sessions;
- an org admin across a 4-level tree (disable/enable, end sessions, grant/revoke);
- a `local` delegated admin confined to one organization, with the parent, sibling, child, outside-reach and outranking negatives;
- a user without admin roles;
- tenant isolation;
- Origin enforcement;
- sign-out;
- self-service authenticator enrollment followed by a step-up that retires the old session.

A mutation check that disables the outranking guard makes the suite fail. Evidence:
`evidence/ADMIN-01/`.

## Not implemented

- Tenant self-service for provisioning: realms, clients, identity providers, flow policy, organizations, groups and memberships remain on the bootstrap-token `/v1/*` plane.
- An audit-log viewer, user creation and invitations, and fine-grained per-attribute admin permissions.
- Localization and theming.
- Keycloak's admin console and REST API shapes are **not** reproduced, and Keycloak parity is not claimed.
