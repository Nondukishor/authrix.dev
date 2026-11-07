# Iteration 19 — SAML signing and IdP certificate rollover

Source-only change, **not compiled, tested, certified, or production-ready**.

## Added

- Signed HTTP-Redirect AuthnRequests (`SAMLRequest`, `RelayState`, `SigAlg`, `Signature`) with RSA-SHA256 using the operator-provisioned private key and OpenSSL.
- SP metadata advertises `AuthnRequestsSigned=true` and publishes the configured signing certificate.
- The ACS accepts verification against a bounded set of preconfigured IdP certificates for trust rollover (maximum four), without trusting unverified message KeyInfo.
- Missing SP signing credentials fail closed; unsigned authentication requests are not emitted.

## Configuration

- `SAML_SP_SIGNING_KEY_PEM=/run/secrets/sp-signing.key`
- `SAML_SP_SIGNING_CERT_PEM=/etc/identity/certs/sp-signing.pem`
- `SAML_IDP_CERTS_CORPORATE_SAML=/etc/identity/idp-old.pem,/etc/identity/idp-new.pem`
- Existing singular `SAML_IDP_CERT_CORPORATE_SAML` continues to work.

RSA key and X.509 certificate provisioning is an operator responsibility. The key must not be committed to source control. OpenSSL and xmlsec1 must be installed at runtime.

## Not finished

- Encrypted SAML assertion handling and its signed-node integrity validation.
- SAML Single Logout requests/responses and session indexing across IdP/SP.
- SP signing key rollover and metadata publication of multiple SP keys.
- IdP metadata fetch/verification, strict XML schema checks, all binding/profile variants and IdP-initiated SSO.
- Standards compliance / interoperability tests and compiler checks.

These features must not be labeled fully Keycloak-compatible. The ACS still requires external security review of the exact xmlsec signed-node binding to parsed identity before production.
