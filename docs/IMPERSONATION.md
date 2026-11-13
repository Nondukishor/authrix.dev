# Administrator impersonation

An administrator can sign in as another user to see what that user sees, as with
Keycloak's IMPERSONATION feature. Evidence: track 6 in `evidence/KC-GAPS/checks.json`.

## Who may impersonate

`POST /realms/{realm}/admin-api/orgs/{org}/users/{user}/impersonate` from the admin
console (browser session, allowed origin). All of these must hold:

- The administrator holds `admin:users:impersonate` at the organization. No role gets
  it by default, including the workspace owner role. Add it to a role explicitly.
- The administrator's session is strongly authenticated (`urn:identity:loa:2`).
- The same reach and outranking rules as every other user change apply: the user is in
  the administrator's reach, and every permission the user holds, the administrator also
  holds with at least the same scope. No one can impersonate themselves.
- The user is enabled, belongs to the realm, and has no pending required actions.
- The administrator's session is not itself an impersonated session.

## What happens

- The administrator's own session ends. The browser receives a new session as the user.
- The new session records `impersonator_id`, has `amr: ["impersonation"]` and
  `acr: urn:identity:loa:1`, and ends after 30 minutes. Refreshing cannot extend it.
  Relying parties see the `amr` value in ID tokens. A client that requires `loa:2`
  sends the browser to step-up, which the administrator cannot complete without the
  user's factor.
- The session can read the account and sign in to applications. It cannot change
  anything through the account, admin or buyer console APIs. It cannot enroll a TOTP
  authenticator or passkey, revoke the user's sessions, or assign roles. It cannot
  start another impersonation. This stops an impersonator from changing the user's
  email, password or factors.
- `user.impersonated` is audited with the administrator as the actor and the user as
  the resource.

## Not implemented

A Keycloak-style `impersonator` token claim, impersonation from the operator `/v1` API,
and a dashboard button. Use the admin console API.
