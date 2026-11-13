# SCIM 2.0 user provisioning

SCIM-01 adds a realm-mounted user directory for the operator bearer. Users belong to the tenant, so every enabled realm of that tenant sees the same users. A user id from another tenant is not found. Creating a user never attaches an existing account: a repeated userName, email or externalId is a conflict.

Responses use `application/scim+json`. `meta.location` is built from the configured issuer, not the request Host header.

## What is supported

`GET /realms/{realm_id}/scim/v2/ServiceProviderConfig` reports patch and bulk (at most 10 operations), filter (at most 100 results), and no sorting, etag or password change. `ResourceTypes` and `Schemas` describe User only. `GET .../Groups` is not found.

`POST /realms/{realm_id}/scim/v2/Users` accepts the core User schema with `userName`, `externalId`, `active`, `name.givenName`, `name.familyName` and one `emails` entry. `userName` is 1–200 characters, ASCII letters, digits, `.`, `_`, `@`, `+` or `-`, and cannot start with `scim-deleted-`. A password field, a second email, or any other attribute is rejected and nothing is stored. `email_verified` stays false. The response may show `emails[].verified`, which is only a reflection of that flag.

`GET` returns one user or a page. `startIndex` is 1-based. `count` is 0–100. `sortBy`, `attributes` and `excludedAttributes` are rejected.

A filter is one comparison. The value is a bound parameter. Supported filters are `userName` `eq` / `sw` / `co`, and `eq` on `externalId`, `emails.value`, `name.givenName`, `name.familyName` and `active`. `and`, `or`, `not` and the other operators are rejected. Text values must be quoted.

`PUT` replaces the same attributes. `PATCH` accepts up to 10 `add`, `replace` or `remove` operations on those attributes, or a value object without a path. `userName` and `active` cannot be removed. Attribute names are compared without case.

`POST .../Bulk` runs `POST /Users`, `PATCH /Users/{id}` and `DELETE /Users/{id}` in order. Each operation has its own transaction. `failOnErrors` stops the request after that many errors; earlier operations stay committed. More than 10 operations is rejected before any of them run.

## Deprovisioning

`PATCH` with `active` false disables the user and deletes that user's sessions and pending MFA challenges. The user remains readable with `active: false`, and a later patch can enable them again. The password, if one was set through the existing credential route, is left in place.

`DELETE` hides the user. The row stays because other tables reference it, with `enabled` false, the userName rewritten to `scim-deleted-{id}`, and email, externalId and names cleared. Sessions and pending MFA are deleted. A later `GET` or filter does not return the user, and the original userName and email can be issued again. A deleted user cannot be patched back.

Disabling a user who was imported from LDAP changes only the local account. SCIM does not write back to the directory.

Audit events are `scim.user.created`, `scim.user.patched` and `scim.user.deprovisioned`. The detail is the user id.

## Verification

```sh
cargo build --locked --bins --target-dir target
.venv/bin/python scripts/runtime_regression.py --scim
```

The suite uses a disposable database and the synthetic address `ada@example.test`. It checks the schema documents, a duplicate userName, an email that must not attach to the existing user, a filter that contains a quote and `OR` and returns no rows, another tenant, a disable that removes the session row, a tombstone that frees the userName, and a bulk request that stops after `failOnErrors`.

## Limits

There is no Groups resource, no more than one email, and no password set or change. Custom profile attributes (`user_metadata`, `app_metadata`) are not mapped to SCIM: incoming attributes or extension schemas targeting them are refused, and tombstone deprovisioning clears them to empty objects. SCIM cannot mark an address verified. Bulk work is not a single transaction. The credential is the operator bearer, not a per-realm SCIM client. This is not an RFC 7643/7644 certification or a Keycloak parity claim.
