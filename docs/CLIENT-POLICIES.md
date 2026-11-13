# Realm client policies

A realm can restrict how all of its clients register and authenticate. This is a fixed
subset of Keycloak's client-policy executors, applied with the "any client" condition.
Evidence: track 7 in `evidence/KC-GAPS/checks.json`.

## API

`GET` and `PUT /v1/realms/{realm}/client-policies` with the operator bearer.

```json
{
  "require_confidential": false,
  "client_auth_methods": ["none", "client_secret", "private_key_jwt"],
  "require_par": false,
  "require_dpop": false
}
```

Unknown fields are rejected. `client_auth_methods` must hold 1 to 4 distinct values of `none`, `client_secret`,
`client_secret_jwt` and `private_key_jwt`.
`require_confidential` with only `none` is rejected. The response adds
`noncompliant_clients`: enabled clients that can no longer authenticate. Every change is
audited as `realm.client_policy_updated`.

## Enforcement

| Setting | Keycloak executor | Registration | Runtime |
| --- | --- | --- | --- |
| `require_confidential` | confidential-client | Operator, buyer and import registration of public clients fails. | A public client gets `invalid_client` at every client-authenticating endpoint. |
| `client_auth_methods` | secure-client-authenticator | A client whose method is not listed cannot be registered. | Authentication with a method not listed gets `invalid_client`. |
| `require_par` | secure-par-content | — | An authorization request without a pushed `request_uri` gets `invalid_request`. |
| `require_dpop` | dpop-bind-enforcer | — | A token request without a valid DPoP proof is rejected, for every grant. |

Existing clients are not changed when a policy tightens. They fail at runtime, and
`noncompliant_clients` lists them.

## Not implemented

Policy conditions other than "any client", multiple profiles, PKCE and redirect-URI
executors (PKCE S256 and exact HTTPS redirect URIs are already always required), FAPI
profiles, and a dashboard editor.
