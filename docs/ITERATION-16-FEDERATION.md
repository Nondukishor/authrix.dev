# Iteration 16 — Inbound OIDC Identity Brokering

## Implemented (source code only)
- Realm-scoped external OIDC login initiation and callback.
- HTTPS OIDC discovery, per-login CSRF `state`, nonce and PKCE S256.
- Authenticated code exchange using confidential-client HTTP Basic credentials.
- ID token verification with upstream JWKS RSA RS256 key, issuer/audience/expiry and nonce validation.
- PostgreSQL single-use pending login state and external subject-to-user links.
- Administrator-controlled linking: **never auto-link an account by email**.
- Browser session creation and return to local OAuth request after linked login.
- Enable/disable external provider API.

## Setup
Create an OIDC provider via `POST /v1/identity-providers` with `realm_id`, `alias`, `protocol: oidc`, `display_name`, `configuration: {"issuer":"https://idp.example/realms/demo","client_id":"identity-broker"}`. It starts disabled. Configure `FEDERATION_OIDC_SECRET_<ALIAS>` in the server environment (uppercase alias, hyphens replaced with underscores). Register `https://<BROWSER_ORIGIN>/realms/<REALM_UUID>/broker/<ALIAS>/endpoint` with the upstream OIDC provider. Use `PATCH /v1/realms/<REALM_UUID>/identity-providers/<ALIAS>` with `{ "enabled": true }`. Provision explicit links through `POST /v1/identity-links` with `realm_id`, `alias`, `tenant_id`, `user_id`, `issuer`, and `external_sub`. All admin calls require the bootstrap admin bearer token. Start federation using `GET /realms/<REALM_UUID>/broker/<ALIAS>/login?return_to=<urlencoded-local-OAuth-request>`.

## Limitations and security blockers
- No SAML IdP/SP runtime, LDAP/AD synchronization, Kerberos, SCIM, or social-provider presets. Configuration records alone are not federation.
- No browser selection UI, first-login registration, administrative link approval UI, link removal, IdP initiated login or single logout.
- No key caching, upstream signing-key rotation error recovery, JWT `azp` multi-audience handling, `at_hash` verification, client-auth alternatives, or comprehensive OIDC conformance.
- Upstream metadata fetching currently risks SSRF via configured issuer and endpoints (including DNS rebinding and internal IP resolution); do not enable untrusted issuer configuration until outbound network egress restrictions, DNS/IP filtering, endpoint host policy, and redirect defenses are added.
- Cross-provider alias environmental secret collisions need handling. Keep provider aliases unique at the deployment level or use a secret manager keyed by provider UUID.
- OIDC federated assurance claims are only a locally defined baseline; upstream MFA strength is not inferred.
- No Rust build or runtime tests were executed. This code must be reviewed and validated before production.
