# COMPAT-01

Keycloak **26.4.2** is a written behavior reference. It is not a Rust dependency and the suites do not start it.

- Git tag `26.4.2` resolves to `60dc235ca35db219c25f4ae601d5b91a9a7d31ee`.
- The image digest recorded on 2026-11-02 is `sha256:3617b09bb4b7510a8d8d9b9fc5707399e2d70688dbcc2f8fb013a144829be1b9`. That digest identifies the written pin. `scripts/fed_oidc_regression.py` and `scripts/saml_regression.py` start `target/debug/reference_idp` instead.
- `scripts/check_keycloak_matrix.py` fails if either script names `quay.io/keycloak` or a Keycloak container.

`evidence/COMPAT-01/matrix.json` lists all 53 features from `Profile.java` at that tag, plus the always-on product areas. Each row is `interoperated`, `local`, or `absent`, and each row states the difference. The SAML login, SAML logout, SAML key rollover, OIDC broker, and first-broker-login rows are `local`: the Rust reference IdP supplies the upstream behavior those suites check.

This inventory is not a Keycloak replacement, an admin-API clone, or a protocol certification.
