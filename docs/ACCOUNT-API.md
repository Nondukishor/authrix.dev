# Account Management REST API (Keycloak-compatible)

`/realms/{realm}/account` serves the Keycloak Account REST API for one signed-in user. Paths,
JSON names and status codes follow Keycloak 26.4.2. `scripts/fixtures/keycloak-26.4.2-account.json`
records Keycloak's status codes and response shapes (keys and types, no values).
`scripts/keycloak_account_record.py` regenerates it from a disposable Keycloak container.

## Authentication

- Send `Authorization: Bearer <access token>`. The token must be a live user access token of this
  realm, and its granted scope must contain `account`.
- `account` stands for Keycloak's `account` audience. Create a client scope named `account` in the
  realm and assign it (default or optional) only to clients that may manage accounts. A token
  without it gets `401`, as Keycloak answers a token without the account audience.
- Browser cookies are not accepted, so the API needs no CSRF defence. The cookie-based console
  keeps its own `/realms/{realm}/account-api` routes.
- DPoP-bound tokens and the `DPoP` scheme are refused: no proof target is defined for these routes.
- An impersonation session can read but not change the account.
- Responses carry `Cache-Control: no-store`. A `401` carries `WWW-Authenticate: Bearer`.

## Resources

| Method and path | Behavior |
| --- | --- |
| `GET /` | `UserRepresentation` with `userProfileMetadata`. Unset names are omitted. |
| `POST /` | Updates `email`, `firstName`, `lastName`; `204`. A changed username, invalid email or name gives `400` with `field`, `errorMessage`, `params` and `errors`. A changed email waits for verification, as in the console. |
| `GET /sessions` | Active sessions: `id`, `ipAddress`, `started`, `lastAccess`, `expires` (seconds), `browser`, `clients`; the caller's has `current: true`. |
| `GET /sessions/devices` | Sessions grouped by User-Agent, with `os`, `browser`, `mobile`, `current`. |
| `DELETE /sessions?current=false` | Ends every other session (default). `current=true` also ends the caller's. |
| `DELETE /sessions/{id}` | Ends one own session. Unknown or foreign ids also answer `204`, like Keycloak. |
| `GET /credentials` | Containers `password`, `otp`, `webauthn-passwordless` with `userCredentialMetadatas`. `credentialData` is always `"{}"`. |
| `DELETE /credentials/{id}` | Removes an OTP authenticator or a passkey (`204`). The password gives `400`; an unknown id gives `404 {"error"}`. Removing the last sign-in method gives `400`. |
| `GET /linked-accounts` | Every enabled OIDC/SAML provider of the realm with `connected` and, when linked, `linkedUsername` (the external subject). |
| `DELETE /linked-accounts/{alias}` | Unlinks; an unknown link or the last sign-in method gives `400`. |
| `GET /applications` | Clients the user consented to or holds live tokens for, with `inUse`, `offlineAccess` and `consent`. |
| `GET /applications/{clientId}/consent` | The consent, `204` when none, `404` for an unknown client. |
| `POST` or `PUT /applications/{clientId}/consent` | Replaces the consent with `grantedScopes` (by `id` or `name`). Each scope must be assigned to the client; `openid` is added implicitly and not listed. |
| `DELETE /applications/{clientId}/consent` | Removes the consent and revokes every token the client holds for the user. |

Changes are audited as `account.profile_updated`, `account.sessions_ended`, `account.totp_removed`,
`account.passkey_removed`, `account.identity_unlinked`, `account.consent_granted` and
`account.consent_revoked`.

## Differences from Keycloak

- Audience is modeled as the `account` scope, because access tokens here are opaque.
- Revoking consent revokes all of the client's tokens for the user. Keycloak revokes only offline
  tokens.
- `ipAddress` and `browser` come from the `session.started` audit event. API logins (`/v1/login`)
  record no User-Agent, so they show `Other/Unknown`. `ipAddress` is set only with
  `TRUSTED_CLIENT_IP_HEADER`.
- Not implemented: `/groups`, `/resources` (UMA), linking a new provider through
  `GET /linked-accounts/{alias}`, and credential labels.
- `userConsentRequired` is `true` for every client except the built-in `account-console`, which
  never asks for consent ([ACCOUNT-CONSOLE.md](ACCOUNT-CONSOLE.md)).

## Evidence

Track 10 of `scripts/runtime_regression.py --keycloak-gaps` (`evidence/KC-GAPS/checks.json`)
compares every recorded call with this server: same status, and every Keycloak key present with
the same type. It also checks the rejected cases listed above and cross-user isolation.
