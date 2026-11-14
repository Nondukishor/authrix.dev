# Account Console (Keycloak Account Console v3 equivalent)

`/realms/{realm}/account/` serves an account console built only on the
[Account REST API](ACCOUNT-API.md), as Keycloak's Account Console v3 (feature `ACCOUNT_V3`) is.
The cookie-based console at `/realms/{realm}/console/account` still exists for features the
REST API does not cover (password change, authenticator and passkey enrollment, recovery codes,
email codes, metadata).

## Pages

| Path | Account REST API calls |
| --- | --- |
| `/realms/{realm}/account/` and `/personal-info` | `GET /`, `POST /` (field errors from `errors[]`) |
| `/account-security/signing-in` | `GET /credentials`, `DELETE /credentials/{id}` (only `removeable` types) |
| `/account-security/device-activity` | `GET /sessions/devices`, `DELETE /sessions/{id}`, `DELETE /sessions?current=false` |
| `/account-security/linked-accounts` | `GET /linked-accounts`, `DELETE /linked-accounts/{alias}` |
| `/applications` | `GET /applications`, `DELETE /applications/{clientId}/consent` |

The pages share the API path. The dashboard proxy serves the page only for a browser navigation:
`GET`/`HEAD`, `Accept` containing `text/html`, and no `Authorization` header. Every other request
reaches the API.

## Sign-in

- Every realm has a built-in public client `account-console`, created by migration
  `0090_account_console_client.sql` for existing realms and by a trigger for new ones. It has the
  default scopes `openid` and `account`, which the migration also creates in each realm.
- The console runs the authorization code flow with PKCE (`S256`), `state` and `nonce`. The
  browser session cookie answers the authorization endpoint; the token request and API calls send
  no cookies. Tokens stay in memory. The PKCE verifier and state stay in `sessionStorage` for the
  redirect and are removed when the callback is handled. A callback whose `state` does not match a
  pending sign-in is refused before any token request. A reload signs in again silently.
- The client's redirect URI is the path `/realms/{realm}/account/`, resolved against
  `BROWSER_ORIGIN` (the origin that serves the browser pages). Only built-in clients may register
  a path; registered clients still need absolute HTTPS URIs. Any other origin, path or relative
  URI is refused with `invalid_redirect_uri`.
- `account-console` never shows a consent screen, as in Keycloak. The Account REST API reports
  `userConsentRequired: false` for it.
- Built-in clients are hidden from the buyer application list, counts, editing and branding, and
  from realm export. They still appear in `/realms/{realm}/account/applications` and are subject
  to realm client policies: a policy that requires confidential clients or PAR also stops the
  console (and lists `account-console` as noncompliant).
- `GET /v1/realms/{realm}/client-scopes` lists a realm's scopes, so operators can assign the
  built-in `openid` and `account` scopes to their own clients.

## Differences from Keycloak

- No credential set-up or update actions (`createAction`, `updateAction`): Keycloak starts them
  as application-initiated actions (`kc_action`), which this server does not support. Use the
  cookie-based console for them.
- No linking of a new provider, no `/groups` and no `/resources` (UMA) pages, because the Account
  REST API does not serve them.
- The console is this project's MUI design, not PatternFly. Account themes are not supported.
- A realm that registered its own `account-console` client before the migration keeps it; the
  console then uses that client and its redirect URIs.

## Evidence

- `apps/dashboard/e2e/account-console.spec.mjs` (mocked API): PKCE parameters and verifier,
  every page and change sent only to `/realms/{realm}/account` with the bearer token and no
  cookies, wrong-state and unsolicited callbacks refused, axe WCAG 2.1 A/AA on every page, 375px
  layout.
- `apps/dashboard/e2e/account-console-live.spec.mjs`, run by
  `scripts/runtime_regression.py --account-console`: real Chrome through the Next.js dashboard and
  a disposable API. Sign-in without consent, saved profile change, every page, axe, the redirect
  URI negatives, and the API answering non-browser calls on the shared path.
