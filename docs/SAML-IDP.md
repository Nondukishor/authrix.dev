# SAML identity provider

This server can act as a SAML 2.0 identity provider for service providers that a realm
administrator registers. Evidence: `evidence/KC-GAPS/checks.json` from
`scripts/runtime_regression.py --keycloak-gaps`.

## Endpoints

- Metadata: `GET /realms/{realm}/protocol/saml/metadata`. It publishes one signing
  certificate and the HTTP-Redirect SingleSignOnService.
- Single sign-on: `GET /realms/{realm}/protocol/saml/sso?SAMLRequest=...&RelayState=...`
  (HTTP-Redirect binding, deflated AuthnRequest).
- Registration: `POST /realms/{realm}/buyer-api/saml-idp/clients` with `entity_id`,
  an HTTPS `acs_url` and an optional `name_id_format`. It needs
  `admin:applications:manage`.

## Behavior

- The AuthnRequest `Issuer` must be a registered, enabled SP. A supplied
  `AssertionConsumerServiceURL` must equal the registered ACS exactly.
- Without a browser session the request is sent to sign-in and resumes afterwards.
  The user must be active in the realm.
- The response posts to the registered ACS. The assertion carries `InResponseTo`,
  `Recipient`, `Destination`, `Audience` (the SP entity ID), a five-minute validity and
  the NameID (email, or username without an email).
- The assertion is signed with the realm's active RS256 key (RSA-SHA256, exclusive
  canonicalization). The XML is emitted in canonical form, and `xmlsec1` verifies it
  against the metadata certificate. The certificate is self-signed, derived from the
  key's creation time, and stays the same until the realm key rotates.
- RelayState is limited to 1024 bytes.

## Not implemented

AuthnRequest signature validation, HTTP-POST request binding, encrypted assertions,
attribute statements, IdP-initiated SSO, SAML single logout as an IdP, consent, and
per-SP signing keys. This is not a SAML conformance claim.
