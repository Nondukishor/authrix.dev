# OpenID for Verifiable Credential Issuance (`KC-OID4VC-VCI`)

This server implements an OpenID4VCI issuer profile for IETF Selective Disclosure JWT Verifiable Credentials (`format = "vc+sd-jwt"`, `draft-ietf-oauth-sd-jwt-vc` / RFC 9901).

It is not an OpenID Foundation OID4VCI certification or a full Keycloak OID4VC wallet ecosystem replacement.

## Supported Endpoints

### Public Protocol Endpoints

- `GET /realms/{realm_id}/.well-known/openid-credential-issuer`
- `GET /.well-known/openid-credential-issuer/realms/{realm_id}`
  - Publishes `credential_issuer`, `authorization_servers`, `credential_endpoint`, `nonce_endpoint`, and enabled `credential_configurations_supported` entries (`format: "vc+sd-jwt"`, `cryptographic_binding_methods_supported: ["jwk"]`, `credential_signing_alg_values_supported: ["RS256"]`, `proof_types_supported.jwt.proof_signing_alg_values_supported: ["ES256", "RS256"]`).
- `POST /realms/{realm_id}/protocol/openid-connect/token`
  - Accepts `grant_type=urn:ietf:params:oauth:grant-type:pre-authorized_code` with `pre-authorized_code` and optional `tx_code`.
  - Atomically consumes the single-use credential offer, enforces optional constant-time `tx_code` verification with a 5-attempt lockout, checks user/realm eligibility and required-action gates, and issues a short-lived `Bearer` credential access token plus a single-use `c_nonce` (`c_nonce_expires_in: 300`) and `authorization_details`.
- `POST /realms/{realm_id}/protocol/oid4vc/nonce`
  - Rotates and returns a fresh single-use `c_nonce` for an active `Bearer` credential grant.
- `POST /realms/{realm_id}/protocol/oid4vc/credential`
  - Requires `Authorization: Bearer <oid4vci_access_token>`.
  - Accepts `credential_configuration_id` or `format` + `vct` matching the authorized offer, plus a holder key-binding proof (`proof: {"proof_type": "jwt", "jwt": "..."}` or `proofs: {"jwt": ["..."]}`).
  - Verifies the `openid4vci-proof+jwt` signature (`ES256` P-256 or `RS256` >= 2048-bit RSA), inline public `jwk` (rejecting private/symmetric fields and external `jku`/`x5u`/`x5c`/`kid` references), `aud` matching the realm credential issuer, `iat`/`exp`/`nbf` freshness, and single-use `c_nonce`.
  - Signs an RS256 `vc+sd-jwt` using the realm's active signing key (`kid` published at `/protocol/openid-connect/certs`), embedding `cnf.jwk`, `_sd_alg: "sha-256"`, sorted `_sd` SHA-256 digests, and trailing `~<disclosure>~` segments.

### Operator Configuration & Offer APIs

All operator routes require `Authorization: Bearer <ADMIN_API_TOKEN>`:

- `GET /v1/realms/{realm_id}/oid4vci/credential-configurations`
- `POST /v1/realms/{realm_id}/oid4vci/credential-configurations`
- `PUT /v1/realms/{realm_id}/oid4vci/credential-configurations/{config_id}`
- `DELETE /v1/realms/{realm_id}/oid4vci/credential-configurations/{config_id}`
- `POST /v1/realms/{realm_id}/oid4vci/credential-offers`

## Security Boundaries & Known Limits

- Plaintext `pre-authorized_code`, `tx_code`, `access_token`, and `c_nonce` values are never stored in PostgreSQL or audit logs; only SHA-256 digests (domain-separated for `tx_code`) are persisted.
- When `tx_code_required` is true, `credential_offer` carries only `tx_code` metadata (`input_mode`, `length`, `description`); the one-time `tx_code` value is returned separately to the operator for out-of-band delivery.
- Reserved VC and JWT claims (`iss`, `sub`, `aud`, `exp`, `nbf`, `iat`, `jti`, `vct`, `cnf`, `_sd`, `_sd_alg`, `status`) cannot be overridden by credential claim descriptors.
- Transient brokered sessions have no persistent `users` record and cannot receive credential offers.
- Supported format is `vc+sd-jwt` signed with `RS256`; ISO mdoc (`mso_mdoc`), W3C JSON-LD/JWT-VC (`jwt_vc_json`), batch credential endpoint, deferred credential endpoint, credential status lists, and authorization-code `issuer_state` wallet flows are not implemented.
