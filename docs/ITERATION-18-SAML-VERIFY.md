# Iteration 18: cryptographic SAML assertion validation (source only)

The ACS no longer accepts unsigned assertions. It restricts input to exactly one direct Assertion with exactly one enveloped XML signature referencing its own unique ID. It enforces response and assertion issuer, audience, request correlation, destination, bearer recipient, confirmation expiry, conditions, one AuthnStatement, strong RSA-SHA2 signature/digest methods, a pinned IdP certificate, and a DB replay ledger. It creates a local session **only** for an existing explicitly linked local identity.

## Setup
Install `xmlsec1` in the deployment image and configure `SAML_IDP_CERT_<ALIAS>` to an operator-provisioned PEM X.509 certificate (alias uppercased, hyphens replaced with underscores). Do not trust embedded KeyInfo or auto-link users by email.

## Not yet verified / further hardening
This source has NOT been compiled or integration-tested. Review xmlsec1 CLI's ID registration arguments and signed-node selection for your packaged xmlsec1 build before enabling; validate XML against trusted offline SAML schemas and test XML signature wrapping, duplicate namespaces/IDs, XML canonicalization and replay cases. Add strict proof that the selected signed node matches the parsed assertion under the supported XMLsec version. Implement IdP metadata signing-key rollover, certificate lifecycle policy, signed AuthnRequests when required, response-signature-only profile, encrypted assertions, Single Logout, and IdP-initiated login if desired. Use a non-root container and restricted filesystem to execute xmlsec1; limit XML processing CPU/time/memory and clean stale replay rows according to policy.

Do NOT expose in production until external security review and protocol tests pass.
