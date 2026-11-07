# SAML SP key lifecycle and metadata rollover (SAML-03)

Iteration 20 added signing-certificate publication in source only. SAML-03 rebuilt it in `saml_keys.rs` and verified it against the Rust reference IdP, which keeps the last signing certificate the way Keycloak 26.4.2's importer did.

## Configuration
| Variable | Role |
|---|---|
| `SAML_SP_SIGNING_KEY_PEM`, `SAML_SP_SIGNING_CERT_PEM` | Active signing key and certificate. The only key that signs. |
| `SAML_SP_NEXT_SIGNING_CERT_PEM` | Optional certificate published before promotion. Its private key is not loaded. |
| `SAML_SP_RETIRING_CERTS_PEM` | Comma-separated certificates still published after promotion. Expired ones are dropped automatically. |
| `SAML_SP_DECRYPTION_KEY_PEM`, `SAML_SP_DECRYPTION_CERT_PEM` | Active decryption key and the encryption certificate published in metadata. |
| `SAML_SP_RETIRING_DECRYPTION_KEYS_PEM` | Up to three comma-separated old decryption keys, tried after the active key. Never published. |

The configuration is checked on every use:
- each key must match its certificate;
- active certificates must be currently valid, and the next certificate must not be expired;
- keys must be RSA with at least 2048 bits;
- decryption keys must be distinct;
- at most 5 signing certificates are published.

Any violation returns 503 for metadata, login and decryption. Startup logs a summary or a warning, and never logs key material.

## Metadata
- Signing `KeyDescriptor`s list the next and retiring certificates first and the **active certificate last**. Keycloak's metadata importer keeps only the last signing certificate. With active-first ordering, pre-publishing the next certificate made Keycloak trust only the next one, before it was in use.
- One encryption `KeyDescriptor` holds the active encryption certificate, with `EncryptionMethod` AES-256-GCM, AES-128-GCM and RSA-OAEP, which are the only algorithms the ACS accepts.
- `validUntil` is one week ahead, or earlier if an active certificate expires first. The response is sent with `Cache-Control: no-store`.

## Rollover runbook
Encryption key (no IdP outage):
1. Set the new key and certificate as active, and move the old key to `SAML_SP_RETIRING_DECRYPTION_KEYS_PEM`. Restart. Metadata now offers only the new certificate, and assertions encrypted to the old one still decrypt.
2. Have every IdP refresh metadata.
3. Remove the retiring key and restart. Assertions encrypted to it are then rejected.

Signing key:
1. Publish the new certificate as `SAML_SP_NEXT_SIGNING_CERT_PEM` and restart. IdPs that trust every published certificate can refresh now; Keycloak keeps trusting the active certificate.
2. Promote: the new key and certificate become active, the old certificate moves to `SAML_SP_RETIRING_CERTS_PEM`, then restart. **Single-certificate IdPs such as Keycloak reject requests until they re-import metadata, so schedule that refresh together with the promotion.**
3. Remove the retiring certificate once no IdP needs it.

## Verified
`python3 scripts/runtime_regression.py --saml` runs four phases. Extra API processes (`LISTEN_ADDR=127.0.0.1:8081`, loopback only) share the database and origin. Each phase's metadata goes through Keycloak's own importer, and the test checks which certificates Keycloak chose. Evidence: `evidence/SAML-03/`.

## Not implemented
KMS or HSM keys, automatic generation or scheduled promotion, per-realm SP keys, and signed metadata.
