# Client scopes, mappers and consented claims

CLIENTS-01 adds client scopes on top of the existing authorization-code grant. A client with no scope assignments still accepts only `openid`. Once a client has assignments, the grant is the default scopes plus the optional scopes that were requested, minus any scope whose role policy the user does not meet. Every scope in that grant needs its own consent row. The authorization code and the access token store that set, and protocol mappers add claims only for scopes in it.

## Configuration

All of these routes use the operator credential.

Create a scope with `POST /v1/realms/{realm_id}/client-scopes` and `{ "name": "email" }`. Names are lowercase. `openid` is a normal scope name when a client is configured this way, and it has to be assigned or the request is `invalid_scope`.

Add a mapper with `POST /v1/realms/{realm_id}/client-scopes/{scope_id}/mappers`:

```json
{
  "name": "email",
  "mapper_type": "user_property",
  "config": {
    "claim": "email",
    "property": "email",
    "id_token": true,
    "userinfo": true
  }
}
```

`property` is one of `username`, `email`, `email_verified`, `given_name` or `family_name`. `mapper_type` `realm_roles` omits `property` and writes the claim as an array of role names. The claim name cannot be a protocol claim (`iss`, `sub`, `aud`, `exp`, `iat`, `auth_time`, `nonce`, `amr`, `acr`, and the other registered names). A mapper has to target the ID token, UserInfo, or both. Two mappers on the same client cannot write the same claim.

Assign the scope with `POST /v1/realms/{realm_id}/clients/{client_pk}/scopes` and `{ "scope_id", "kind": "default" }` or `"optional"`. The client and the scope must belong to the same realm.

Map a realm role into tokens with `POST /v1/realms/{realm_id}/clients/{client_pk}/role-mappings` and `{ "role_id" }`. The `realm_roles` mapper emits a role only when it is mapped on that client and `user_has_role` is true (direct assignment, group assignment, or a composite). Other roles the user holds are left out.

A scope policy is `POST /v1/realms/{realm_id}/client-scopes/{scope_id}/policies` and `{ "role_id" }`. Every listed role is required. `openid` cannot have a policy. A scope the user is not allowed to receive is omitted from the grant and from the consent page. It is not rejected as `invalid_scope`; a scope the client was never assigned is.

## What the token contains

The ID token is still the RS256 token from OIDC-01. Mapper claims are added after the protocol claims, and a mapper cannot replace those. UserInfo returns `sub` plus the mappers marked `userinfo` for the access token's scope. A scope that was consented earlier but not included in this grant does not contribute claims. UserInfo also drops a claim when the scope's role policy no longer holds. An ID token that was already signed keeps its claims until it expires.

Discovery lists the realm's scope names (always including `openid`) and the mapper claim names.

## Verification

```sh
cargo build --locked --bins --target-dir target
.venv/bin/python scripts/runtime_regression.py --clients
```

The suite uses a disposable database and a synthetic user. It checks an unassigned scope, a duplicate scope, a legacy client, a reserved claim name, a cross-realm scope, a cross-tenant role, consent that does not include a policy-blocked scope, mapped roles (including one reached through a composite), and a later request whose signed token omits optional scopes the user has already consented to.

## Limits

There is no script mapper, no pair-wise claim transformation, and no per-client consent screen beyond the scope list. This is not a Keycloak client-scope or authorization-services parity claim.
