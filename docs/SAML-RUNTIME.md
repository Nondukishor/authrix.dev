# XML signature runtime

The current `docker-compose.yml` runs PostgreSQL only. The Rust API is launched on the host by Cargo or the regression harness, so `xmlsec1` must be installed on the API host; installing Docker or starting PostgreSQL does not provide it.

The API locates the executable once, in this order:

1. `XMLSEC1_PATH`, if set. It must be an absolute path to an existing file. A wrong value fails closed (SAML is rejected); there is no fallback to another binary.
2. The API process's `PATH`.
3. `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin`. Service managers (launchd, systemd, IDE launchers) often start processes with `PATH=/usr/bin:/bin:/usr/sbin:/sbin`, which omits Homebrew; previously that made every SAML login fail with "XML signature verifier unavailable" even though xmlsec1 was installed.

At startup the API logs `SAML XML security runtime: <path>`, or a warning if no verifier was found.

For the current macOS API runtime:

```sh
brew install libxmlsec1
xmlsec1 --version
python3 scripts/check_xmlsec_runtime.py
```

Linux API runtimes need their own installation, for example `apt-get install xmlsec1 openssl`. CI now installs those packages before testing. When the API is moved into a Docker container, include them in the **API image** and run the same runtime check inside that image. The database container's packages are independent.

Verified on this host: `/opt/homebrew/bin/xmlsec1`, version 1.3.13 with OpenSSL. The runtime check creates throwaway RSA keys, verifies a signed synthetic assertion and rejects a changed identity. The Rust SAML test also invokes the real verifier and rejects a wrong trusted certificate. No keys or assertion contents are logged or retained in evidence.

The verifier uses strict key selection: it replaces only unsigned `KeyInfo` hints with a fixed operator-controlled key name, loads the configured certificate under that name, and enables only key-name hint processing. SignedInfo and assertion bytes remain intact. The required enveloped-signature transform excludes KeyInfo from the digest. Embedded certificates, retrieval URLs and arbitrary key hints do not select trust anchors. Signature verification has no lax-key-search fallback. See the [xmlsec maintainer's strict-key-search guidance](https://github.com/lsh123/xmlsec/discussions/779). Only assertion decryption uses lax key search, because the SP decryption key is the only key it loads (see `SAML-ENCRYPTED-ASSERTIONS.md`).

Evidence: `evidence/SAML-01/xmlsec-runtime.json`, `xmlsec-rust-tests.log` and `xmlsec-installation-results.json`.

## ACS and IdP interoperability (SAML-01)

`python3 scripts/runtime_regression.py --saml` runs `scripts/saml_regression.py` against a disposable database. It generates throwaway SP and IdP keys under `target/saml-test`, then runs two groups of checks.

- **Malicious fixtures**, signed with real xmlsec1: replays (same response, across transactions, same assertion ID); RelayState used from another browser; tampering; untrusted and embedded keys; NameID comment truncation; signature-wrapping variants; wrong audience, destination, recipient, InResponseTo, issuer, time window or status; unsolicited responses; unlinked subjects; DTD/XXE; bad encoding; oversized input; CBC, mixed and keyless encrypted assertions.
- **Rust reference IdP** (`target/debug/reference_idp`, loopback TLS on 127.0.0.1:8443 with a per-run test CA). It accepts our signed Redirect AuthnRequest, the user signs in through its login form, and the HTTP-POST response is consumed by the ACS. Signed and AES-256-GCM/RSA-OAEP encrypted assertions both produce a session for a linked user; an unlinked user is refused. Keycloak 26.4.2 is the written behavior reference and is not started.

If the IdP also signs the whole Response, that signature must be a direct child of the Response, come before the assertion, follow the same transform profile and verify against the pinned certificates. It is checked on the bytes as received, before decryption. The assertion signature is always required. Single Logout is described in `SAML-SLO-ITERATION22.md`.

Every SAML login is bound to the browser that started it: `start` sets an HttpOnly, path-scoped `identity_saml_binding` cookie, and the ACS requires its hash to match the transaction (migration 0022). Issuer, Audience and NameID must be plain text with no comments or child elements, so a comment cannot truncate an identity.

Compatibility limit: the transform profile still rejects `InclusiveNamespaces` and other parameterized canonicalization. The reference IdP uses exclusive canonicalization and does not emit them. Other IdPs are untested. This is local evidence only, not SAML conformance certification.
