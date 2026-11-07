# OIDC verification — 2026-10-27

Implemented and locally verified: authorization-code S256 for public/confidential clients, consent with origin/session-bound single-use CSRF, exact redirects, state preservation, refresh rotation and replay revocation, persistent RS256 ID-token signing, discovery/JWKS, UserInfo and session revocation.

Evidence is under `evidence/BASE-01/` through `evidence/BASE-04/`, `evidence/OAUTH-01/` and `evidence/OIDC-01/`. See each `results.json`, `regressions.json` or `runtime-results.json` for commands and exit codes. Rust is pinned to 1.99.1 and Cargo.lock records dependency resolution. CI is pinned to the same compiler.

Reproduce on disposable local services:

```sh
docker compose up -d --wait
cargo build --workspace --locked
python3 scripts/database_regression.py
python3 scripts/runtime_regression.py --smoke
python3 scripts/runtime_regression.py --oauth
python3 -m venv /tmp/identity-protocol-venv
/tmp/identity-protocol-venv/bin/python -m pip install -r scripts/requirements-protocol-tests.txt
/tmp/identity-protocol-venv/bin/python scripts/runtime_regression.py --oidc
```

The scripts privately load development `.env`, create unique databases, terminate their API process and remove those databases on exit. Port 8080 must be free. They never log tokens/passwords. The OIDC test uses PyJWT and cryptography independently from Rust signing to verify signature, issuer, audience, nonce, time claims, AMR/ACR and rejection cases. The API runs on loopback HTTP during tests with insecure cookies explicitly enabled only in the disposable process; production TLS has not been exercised.

Migration 0018 adds RSA key encoding while retaining legacy Ed25519 rows. On startup an active Ed25519 key becomes retiring for 20 minutes and a new RSA key is generated. The independent runtime regression verifies overlapping EdDSA/RS256 JWKS after restart. Newly issued tokens use RS256. The previous 15-minute token lifetime fits inside the overlap window.

The official OIDF discovery condition `OIDCCCheckDiscEndpointIdTokenSigningAlgValuesSupported` requires RS256; this motivated implementing actual RSA signing rather than merely advertising it. Suite source revision is recorded in `evidence/OIDC-01/conformance-revision.txt`.

Official resources: [provider testing](https://openid.net/certification/connect_op_testing/), [suite and local Docker installation](https://openid.net/certification/about-conformance-suite/), [suite source](https://gitlab.com/openid/conformance-suite/).

Not yet established: an executed official OIDF provider profile, certification, full browser/MFA interoperability, Keycloak parity, delegated administrator isolation, independent security review or production readiness. `state` and S256 are mandatory project policies. Only `openid` scope and authorization-code response type are supported. Optional OIDC features must not be inferred from these tests.
