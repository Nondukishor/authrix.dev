# SAML-01 evidence

Current runtime update: xmlsec1 1.3.13 is installed on the macOS API host. `xmlsec-installation-results.json` records passing build gates and all 36 Rust tests; `xmlsec-runtime.json` and `xmlsec-rust-tests.log` record real valid/tampered/wrong-key signature tests. The earlier missing-runtime evidence below is historical. Full ACS/encrypted IdP interoperability remains unverified.

Local structural hardening is implemented. All commands in `results.json` exited 0, including fmt, compilation, Clippy with warnings denied, five focused SAML tests and the full 30-test Rust regression suite.

The tests exercise the real pre-signature assertion validator with synthetic XML. A supported whole-assertion transform profile passes; XPath/XSLT/Filter2, missing/reordered transforms, wrong signed reference, duplicate IDs and wrong audience reject. They deliberately do not contain valid signatures and provide no evidence of cryptographic interoperability.

`blockers.json` records the historical missing executable and approval failure; installation has now resolved the runtime blocker. Signed assertions, malicious signed wrapping fixtures, encrypted assertions, schema validation and real IdP interoperability remain required. Task is implemented_unverified, not done.

The accepted signature profile is intentionally narrow: enveloped-signature then exclusive canonicalization, exclusive SignedInfo canonicalization, no parameter elements. Real IdP fixtures must establish any additional safe canonicalization profile before expansion.
