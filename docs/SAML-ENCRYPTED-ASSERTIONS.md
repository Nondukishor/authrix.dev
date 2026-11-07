# Iteration 21: inbound encrypted assertions (source implementation)

The ACS accepts exactly one direct `saml:EncryptedAssertion` containing one XML Encryption `EncryptedData` and one `EncryptedKey`. Mixed plaintext/encrypted assertions and nested encrypted assertions are rejected. Accepted algorithms are AES-128-GCM/AES-256-GCM and XML Encryption 1.1 RSA-OAEP key transport. CipherReference is prohibited.

Configure `SAML_SP_DECRYPTION_KEY_PEM=/run/secrets/saml-sp-decryption.key` and `SAML_SP_DECRYPTION_CERT_PEM`, and install `xmlsec1`. SP metadata then publishes the encryption certificate for IdPs to import. For key rollover with `SAML_SP_RETIRING_DECRYPTION_KEYS_PEM`, see `SAML-ITERATION20.md`. A dedicated decryption key is preferable to reusing the AuthnRequest signing key. The private key must be securely provisioned and accessible only to the identity service.

After decrypting the payload, the code re-runs the existing strict assertion structural, signature, issuer, audience, response correlation, expiry and replay checks before creating a session. Plaintext from decryption is NEVER treated as proof of authentication.

xmlsec1 replaces only `EncryptedData`, so its output still wraps the plaintext assertion in `EncryptedAssertion`. The ACS lifts the assertion out of the wrapper only when the wrapper holds exactly one `saml:Assertion`, optionally with `EncryptedKey` siblings, and no other text, comments or elements, with no `EncryptedData` left anywhere. Any other shape is rejected. The lifted document then goes through the same single-assertion and signature checks as a plaintext response.

Each decryption attempt loads exactly one SP key: the active key first, then each retiring key. Decryption runs with `--lax-key-search`. Some IdPs send `EncryptedKey` without a `KeyInfo` naming the recipient key, and xmlsec1 1.3's strict search then refuses to use the only key it was given. The only key loaded for decryption is the SP private key, so lax search cannot pick an attacker-supplied key (a wrong key fails to decrypt). Signature verification still uses strict key search with pinned IdP certificates.

Verified (SAML-01, `scripts/saml_regression.py`): the Rust reference IdP encrypting with AES-256-GCM and RSA-OAEP (SHA-256) produces a session for a linked user. CBC, mixed, keyless and wrapper-injection variants are rejected.

## Caveats before enabling
- Rollover is operator-driven through files and restarts (SAML-03); there is no KMS or key-store abstraction.
- Limit filesystem/process access and block XML resolver network access in a sandbox. Confirm xmlsec algorithm restrictions also hold at runtime.
- Existing XML-signature node-selection and schema validation limitations still apply. Perform signature wrapping and encrypted wrapping regression testing.
- Do not enable in production until compiler, integration and security testing have passed.
