# Iteration 15: Keycloak-style administrative extensions

Implemented: external identity-provider configuration registry for OIDC/SAML/LDAP, with per-realm uniqueness, public metadata validation, explicit disabled-by-default state, admin-only create/list/delete, and SQL persistence. User required-action registry supporting VERIFY_EMAIL, UPDATE_PASSWORD, CONFIGURE_TOTP, UPDATE_PROFILE and TERMS_AND_CONDITIONS, with administrator assignment and read endpoints. No arbitrary completion endpoint; trusted flow-specific verification must be added before marking actions complete.

## Not implemented
_Historical. Required-action enforcement, completion handlers and first-broker-login landed in FLOWS-01; see `AUTHENTICATION-FLOWS.md`._

These provider rows are **not working federation connectors**. Login via external OIDC/SAML, LDAP bind/search/sync, account linking, group mapping, identity broker callbacks, metadata fetching, SAML signature verification, runtime secret management, and required-action enforcement remain missing. The new provider records remain disabled and there is no endpoint to enable them. Preventing credential material in configuration is defense in depth, not a substitute for real secret management. This is deliberately not presented as Keycloak parity.

## Routes (admin token required)
- POST /v1/identity-providers
- GET /v1/realms/{realm_id}/identity-providers
- DELETE /v1/realms/{realm_id}/identity-providers/{alias}
- POST /v1/required-actions
- GET /v1/tenants/{tenant_id}/users/{user_id}/required-actions

## Verification
Source authored only. Rust toolchain and PostgreSQL not present in this environment; no compilation or database tests executed, per user preference to defer testing. The next tranche should implement external OIDC broker discovery + authorization-code redirect/callback handling with PKCE, state/nonce binding, strict external token validation and explicit account-linking controls.
