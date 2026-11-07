# Iteration 17: Inbound SAML 2.0 SP skeleton (fail-closed)

Implemented: per-realm IdP configuration validation, SP metadata endpoint, SP-initiated AuthnRequest over HTTP-Redirect DEFLATE encoding, secure random relay-state transaction storage in PostgreSQL, expiration, bounded ACS input.

**Not implemented: cryptographic XML signature verification, SAML assertion consumption, account linking, issuance of local sessions, signed AuthnRequests, IdP metadata trust/certificate pinning, single logout, replay prevention for assertion IDs.** The ACS deliberately returns HTTP 501 without authenticating anyone. This means this iteration is NOT functioning SAML SSO and must not be enabled publicly.

Provider admin config sample:
```json
{"realm_id":"<uuid>","alias":"corporate-saml","protocol":"saml","display_name":"Corporate SAML","configuration":{"idp_entity_id":"https://idp.example.com/metadata","sso_redirect_url":"https://idp.example.com/sso/redirect"}}
```

Routes:
- `GET /realms/{realm_id}/broker/{alias}/saml/metadata`
- `GET /realms/{realm_id}/broker/{alias}/saml/login?return_to=<encoded-local-oauth-url>`
- `POST /realms/{realm_id}/broker/{alias}/saml/acs` (deliberate 501)

For complete SAML support, integrate and review a Rust SAML library providing validated signed-element extraction and XML signature wrapping resistance. Validate issuer, Audience, Recipient, Destination, `InResponseTo`, assertion replay, signature key pinned to trusted IdP metadata and time conditions. Only then explicitly link `NameID` with a pre-approved local user and create an authenticated session. See OWASP SAML Security Cheat Sheet.

Source is not compiled or integration tested by request.
