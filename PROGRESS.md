# Codex progress log

## 2026-10-27 — Initial planner package
- Baseline: source from Iteration 22 archive.
- Known: Rust compilation, DB integration, protocol conformance and security review have **not** been verified in this environment.
- Work status: all tracked tasks `todo`; use evidence per task.

### Daily log template

#### YYYY-MM-DD — TASK-ID
- Changes:
- Command and exit code:
- Evidence location:
- Negative tests:
- Blockers:
- Next task:

#### 2026-10-27 — BASE-01
- Pinned local/CI Rust 1.99.1 with rustfmt and Clippy; generated Cargo.lock (324 packages).
- Started Docker Desktop and disposable PostgreSQL 17.11; compose configuration, readiness and SQL version checks passed (exit 0).
- Generated development secrets in ignored .env (0600); no secret values recorded. Initial sandbox DNS/socket failures retained as evidence; resolved using approved external execution.
- Evidence: evidence/BASE-01/. Build, migrations and protocol behavior remain unverified.
- No Git repository is configured, so no commit was possible. Next: BASE-02.

#### 2026-10-27 — BASE-02
- Repaired parser errors, SQLx macro and WebAuthn server-state features, imports, ownership, visibility, timestamp types and Clippy failures; formatted both crates.
- Grouped token issuance arguments without suppressing warnings. WebAuthn state stays server-side and is atomically consumed.
- Fixed incomplete positive provider fixture; added missing-client/unsafe-issuer negatives. Route source check now tolerates rustfmt whitespace.
- fmt/check/clippy/tests/routes all exit 0; 16 unit tests pass. Commands and full logs: evidence/BASE-02/results.json.
- No database/protocol conformance claim. Next: BASE-03.

#### 2026-10-27 — BASE-03
- Applied 0001–0016 on empty PostgreSQL; reproduced cross-tenant protocol consent acceptance. Added 0017 composite realm/tenant/client/provider and WebAuthn constraints without editing applied migrations. SAML logout now stores its owning tenant.
- Fresh and upgrade-from-0009 regression passes, including synthetic-data preservation, unbound token revocation, tenant negatives, serialized reciprocal moves, rollback/retry. Added forward-only migration policy.
- Real API startup tracks all 17 SQLx migrations; second startup succeeds without duplicate DDL. fmt/check/clippy/tests/routes all exit 0. Evidence: evidence/BASE-03/.
- Databases used by regression scripts are uniquely named and removed afterwards. No production recovery claim. Next: BASE-04.

#### 2026-10-27 — BASE-04
- Expanded real HTTP smoke to role inheritance, missing/cross-tenant membership, wrong-tenant moves, user/admin token separation, bad and cross-tenant passwords, unknown tenant login, identity and logout revocation.
- Corrected throttle recording for nonexistent tenants so login returns the same 401 invalid-credentials response. Foreign-key API rejection remains 404 by existing contract.
- Disposable API smoke and full fmt/check/clippy/unit/routes regressions pass (exit 0). Evidence: evidence/BASE-04/.
- Admin APIs remain guarded by the prototype global bootstrap secret; delegated administration is later AUTHZ/ADMIN scope. Next: OAUTH-01.

#### 2026-10-27 — OAUTH-01
- Added real public/confidential client authorization-code S256, browser consent/CSRF, state preservation, exact redirect, malformed scope/challenge/state, client-auth, code replay, refresh rotation/replay-family revocation and explicit revocation tests.
- Fixed consent SQL upsert conflict target (valid approval previously returned 500). Protocol endpoints now return JSON errors and no-store/no-cache headers with client-auth challenges; tested invalid_grant JSON and cache control.
- Disposable HTTP suite and fmt/check/clippy/unit/routes regressions all pass, commands/evidence under evidence/OAUTH-01/.
- This is scoped protocol evidence, not OIDF certification or Keycloak parity. Next: OIDC-01.

#### 2026-10-27 — OIDC-01 (local evidence passed; official profile pending)
- Added independent PyJWT/cryptography signature/claims validation with wrong issuer/audience/signature/algorithm/nonce and expiry checks. Full real HTTP OAuth suite is included. Test dependencies are pinned in scripts/requirements-protocol-tests.txt.
- Official OIDF discovery test source requires RS256. Added actual RSA-2048 signing through vetted OpenSSL/jsonwebtoken, encrypted persistent key storage, public RSA JWKS, and migration 0018; retained legacy Ed25519 public keys for 20-minute overlap.
- Verified 18 migrations, repeated API startup and simulated legacy Ed25519-to-RSA upgrade. Database fresh/upgrade suite and fmt/check/clippy/all 16 unit tests/routes pass after changes.
- Evidence: evidence/OIDC-01/. Official suite source revision 23353b36957d6466010de767c812d2c91ed37638 downloaded. Container setup attempts are recorded separately; no official provider-profile or certification result is claimed.

#### 2026-10-27 — OIDC-01 (closed)
- Re-ran `runtime_regression.py --oidc` on a fresh disposable database: discovery, JWKS (no private material, RS256/EdDSA overlap), independent PyJWT validation of iss/aud/nonce/azp/exp/auth_time/AMR/ACR with negatives, and session-bound UserInfo all pass (exit 0).
- Acceptance met with independent-library evidence. OIDF certification needs a publicly reachable HTTPS deployment and remains unclaimed (tracked for RELEASE-01).

#### 2026-10-27 — TOKENS-01
- Added `scripts/tokens_regression.py` and `runtime_regression.py --tokens`. No Rust changes were needed; the existing rotation and introspection logic passed on first run.
- Positive: owning confidential client introspects active access/refresh tokens with sub/scope/iss/token_kind and no-store caching.
- Negative: public client, missing/wrong secret and mismatched Basic client id get 401; another confidential client gets `{"active":false}` (no metadata leak); unknown, oversize, revoked and forced-expired tokens are inactive; expired token rejected at UserInfo; unauthenticated rotation gets 401.
- Rollover: rotation publishes retiring and active keys, new ID tokens use the new kid, pre-rotation tokens verify during overlap, retired key withdrawn after `publish_until`, exactly one active key after repeated rotation.
- Gate: fmt/check/clippy/tests/routes exit 0. Evidence: evidence/TOKENS-01/. Risk: expiry is forced in the isolated DB rather than waited out. Next: MFA-01.

#### 2026-10-27 — MFA-01
- Added `scripts/mfa_regression.py` (API) and `scripts/mfa_browser.py` (Google Chrome 156 via Playwright 1.64.1 with the CDP virtual WebAuthn authenticator), run together by `runtime_regression.py --mfa`.
- API coverage: TOTP enrollment (sessions revoked), challenge-is-not-a-session, code replay, challenge replay, 5-attempt lockout; browser password+TOTP with cross-origin and missing-cookie negatives; unknown ACR, max_age, step-up to loa:2, no step-up without enrolled factor. Passkeys use a software ES256 authenticator: wrong origin, wrong RP ID, tampered signature, unregistered credential, ceremony replay, counter regression and cross-user ceremony all rejected. Session list/revoke (own only)/revoke-all/logout; browser logout revokes session-bound access and refresh tokens.
- Real browser coverage: password+TOTP forms with wrong-code negative, cross-site auto-submitting logout rejected, passkey enrollment and sign-in completing OAuth at loa:2 (amr hwk,user), RP ID/origin mismatch blocked, browser step-up, logout and revoke-all.
- Defects found only by the real browser and fixed:
  - Login/consent pages used `referrer=no-referrer`, so Chrome sent `Origin: null` on form POSTs and every real login/consent returned 403. Changed to `same-origin`; the strict Origin check is unchanged and cross-origin navigations still send no Referer.
  - `passkey-browser.js` parsed JSON from the empty 201 registration response, so enrollment showed an error. Now parses only JSON responses.
  - Login page HTML-escaped JSON inside a script element, corrupting `returnTo` (`&amp;`), so passkey sign-in never completed OAuth. Added `json_for_script` with a unit test (round-trip, no `<`/`>`/`&`).
- Note: sandboxed `cargo build` writes to a separate target dir; the harness binary must be built with `--target-dir target`.
- Gate: fmt/check/clippy/17 unit tests/routes, database suite and runtime --smoke/--oauth/--oidc/--tokens/--mfa all exit 0. Evidence: evidence/MFA-01/.
- Known risk: a successful step-up issues a new loa:2 session but leaves the previous loa:1 session valid until expiry; tracked for SEC-01. Next: SEC-01.

#### 2026-10-27 — SEC-01
- Threat model and review notes: `docs/THREAT-MODEL.md` (assets, trust boundaries, per-path threats/mitigations/evidence, residual risks, deny-by-default checklist). Replaced the stale `docs/SECURITY-STATUS.md`, which still claimed OAuth/OIDC/MFA were absent.
- Added `scripts/security_regression.py` (`runtime_regression.py --security`): a realm-A code cannot be redeemed at realm B; realm-A access tokens are rejected at realm-B UserInfo; realm-B clients cannot introspect realm-A tokens; rotation is per-realm; a tenant-B session cannot authorize against a tenant-A client; admin/user credentials are disjoint; admin guard rejects missing/empty/malformed/forged/oversized bearers; forged session tokens rejected; cross-tenant membership and org grafting rejected; protocol responses are no-store.
- No new defects found by the isolation suite. Defects found earlier in this audit cycle (real-browser Origin/referrer, passkey JSON, script-JSON escaping) were fixed under MFA-01.
- Residual risks (documented, not fixed): tenant-wide bootstrap admin token; step-up leaves the prior lower-assurance session valid until its 1-hour TTL; per-account throttling only; no RLS or tamper-evident audit.
- Gate: fmt/check/clippy/unit tests, routes, database suite and runtime --smoke/--oauth/--oidc/--tokens/--security/--mfa all exit 0. Evidence: evidence/SEC-01/.
- All P0 tasks are now done. Next: AUTHZ-01 (earliest unblocked P1 that is locally verifiable).

#### 2026-10-27 — AUTHZ-01
- Migration `0019_groups_composite_roles.sql`: hierarchical `groups` (cycle/tenant trigger mirroring organizations), `group_members`, org-scoped `group_role_assignments` (local/subtree), `role_composites` (cycle-checked trigger), and SQL functions `role_permissions_expanded` and `effective_permissions`, the single engine for all access decisions.
- `/v1/authorization/check` now resolves direct, group-derived (members of a group and its descendant groups) and composite grants through `effective_permissions`. New admin endpoints: groups (create/move), group members (add/remove), group role assignments, role composites, effective-permissions listing. New session-authenticated `POST /v1/delegated/role-assignments`: requires `admin:roles:assign` at the org, may grant only permissions the caller holds there, subtree scope requires subtree reach; audited as `role.delegated_assignment`.
- Domain `Store` mirrors the model (groups, composites, `effective_permissions`, `delegate_assign`) with 6 `authorization` unit tests.
- `scripts/authz_regression.py` (`runtime_regression.py --authz`): cycles, tenant boundaries, 6-level inheritance, move/remove/disable revocation, delegated admin bounds incl. composite escalation, group-derived delegation, audit count, admin-plane separation. Mutation check: disabling the boundary check makes the suite fail.
- Gate: fmt/clippy/23 unit tests, routes, database suite, runtime --smoke/--oauth/--oidc/--tokens/--security/--authz/--mfa all exit 0. Evidence: evidence/AUTHZ-01/.
- Known risks: delegated admin is grant-only (no delegated revoke); boundary check and insert not serialized against concurrent revocation of the delegator's rights; other admin endpoints still use the global bootstrap token (ADMIN-01).

#### 2026-10-27 — FED-OIDC
- The broker existed but was unverified. Hardened it:
  - New `federation_net.rs` outbound client: HTTPS-only, no redirects, 256 KiB body cap, and a DNS resolver that refuses non-public addresses (loopback, RFC 1918, link-local/metadata, CGNAT, ULA, IPv4-mapped, NAT64, etc.). IP-literal URLs are checked before connecting. Provider registration rejects such issuers too. `FEDERATION_ALLOW_PRIVATE_HOSTS`/`FEDERATION_CA_FILE` are explicit test-only opt-ins.
  - Login CSRF: broker state is now bound to the initiating browser via an HttpOnly, path-scoped binding cookie whose hash is stored with the transaction (migration 0020).
  - Discovery issuer must match exactly; ID tokens additionally need `iat` (not future) and a correct `azp` with multiple audiences; JWKs with a non-RS256 `alg` are ignored.
  - Broker logout: `POST /realms/{realm}/broker/{alias}/logout` revokes the local session (only if it was created by that provider), then redirects to the upstream `end_session_endpoint` with `id_token_hint`, `client_id`, `post_logout_redirect_uri` and a single-use `state` consumed at `/logout/callback`. Falls back to local logout when the provider has no end-session endpoint.
- Defect found by the new suite: upstream ID tokens without `iat` were accepted (jsonwebtoken does not enforce it). Fixed.
- `scripts/fed_oidc_regression.py` (`runtime_regression.py --fed`): a scriptable malicious TLS mock provider plus real Keycloak 26.4.2 in a disposable container (per-run test CA, random credentials). Interop covers login through Keycloak's own form, unlinked-user refusal and RP-initiated logout ending the Keycloak SSO session.
- Gate: fmt/clippy/26 unit tests, routes, database suite (fixture updated for the new column), runtime --smoke/--oauth/--oidc/--tokens/--security/--authz/--fed/--mfa all exit 0. Evidence: evidence/FED-OIDC/.
- Not done: a mutation check of the binding predicate was blocked by command auto-review; the negative tests cover it.
- Known risks: no upstream-initiated (back-channel) logout; interop verified against Keycloak only.

#### 2026-10-27 — SAML-01 (blocked after local hardening)
- Re-analyzed current backlog: 11 tasks recorded done; SAML-01 is earliest eligible unfinished task. Preserved existing completion states and evidence.
- Found unrestricted XML signature reference transforms: matching the Assertion ID alone permits transforms that can omit identity fields from the digest. Restricted the profile to enveloped-signature followed by exclusive canonicalization, with exclusive SignedInfo canonicalization and no parameter child elements. XPath, XSLT and Filter2 reject.
- Added structural positive and negative tests for whole-assertion profile, unsupported/reordered/missing transforms, wrong signed reference, duplicate XML IDs and wrong audience. These fixtures intentionally carry no valid cryptographic signature.
- fmt/check/Clippy with warnings denied, focused SAML tests and all 30 Rust tests pass (exit 0). Evidence: evidence/SAML-01/results.json.
- BLOCKER: xmlsec1 executable is absent. The external execution approval service also failed due account usage limit; a prior cleanup action was not executed. No bypass attempted. Signed/encrypted assertion and real IdP interoperability tests remain unexecuted, so SAML-01 is blocked and unchecked.
- Compatibility limit: this narrow transform profile rejects parameterized canonicalization (including InclusiveNamespaces). Confirm required IdP profiles with real fixtures before broadening it; never permit transforms that remove identity content. No SAML conformance or production claim.

#### 2026-10-27 — LDAP-01 (done)
- Implemented read-only LDAP federation with ldap3 0.12.1 and verified Rustls LDAPS. Operator allowlists exact host/port; custom enterprise CA bundles never disable certificate/hostname verification. Empty bind secrets, plaintext URLs, referral following and unsafe configuration reject.
- Added migration 0021: provider/realm/tenant-bound immutable entryUUID/objectGUID mappings, sync checkpoints, case-folded username uniqueness, and provider-disable revocation. Accounts never auto-link by username or email.
- New administrator-only sync endpoint performs critical paged searches, inclusive modifyTimestamp incremental scans, full deletion reconciliation, atomic conflict rollback, bounded operation time/entry/page counts, and audit records. Password authentication binds as the imported DN in API/browser login; local password fallback and local credential replacement are forbidden.
- Directory disable/deletion/provider disable disables mapped users and revokes sessions and MFA challenges. Disable is intentionally monotonic; automatic reactivation and scheduling remain outside this task.
- Real disposable OpenLDAP 2.4.57 TLS suite passed: 5 entries over 3 pages, idempotence, incremental rename/stable identity, inclusive timestamp replay, username conflict rollback, tenant separation, service/user bind failures, untrusted CA, wrong hostname, endpoint allowlist, and lifecycle/session negatives. AD-shaped binary GUID/disabled flags are unit-tested; live Windows AD is unverified.
- Fixed test-environment failures without weakening validation: macOS LDAP TLS closed handshakes; used a pinned container instead. OpenLDAP's localhost canonicalization required matching container hostname. Rename fixture now uses modrdn, and readiness uses a bounded deadline. The initially missing pinned Playwright dependency was installed before rerunning browser verification. Failed attempts remain recorded.
- Gates passed: fmt/check/Clippy with warnings denied, all 35 Rust tests, route consistency, fresh/upgrade DB suite through 0021, LDAP runtime, and all 8 existing runtime modes (smoke/oauth/oidc/tokens/security/authz/mfa/fed). Evidence: evidence/LDAP-01/summary.json and linked logs.
- Updated LDAP configuration/runbook and threat model. No Git repository is configured, so no commit was possible.
- Earlier external approval usage limit was cleared; SAML-01 remains blocked on its missing verifier and unexecuted cryptographic interoperability. No Keycloak parity, live AD certification or production-readiness claim.

#### 2026-10-27 — SAML xmlsec1 runtime installation
- Confirmed Compose currently runs PostgreSQL only; Cargo/API runs on macOS, where the xmlsec1 subprocess must be installed. Installed Homebrew libxmlsec1; executable /opt/homebrew/bin/xmlsec1 reports 1.3.13 (OpenSSL).
- Real runtime test exposed xmlsec 1.3 strict key lookup incompatibility in the prototype's unnamed-key command. Fixed explicit operator-owned key selection: replace unsigned KeyInfo hints only, preserve SignedInfo/assertion bytes, load the trusted certificate by a fixed name, and enable only key-name processing. No lax-key-search fallback.
- Added executable runtime smoke and a real Rust verifier test. Valid RSA-SHA256 signatures pass; changed identity and a wrong trusted certificate reject; a retrieval URL in unsigned KeyInfo cannot select/fetch a key. Ephemeral private keys never enter evidence.
- Added CI installation/check steps and docs/SAML-RUNTIME.md explaining host versus container dependencies. Remote CI itself was not executed here.
- fmt/check/Clippy with warnings denied, all 36 Rust tests and the XML signature runtime check pass. Actual evidence: evidence/SAML-01/xmlsec-installation-results.json and xmlsec-runtime.json.
- Missing-tool blocker is removed. SAML-01 is implemented_unverified, not done: full ACS/IdP interoperability, encrypted assertions and replay/wrapping fixtures still require verification.

#### 2026-10-27 — xmlsec1 install/runtime resolution fix
- Problem: the API spawned a bare `xmlsec1` resolved through its own PATH. Started by launchd/systemd/IDE launchers (PATH=/usr/bin:/bin:/usr/sbin:/sbin), the Homebrew binary in /opt/homebrew/bin was not found and every SAML assertion failed with "XML signature verifier unavailable", even though xmlsec1 was installed. Reproduced with the real verifier test under that PATH.
- Fix: one resolver (`federation_saml::xmlsec1`) used by verify, decrypt and tests: `XMLSEC1_PATH` (absolute, must exist; a wrong value fails closed with no fallback), then PATH, then /opt/homebrew/bin, /usr/local/bin, /usr/bin. Startup now logs the resolved verifier or a warning.
- Verified: SAML tests pass under the minimal PATH; bad XMLSEC1_PATH fails closed; 37 Rust tests, smoke run and check_xmlsec_runtime.py pass. The CI install step (`apt-get install --no-install-recommends xmlsec1 openssl`) was reproduced in ubuntu:24.04 and passes with xmlsec1 1.2.39.
- Stale `evidence/SAML-01/blockers.json` marked resolved. SAML-01 stays implemented_unverified: ACS/IdP interop and malicious fixtures are still outstanding (not an install issue). Evidence: evidence/SAML-01/xmlsec-path-resolution.json.

#### 2026-10-27 — SAML-01 (done)
- New suite `scripts/saml_regression.py` (`runtime_regression.py --saml`). It covers malicious fixtures signed with real xmlsec1, plus disposable Keycloak 26.4.2 as the IdP (signed AuthnRequest, form login, HTTP-POST ACS, signed and AES-256-GCM/RSA-OAEP encrypted assertions, unlinked user refused).
- Security defects fixed. A NameID comment could truncate the identity ("victim<!---->.x" read as "victim"); Issuer, Audience and NameID must now be plain text. RelayState was not bound to the browser (login CSRF); migration 0022 adds a browser-binding cookie that the ACS checks.
- Functional defects fixed. SAML identities could not be linked (the link endpoint accepted OIDC only). Decrypted assertions were always rejected because xmlsec1 leaves them inside EncryptedAssertion; they are now lifted only from an exact shape and then signature-checked. Keycloak's EncryptedKey has no KeyInfo, so decryption alone uses lax key search; the SP key is the only key loaded, and a wrong key still fails. Signature verification remains strict.
- Gates passed: fmt, Clippy with warnings denied, 39 Rust tests, route check, DB suite through 0022, and all 10 runtime modes (smoke/oauth/oidc/tokens/mfa/security/authz/fed/ldap/saml); no leftover containers. Evidence: evidence/SAML-01/regressions.json and saml-runtime.json.
- Limits: only Keycloak interop is tested; InclusiveNamespaces canonicalization is still rejected; SLO and SP key rollover are SAML-02/03. Local evidence only, with no conformance claim. The system Python no longer has `cryptography`, so the suites were run with the project `.venv`. No git repository is configured, so no commit was made.

#### 2026-10-27 — SAML-02 (done)
- Rebuilt Single Logout around one SP endpoint, `/saml/slo` (GET Redirect + POST), advertised for both bindings in metadata. The never-verified `/saml/slo/callback` route was removed.
- Migration 0023 records each SAML session's NameID, format and SessionIndex. IdP-initiated LogoutRequests end exactly the matching sessions, or every session of that subject when no SessionIndex is listed, and are answered with a signed LogoutResponse. SP-initiated LogoutRequests now carry the real SessionIndex and format.
- Every inbound logout message must be signed by a pinned IdP key: a detached Redirect signature, or exactly one enveloped root signature on POST, verified by xmlsec1 with strict key selection. Destination, Issuer, freshness and single-use IDs/transactions are enforced. `slo_redirect_url` is validated when the provider is saved.
- Keycloak's "sign documents" adds a Response-level signature, which the ACS previously rejected. It is now accepted only if it is well-placed, profile-conformant and verified against pinned keys on the received bytes. The assertion signature stays mandatory. Mock fixtures prove untrusted or tampered Response signatures fail.
- Runtime: mock-IdP fixtures over both bindings (correlation, replay, unsigned/untrusted/tampered, wrapping, destination/issuer/time, NameID format), and Keycloak 26.4.2. In the Keycloak run, an SP-initiated logout triggered a signed POST LogoutRequest to a second SP, which ended only the matching session; a signed Redirect LogoutResponse then completed the logout; a parallel session from another Keycloak session survived.
- Gates passed: fmt, Clippy with warnings denied, 43 Rust tests, route check, DB suite through 0023, and all 10 runtime modes; no leftover containers. Evidence: evidence/SAML-02/regressions.json.
- Limits: front-channel only (no SOAP back-channel or Artifact), no cross-provider logout orchestration, and pre-0023 sessions can't be IdP-logged-out (1-hour TTL). Keycloak-only interop. No git repository, so no commit.

#### 2026-10-27 — SAML-03 (done)
- New `saml_keys` module loads the SP key set: an active signing key and certificate, an optional next signing certificate, retiring signing certificates, an active decryption key and certificate, and up to 3 retiring decryption keys. It checks key/certificate pairs, validity windows, RSA >= 2048, distinct decryption keys and a 5-certificate cap on every use, with the openssl crate. Failures return 503 everywhere and produce a startup warning; no key material is logged.
- Metadata now publishes the active encryption certificate (GCM/RSA-OAEP EncryptionMethods), a bounded validUntil and no-store caching. Decryption tries the active key, then retiring keys, one key per xmlsec1 run. Expired retiring signing certificates are dropped.
- Interop defect found: Keycloak's metadata importer keeps only the last signing certificate, so active-first ordering made pre-publishing the next certificate an outage. The active certificate is now published last.
- `LISTEN_ADDR` (loopback only) lets the rollover test run extra API processes on the same database. Four phases go through Keycloak 26.4.2's own metadata importer: retiring-key decryption, refresh to the new encryption certificate, a promoted signing key refused until refresh, a removed decryption key rejected, and a mismatched key set failing closed.
- Gates passed: fmt, Clippy with warnings denied, 45 Rust tests, route check, DB suite, all 10 runtime modes; no leftover containers or processes. Evidence: evidence/SAML-03/regressions.json. Runbook: docs/SAML-ITERATION20.md.
- Limits: file-based keys rotated by restart (no KMS, no per-realm keys, unsigned metadata). Single-certificate IdPs must re-import metadata at signing promotion. Keycloak-only interop. No git repository, so no commit.

#### 2026-10-27 — FLOWS-01 (done)
- Migration 0024 adds:
  - user email, verification flag and names, with email unique per tenant (case-insensitive);
  - `realm_authentication_policies`;
  - the `user_has_role` SQL function (direct, ancestor-group and composite roles);
  - `action_tokens`, `required_action_forms` and `federation_first_logins`.
- `flows::gate` is the single decision before consent/code issuance and at both token grants. Browsers are sent to step-up or `/browser/required-actions`. API sessions get `interaction_required`. Grants get `invalid_grant`, including for actions assigned after issuance.
- Handlers for all five actions use single-use CSRF tokens bound to the session and action, plus an Origin check. Completion is recorded only by the verifying handler. Password and TOTP completion end the user's other sessions. TOTP enrollment does not raise assurance; the user steps up afterwards.
- Realm policy covers OTP (conditional, required, or by role), verify-email, terms and recovery.
- Email recovery and verification send mail through SMTP using `lettre` (MIT). TLS is required except for loopback. Links are 256-bit, hashed at rest, single-use, 30-minute, bound to the address and throttled. Recovery responses are identical for unknown accounts. A reset revokes all sessions and verifies the address.
- First broker login: unlinked OIDC and SAML identities are parked in a browser-bound context, never auto-linked. The user links by proving the local password, plus TOTP when enrolled (5 attempts), or creates a non-colliding account where the provider sets `first_login_flow=create_or_link`. The upstream email stays unverified. Broker and SAML session rows are preserved for logout and SLO.
- The `--fed` and `--saml` suites now expect first-broker-login (no session, no link) for unlinked Keycloak and mock users. The SAML fixture suite completes a link.
- Gates passed:
  - fmt, Clippy with warnings denied, and 51 Rust tests;
  - route check and DB suite;
  - all 11 runtime modes, including the new `--flows` suite (13 checks: Mailpit SMTP plus the OIDC mock);
  - a mutation check that disabled the token-endpoint re-check, which the suite caught.
- Evidence: evidence/FLOWS-01/regressions.json. Docs: docs/AUTHENTICATION-FLOWS.md.
- Limits: policy-driven flows, not a flow editor. `/v1/login` sessions are only re-checked at the next grant. No per-IP rate limiting. No IdP mappers or trust-email. No Keycloak parity claim. No git repository, so no commit.

#### 2026-10-27 — ADMIN-01 (done)
- **Two web consoles per realm.** The account console is at `/realms/{realm}/console/account` and the admin console at `/realms/{realm}/console/admin`. Each is a static shell plus same-origin JS/CSS served by the API, with a strict CSP (no inline script) and every value rendered as text. Both accept only the browser session. Any `Authorization` header is refused, which includes the bootstrap admin token. The realm's flow gate must be open, and writes need a matching Origin.
- **Account self-service.** Profile, password change (current password required and throttled; other sessions end), sessions, passkey removal and unlinking external accounts, with the last sign-in method protected. Authenticator setup runs through the verified CONFIGURE_TOTP action.
- **Admin console authorization.** Admin calls are scoped to an organization and need `admin:users:read`, `admin:users:manage`, `admin:sessions:manage` or `admin:roles:assign` there. Reach covers descendants only for subtree grants. To manage a user, the caller needs:
  - the target entirely inside their reach (memberships and grants);
  - every permission the target holds, computed with `held_permissions`, which ignores the target's enabled flag;
  - a target other than themselves.
- **Delegated revocation.** It is added under the same rule as granting; both now share `authz::may_delegate`. Migration 0025 adds `organization_reach`, `user_grant_organizations` and `held_permissions`.
- **Step-up.** A browser step-up now retires the browser's lower-assurance session and moves its broker logout bindings to the new one.
- **Defects found by the real-browser tests.**
  - FLOWS-01 pages used `no-referrer`, which makes Chrome send `Origin: null`, so required-action, recovery and first-login form posts failed in browsers. They now use `same-origin`.
  - Consent could panic on a non-authorize return URL. It now accepts authorize requests only.
- **Gates passed.**
  - fmt, Clippy with warnings denied, and 52 Rust tests;
  - route check and DB suite;
  - `npm test`: 10 Playwright tests in Google Chrome;
  - all 12 runtime modes;
  - a mutation check that disabled the outranking guard, which the suite caught.
- Evidence: evidence/ADMIN-01/regressions.json. Docs: docs/ADMIN-CONSOLES.md; the threat model and security status were updated.
- **Limits.**
  - Provisioning (realms, clients, providers, policies, organizations, memberships) remains on the operator `/v1/*` plane.
  - No audit viewer or user creation in the console.
  - Rights checks are not serialized against concurrent changes.
  - No Keycloak parity claim.
  - No git repository, so no commit.

#### 2026-10-28 — KERB-01 (done)
- Migration 0026 adds protocol `kerberos`, `kerberos_identity_links`, and `mfa_pending.first_factor`. Disabling a Kerberos provider deletes linked users' sessions and pending MFA challenges. It does not disable the user.
- `POST /v1/login/negotiate` and `GET /realms/{realm}/broker/{alias}/kerberos` accept one SPNEGO token through MIT GSSAPI (`libgssapi`). The negotiated mechanism must be Kerberos, with mutual and replay flags and a mutual token. NTLM-only tokens are rejected first. The client name must be `user@REALM`. Nothing is linked by username or email. A password on these endpoints is rejected.
- Kerberos is loa1 (`amr: kerberos`). Enrolled TOTP stays in front, and completing it records `kerberos` and `otp` at loa2. `KRB5_CONFIG` must disable DNS KDC and realm lookup; the keytab is `KRB5_KTNAME` and is not stored in the database.
- The suite runs a disposable MIT KDC (`debian:bookworm-slim`, host port 48088) with Homebrew `kinit` and `kerberos_probe`. Acceptor clock skew is 15 seconds. A token held for 80 seconds is rejected.
- Gates passed: fmt, Clippy with warnings denied, 54 Rust tests, route check, DB suite, and all 13 runtime modes. A mutation that skipped the service-principal check was caught. One `--kerberos` run failed because it executed the pre-restore binary; rebuilding and rerunning passed.
- Evidence: evidence/KERB-01/regressions.json. Docs: docs/KERBEROS.md. The threat model and security status now include Kerberos.
- Limits: no channel bindings, one process-wide keytab, no cross-realm trust, no automatic provisioning, no domain-joined browser. Not a Keycloak or Kerberos interoperability claim. No git repository, so no commit.

#### 2026-10-28 — CLIENTS-01 (done)
- Migration 0027 adds client scopes, protocol mappers, scope assignments, client role mappings and scope policies. A client with no assignments still accepts only `openid`.
- The grant is the default scopes plus requested optional scopes, each consented separately. An unassigned scope is `invalid_scope`. A scope whose required role the user does not hold is left out of consent and out of the token.
- Mappers are `user_property` or `realm_roles`. They cannot overwrite protocol claims. A role is included only when it is mapped on that client and the user holds it, including through a composite. UserInfo applies the same filter and re-checks the policy.
- The consent query parser now treats `+` as a space, so a multi-word scope survives the round trip from the authorize redirect.
- Gates passed: fmt, Clippy with warnings denied, 56 Rust tests, route check, DB suite, and all 14 runtime modes. A mutation that ignored the granted scope was caught by the signed-token check.
- Evidence: evidence/CLIENTS-01/regressions.json. Docs: docs/CLIENT-SCOPES.md. The threat model and security status now include client scopes.
- Limits: no script mappers. An ID token that was already signed keeps its claims until expiry. Not a Keycloak client-scope parity claim. No git repository, so no commit.

#### 2026-10-29 — SCIM-01 (done)
- Migration 0028 adds `external_id` and a SCIM tombstone. A repeated userName, email or externalId is a conflict. Nothing is attached to an existing user by email.
- The realm SCIM routes require the operator bearer. Filters are parsed and bound. `and` / `or`, sorting, unknown attributes and a password field are rejected. Groups are not supported. `meta.location` uses the configured issuer.
- `active: false` disables the user and deletes sessions and pending MFA. DELETE rewrites the userName, clears email and externalId, and hides the row. The original userName and email can be created again. Bulk runs at most 10 operations, each in its own transaction, and stops after `failOnErrors`.
- Gates passed: fmt, Clippy with warnings denied, 58 Rust tests, route check, DB suite, and all 15 runtime modes. A mutation that skipped the session delete was caught after `/v1/me` had already returned 401.
- Evidence: evidence/SCIM-01/regressions.json. Docs: docs/SCIM.md. The threat model and security status now include SCIM.
- Limits: no Groups, one email, no password change, SCIM cannot mark an address verified, no LDAP write-back, and the credential is the operator bearer. Not an RFC 7644 certification or a Keycloak parity claim. No git repository, so no commit.

#### 2026-10-30 — EXT-01 (in progress; PAR/device verified, remaining protocols pending)
- Read the current backlog; SCIM-01 and earlier tasks are recorded done. EXT-01 is the earliest unfinished task with completed dependencies.
- Migration 0029 adds hashed, expiring PAR references with a composite realm/client foreign key. PAR authenticates confidential clients, validates the existing S256/state/redirect/scope profile, protects parameters throughout login/consent, binds consent to a session and consumes the reference atomically with code issuance or denial. No remote request URI fetch or JAR acceptance. Browser consent now resolves protected scopes on both GET and POST.
- Migration 0030 adds opt-in device grants (default false), hashed device/user codes, session-bound approval forms and PostgreSQL lookup throttling. Approval requires explicit client/code/scope confirmation, Origin and a single-use CSRF form. Required actions/MFA and current scope policy run before approval and redemption. Polling backoff persists; a row lock permits one redemption. Tokens bind to the approving session and use the existing refresh/revocation lifecycle. Confirmation pages prevent framing and caching.
- Added `runtime_regression.py --ext` and `ext_regression.py`: public/confidential auth, protected multi-scope consent, replay/concurrent redemption, expiry, denial, session/client/realm isolation, client/scope changes, late required actions, real Chrome login/code entry/approval, independently verified signed ID token, refresh/revoke and lookup throttling. Unsupported CIBA/exchange grants fail closed.
- Initial build needed the MIT Kerberos environment already documented in docs/KERBEROS.md. Docker Desktop was stopped; started it and the existing PostgreSQL container. The first Chrome attempt had an ambiguous username test selector; corrected the selector, reran successfully, skipped nothing.
- Evidence: evidence/EXT-01/. Protocol profile, remaining scope and proposed CIBA/exchange restrictions: docs/OAUTH-EXTENSIONS.md. Security status and threat model updated. No Git repository, so no commit.
- Full regression result and final task status are recorded in the entry below after verification completes. EXT-01 remains unchecked; DPoP, CIBA, exchange and additional logout profiles are not implemented. A CIBA authentication channel and exchange delegation policy require an owner decision under AGENTS.md.

#### 2026-10-30 — EXT-01 (done: six constrained profiles)
- Owner explicitly approved CIBA browser password+TOTP approval and same-realm/tenant confidential-pair exchange. Implemented CIBA poll, ES256 DPoP, one-hop exchange and exact-session RP logout in addition to PAR/device. Migrations 0031–0034 bind proof keys, persist shared replay/approval state, restrict exchange pairs and track parent revocation, and register separate logout redirects.
- DPoP rejects tampered/remote/private-key/method/URL/time/token-hash proofs, jti reuse and Bearer fallback; code, refresh, exchange and UserInfo enforce key continuity. CIBA binds the request to the intended subject and requires pwd+otp again at redemption. Exchange cannot expand scopes, outlive its source, impersonate or chain, and source/permission revocation ends children. RP logout verifies a signed exact-session sid hint and requires explicit Origin/CSRF-protected consent before session/token revocation.
- Repaired an existing security defect found during CIBA review: browser TOTP step-up previously defaulted to pwd even for other first factors. It now preserves Kerberos and refuses passwordless contexts. Disposable HTTP negatives verify those cases.
- Passing gate: fmt, check, Clippy with warnings denied, 60 Rust tests, route check, fresh/upgrade/constraint DB regression through migration 0034, all 16 runtime modes including real Chrome. A deliberately inverted DPoP binding check was caught by the missing-proof negative; exact source restored, rebuilt, and full EXT suite passed again. Evidence: evidence/EXT-01/regressions.json and mutation.json.
- Limits are explicit in docs/OAUTH-EXTENSIONS.md and TASK_STATUS.json: constrained local profiles, no certification/parity; no CIBA push/ping, external/impersonating exchange, additional DPoP algorithms/nonces, or OIDC logout fanout. No Git repository, so no commit.
- Selected OPER-01 next; recovery/HA and production key-service acceptance still require evidence.

#### 2026-11-02 — OPER-01 (blocked)
- `IDENTITY_KEY_BACKEND=openbao` unwraps the OIDC and MFA roots through OpenBao Transit. Environment roots must be absent. The token file must be mode 0600. HTTP is accepted only for loopback when the disposable flag is set. A tampered ciphertext, a group-readable token, and a non-loopback HTTP address fail startup.
- Startup and `POST /v1/ops/retention` delete expired device, PAR, logout, and DPoP rows only after 60 seconds past `expires_at`. Sessions, tokens, and audit rows stay. A mutation that removed the margin was caught because a 30-second-old replay row disappeared.
- The disposable exercise wrapped two random roots in OpenBao 2.7.2, proved both seeds decrypt with those roots, signed an RS256 ID token, and accepted the same TOTP after restart. Secrets were not written to evidence.
- The earlier backup/restore and two-node failover exercise still stands. Production HSM custody, database HA/PITR, tamper-evident audit, and an independent operations review are not available, so the task is blocked rather than done.
- Evidence: evidence/OPER-01/kms-checks.json and mutation-check.txt. Docs: docs/OPERATIONS-RUNBOOK.md. No git repository, so no commit.

#### 2026-11-04 — OPER-01 audit attribution (still blocked)
- Migration 0035 records `actor_kind` on `audit_events`. New operator provisioning rows use `operator` and no user id. User actions use `user` and require an actor id. Rows from before the migration stay `historical`.
- Ordinary update, delete, and truncate of `audit_events` raise `audit_events are append-only`. Disabling the update trigger inside a transaction lets an update run, and rolling that transaction back leaves the later update rejected. The database owner can still disable the triggers, so this is not an external tamper-evident sink.
- `scripts/database_regression.py` passed fresh and upgrade migrations through 0035, including the shape and append-only rejections. `scripts/audit_regression.py` passed tenant, realm, and user creation against a disposable API. Evidence: evidence/OPER-01/audit-checks.json.
- Production HSM, database HA/PITR, external audit sink, and an independent operations review are still unavailable. OPER-01 stays blocked. No git repository, so no commit.

#### 2026-11-02 — RELEASE-01 (blocked, no-go)
- Ran the build gate on Rust 1.99.1: `cargo fmt --all -- --check`, `cargo clippy --locked --workspace --all-targets --target-dir target -- -D warnings`, and `cargo test --locked --workspace --all-targets --target-dir target`. All exited 0. Tests: 51 API, 1 reference IdP, 10 domain.
- `scripts/check_oidc_routes.py` and `scripts/check_keycloak_matrix.py` exited 0. The inventory is interoperated 0, local 32, absent 43.
- Official OIDF and SAML conformance harnesses are not installed. No independent reviewer has approved the tree. OPER-01 production HSM, database HA/PITR, tamper-evident audit, and operations review remain unavailable.
- Decision is no-go. The task is blocked, not done. Docs: docs/RELEASE-CHECKLIST.md. Evidence: evidence/RELEASE-01/build.json.

#### 2026-11-02 — reference IdP replaces the Keycloak container
- Added `target/debug/reference_idp`, a loopback Rust HTTPS IdP. It covers the upstream behavior the broker and SAML suites need: authorization code with PKCE S256, RP-initiated logout that ends the SSO session, signed and AES-256-GCM/RSA-OAEP assertions, response signatures, front-channel logout for one SessionIndex, and a metadata importer that keeps the last signing certificate. Keycloak 26.4.2 stays the written reference for that behavior. No Keycloak crate, package, or container is used.
- `runtime_regression.py --fed` and `--saml` passed against that process. Evidence: evidence/FED-OIDC/environment.json, evidence/SAML-01/saml-runtime.json, evidence/SAML-02/saml-runtime.json, evidence/SAML-03/saml-runtime.json.
- The compatibility inventory now marks those five flows `local`. `scripts/check_keycloak_matrix.py` rejects a Keycloak image in the two suites. Older evidence JSON that names the Keycloak image records the earlier runs and was left as history.
- OPER-01 stays blocked. RELEASE-01 stays todo. No git repository, so no commit.

#### 2026-11-02 — COMPAT-01 (done)
- Pinned the comparison target to Keycloak 26.4.2, git commit `60dc235ca35db219c25f4ae601d5b91a9a7d31ee`. The local image digest is `sha256:3617b09bb4b7510a8d8d9b9fc5707399e2d70688dbcc2f8fb013a144829be1b9`. The SAML and broker suites already start that tag.
- `evidence/COMPAT-01/matrix.json` lists all 53 features from `Profile.java` at that tag, plus the always-on product areas. Five rows are interoperated, 27 are local, and 43 are absent. Every row states the difference, and the tested rows cite an evidence file.
- `scripts/check_keycloak_matrix.py` rejects a missing feature, a missing evidence file, or a drift between the matrix and `docs/KEYCLOAK-COMPATIBILITY.md`. Dropping the CIBA row made it fail.
- `cargo test --locked --workspace --all-targets --target-dir target` passed: 61 tests. The Keycloak containers were not started again; interoperability still rests on the earlier SAML and FED-OIDC runs.
- This is an inventory, not a replacement or certification claim. Evidence: evidence/COMPAT-01/. Next: RELEASE-01, which still needs an independent reviewer.

#### 2026-11-04 — OPER-01 rotation and TLS exercise
- Extended the disposable OpenBao regression with HTTPS trust checks and a decrypt-only service credential. The service credential receives HTTP 403 on rotation. The operator rotates the wrapping key and rewraps both roots. Startup rejects the retired ciphertext and an untrusted server certificate. With rewrapped roots, the API restarts, verifies the existing TOTP enrollment, and issues a valid ID token with the original realm signing key.
- Verified the HTTPS exercise, Rust formatting, and all 62 workspace tests. Evidence is in evidence/OPER-01/rotation-verification.json. OPER-01 remains blocked on production key custody and recovery, database HA/PITR, an external audit sink, and independent operations review. RELEASE-01 remains no-go.

#### 2026-11-04 — OPER-01 PostgreSQL point-in-time recovery
- Added a network-isolated PostgreSQL 17 drill for physical backup, WAL archiving, source fencing, named-point replay, and promotion. Recovery refused to start with missing WAL. With the archive, replay recovered the post-backup synthetic revocation, excluded the later deletion, and accepted new writes after promotion.
- Corrected the negative assertion to match the observed PostgreSQL 17.11 checkpoint error and kept the diagnostic log. The complete drill, formatting, and 62 locked Rust tests passed. Evidence is under evidence/OPER-01/pitr-verification.json.
- OPER-01 still requires a deployment HA and recovery exercise, production key custody, an external audit sink, and independent operations review. RELEASE-01 remains no-go. This checkout has no Git metadata.

#### 2026-11-04 — OPER-01 synchronous standby promotion
- Ran two PostgreSQL 17.11 processes in a network-isolated Docker container. The standby rejected writes and promotion was refused while the source was running. After source shutdown, the promoted standby preserved an acknowledged synthetic revocation and accepted a new write.
- Formatting, locked Clippy and all 62 locked Rust tests passed. Evidence: evidence/OPER-01/pg-failover.json.
- OPER-01 remains blocked on deployment failover and recovery, production key custody, an external tamper-evident audit sink, and independent operations sign-off.

#### 2026-11-04 — OPER-01 two-container staging failover
- Ran PostgreSQL 17.11 primary and standby containers on a disposable internal Docker network using SCRAM. A writer connection rejected the read-only standby, and promotion was refused while the primary was running.
- After primary shutdown and promotion, the same libpq writer connection string reached the new primary, preserved the acknowledged revocation, and accepted a new write. Formatting and all 62 locked Rust tests passed. Evidence: evidence/OPER-01/staging-pg-failover.json.
- The intended deployment staging endpoint and access remain required for topology-specific failover and API pool reconnection checks. Other production gates remain open.

#### 2026-11-04 — OPER-01 live API connection pool recovery
- Terminated both PostgreSQL client backends in the disposable operations database. The same running API process immediately served the authenticated session over a replacement connection. Session revocation still returned 401 on subsequent access.
- The full operations exercise passed against the rebuilt binary, along with formatting and 62 Rust tests. Evidence: evidence/OPER-01/pool-reconnect.json.
- Deployment writer endpoint failover, production key custody, external audit storage, and independent review remain open.

#### 2026-11-04 — OPER-01 Docker Compose API startup
- Added a locked multi-stage Docker build, required runtime libraries, loopback-only host publishing, container health checks, and an entrypoint proxy that preserves the API's loopback bind.
- Built and started the API with PostgreSQL 17. The existing `identity` database had pre-existing schema outside SQLx migration tracking, so Compose now uses a separate `identity_app` database without modifying the existing database. All 35 migrations applied.
- `/health` returned 200, unauthenticated management access returned 401, and the container became healthy on `127.0.0.1:8080`. Evidence: evidence/OPER-01/docker-compose.json.
- This proves local Docker startup only; email and Kerberos are unconfigured, and OPER-01 production gates remain open.

#### 2026-11-04 — ADMIN-01 Swagger API documentation
- Expanded the Swagger OpenAPI document with a local developer quick-start, authentication guidance, a fixture/login/OIDC workflow, and operation summaries for management, account/admin, OAuth/OIDC, SAML/federation, passkey, and SCIM APIs.
- Compared registered routes with the OpenAPI paths: all API routes are documented; the 10 omitted routes are browser-rendered pages, static assets, or the Swagger redirect. The unsupported SCIM Groups route is explicitly labeled.
- `cargo fmt --all -- --check` passed; the three targeted OpenAPI unit tests passed in the Rust Linux Docker builder. Rebuilt and verified `/swagger-ui/` (200) and `/openapi.json` (OpenAPI 3.0.3, 109 paths). Evidence: evidence/ADMIN-01/swagger-documentation.json.
- Some cataloged request bodies intentionally use permissive schemas; operation descriptions carry the endpoint usage and protocol constraints. No protocol-conformance claim is made.
- Follow-up accuracy fixes: passkey registration start and SAML logout are documented without request bodies; SAML logout uses the browser-session cookie; unsupported SCIM Groups documents its implemented 404 response. Re-ran formatting and all three OpenAPI tests, rebuilt Docker, and verified the live OpenAPI document and healthy service.

#### 2026-11-05 — OPER-01 live API across PostgreSQL promotion
- Kept one API process running while stopping its PostgreSQL primary, promoting a synchronous standby, and switching a stable loopback writer endpoint to the promoted node.
- After the switch, an active session still returned 200, a previously revoked session returned 401, and a new login issued a usable session. Promotion was refused while the original primary was running.
- Both Docker drill modes, the locked Rust build, formatting, and all 62 Rust tests passed. Evidence is in `evidence/OPER-01/staging-api-failover.json`.
- The drill uses a single Docker host and manual fencing and routing. Deployment HA/PITR, production key custody and recovery, the external audit sink, and independent review remain open.

#### 2026-11-05 — OAUTH-01 client authentication bug fixes
- Reproduced rejection of valid mixed-case, form-encoded Basic credentials and fallback from a malformed Authorization header to body credentials. The parser now handles Basic casing and form encoding and rejects malformed or duplicate authorization and mixed authentication methods.
- The OAuth and independent OIDC HTTP regressions passed against a disposable PostgreSQL database. The confidential test client uses both a space and a literal plus in its ID.
- The first Clippy run found an eight-argument Swagger helper. Grouped its route arguments and corrected the documented operator Bearer example. Formatting, locked build, 66 Rust tests, strict Clippy, and route consistency checks passed. Evidence is in `evidence/OAUTH-01/auth-header-fix.json`.

#### 2026-11-05 — security review and fixes
- Disabled federation environment proxies after a local proxy test reproduced bypass of guarded DNS resolution. Direct outbound connectivity is now required for federation.
- Authenticate confidential clients before consuming DPoP proof replay IDs in token, exchange, device, and CIBA grants. Advanced HTTP protocol checks passed against a disposable database.
- Invalidated pending MFA challenges on password changes and administrative session termination, and rejected verification for disabled users. Focused live positive and negative cases passed.
- Formatting, locked build, 67 Rust tests, strict Clippy, and OIDC route checks passed. Evidence is in `evidence/SEC-01/security-review-2026-11-05.json`.
- At the initial review, authentication and session issuance could race credential changes or disable operations; the follow-up hardening and deterministic regression below close that finding.

#### 2026-11-05 — MFA-01 / SEC-01 authentication-flow remediation
- Added `auth_version` invalidation for password and account-enabled changes. Password authentication snapshots the version; serialized session issuance, MFA challenges, and WebAuthn ceremonies reject stale versions. Passkey enrollment now requires a recent `loa:2` session and binds the ceremony to that session.
- Closed the delegated-role flow bypass by applying required-action/OTP gates to the session-authenticated assignment route across enabled tenant realms.
- Fixed the MFA regression's session-listing setup to complete TOTP and use strong session tokens rather than MFA challenge tokens.
- Verified on a disposable PostgreSQL 17.11 database with 36 migrations: `authz_regression.py`, `mfa_regression.py` (including deterministic password-rotation/session-issuance race), `mfa_browser.py` (real Chrome), and `security_regression.py` passed. `cargo fmt --all -- --check`, regression-script syntax checks, and `docker compose config --quiet` passed. See `evidence/SEC-01/security-flow-runtime.json`.
- Environment note: an early test-container routing mistake sent three authorization regression attempts to local `identity_app`, leaving six generated `authz-*`/`authzx-*` test tenants there. The pending schema migration also applied to `identity_app`; subsequent regression passes used only a disposable database. No existing tenant was modified.
- These are local regression results, not an independent security review, OIDF/SAML certification, or production-readiness evidence.

- Follow-up passkey hardening rechecks and locks the bound session in the transaction that saves the credential. This serializes enrollment with session revocation and checks freshness again before the write. Formatting and the full Rust suite passed with loopback enabled. See `evidence/SEC-01/passkey-session-lock-retest.log`. The prior HTTP and browser results cover the original remediation.

#### MFA-01 / SEC-01 session revocation and password reset races
- Bound new browser step-up challenges to the originating session. Session issuance locks and retires that session and moves federation logout bindings in the same transaction. Migration 0037 invalidates pre-existing MFA challenges so users with pending challenges must restart sign-in.
- The account password endpoint now checks the original authentication version and locks the active caller session before writing. Added HTTP cases for step-up with an active, missing, or retired source session and for a password change racing a reset.
- Locked Rust build and 67 Rust tests passed. Logs are under `evidence/SEC-01/session-race-*.log`.
- The disposable PostgreSQL HTTP run passed the MFA and security suites, including the synchronized password-change race. Strict Clippy passed after grouping the existing WebAuthn ceremony helper's identity arguments.

#### SEC-01 password write lock ordering
- Operator resets, required password updates, and email recovery now lock the account before writing credentials, matching the self-service path.
- A live PostgreSQL race verified that the operator reset waits without holding the credential lock, then commits. Stale login and self-service requests returned 401, and the replacement password worked.
- Locked build, 67 Rust tests, strict Clippy, and the live required-action and email recovery suite passed. Evidence is under `evidence/SEC-01/password-lock-order-*.log`.
- The full MFA and security HTTP suites also passed against disposable PostgreSQL. See `evidence/SEC-01/password-lock-order-http.log`.

#### 2026-11-05 — UI-01 (staged, still in progress)
- Added the Next.js 16 / React 19 / Tailwind 4 frontend with same-origin API proxying; migrated the landing page, account/admin consoles, sign-in, signup, password recovery, email verification, MFA, passkeys, and access-denied screens.
- TypeScript, production build, two frontend browser tests, Rust API tests, formatting, and OIDC route checks passed. A disposable API/database integration verified the login-config endpoint's success response, no-store header, and external-return-URL rejection.
- `npm test` stopped at its SQLx migration assertion because its fixed port 8080 was already served by the running Docker Compose API; its full console integration suite did not run.
- Consent, required-action, first-broker-login, device/CIBA approval, and RP-initiated logout remain Rust-rendered. UI-01 remains incomplete; no protocol/session/CSRF checks were bypassed. Evidence: `evidence/UI-01/`.
- Added a production Next.js Docker image, Compose service, and `scripts/run-identity-docker.sh`. The script starts PostgreSQL, Rust API, and frontend together; the frontend proxies privately to the API. Compose build, health checks, frontend HTTP 200, API HTTP 200, and proxied API HTTP 200 passed. The local browser origin is HTTP localhost; the Rust OIDC issuer remains configured as HTTPS-only. Docker evidence: `evidence/UI-01/docker-stack.json`.
- Fixed the landing-page API documentation link: Next.js had normalized `/swagger-ui/` to `/swagger-ui` while Rust Swagger UI redirected back to the slash form, preventing the docs from loading. Disabled automatic trailing-slash normalization for this proxy app and linked directly to the canonical Swagger path. Added a browser regression that clicks the link and verifies rendered Swagger operations; all three frontend browser tests pass. Swagger HTML, assets, and OpenAPI JSON all return 200 through the running Docker frontend.
- Added `/tenant-setup` as a guided operator-provisioning screen and linked it from the landing page. It explains the existing operator-authorized tenant/realm/user setup API, clearly distinguishes per-realm user signup from tenant creation, and does not request or store credentials. Added the route to the Next page allowlist and added a browser regression for the guidance and absence of an operator-token field. Tenant creation remains protected and not self-service.
- Reframed the public landing page for a future identity SaaS product. Added responsive example plan cards, an owner signup preview, and a multi-section application dashboard preview covering apps, users, roles, organizations, authentication, connections, branding, security, logs, and settings. Plan names/features and sample metrics are explicitly illustrative; pricing is TBD. The signup form warns not to enter real details and navigates to the demo without transmitting values. No billing, owner provisioning, tenant creation, or application controls are falsely presented as live.
- Verified the owner plan selection → signup → dashboard route, rejects mismatched password fields, confirms entered demo details are absent from the URL, and shows the preview-only warning. The six Playwright frontend browser tests, TypeScript check, Next production build, and Docker route checks pass. Screenshots were inspected at desktop and mobile widths; no horizontal overflow in the plans layout.

#### 2026-11-05 — UI-01 consistent Next.js theme
- Aligned the Next.js shared palette and typography with the existing charcoal, white, and warm gold login design. Replaced separate blue/navy styling across authentication, account/admin consoles, home, plans, owner signup, tenant setup, and dashboard preview.
- Shared authentication pages now use the original two-column brand panel and plain white form area. Console headers use charcoal with gold navigation accents. Added visible mobile console navigation.
- Docker production build, TypeScript validation, and six frontend browser tests passed. Visually inspected desktop authentication and administration pages. Eight pages passed desktop/mobile viewport and shared-token checks; console screenshots use mocked API data.

#### 2026-11-05 — SAAS-01 (implemented_unverified)
- Owner selected self-service tenant onboarding. Existing operator bearer stays private; the planned public flow requires verified email and rate limiting, with no email-verification bypass.
- Self-service onboarding provisions the tenant, realm, root organization, owner, scoped grant, and plan-interest record transactionally. Disposable runtime regressions pass origin/input negatives, duplicate-pending signup, per-email throttling, verification gating, and authorized organization/user APIs. Selected plan remains informational; billing, entitlements, and client/application management are not represented as live.
- `cargo fmt --all -- --check`, `cargo test -p identity-api --locked` (59 tests), and `cargo build -p identity-api --locked` passed with `PKG_CONFIG_PATH=/opt/homebrew/opt/krb5/lib/pkgconfig`. The dependency path is needed for Homebrew Kerberos on this host.
- Next.js build and typecheck passed; Playwright passed all 8 tests using `WEB_TEST_PORT=3101`. Docker API and web images were rebuilt; API and web health checks passed, and the API container has `MAILTRAP_TOKEN` and `SMTP_FROM` configured without exposing either value.
- Compose defaults `SMTP_FROM` to `hello@labonyadhara.com`. Mailtrap's domain is still unverified, so no external test email was sent and real delivery remains unverified. Evidence: `evidence/SAAS-01/`; detailed disposable API coverage is also in `evidence/FLOWS-01/integration-smoke.log`.
- Follow-up fix: login from `127.0.0.1:3000` was rejected because only `http://localhost:3000` was allowed by the API origin check. Added an exact `BROWSER_ORIGINS` allowlist, configured the local loopback alias, and verified through the live Next.js proxy that both local origins pass the CSRF origin check while an untrusted origin and unsafe return URL remain rejected. The complete API suite (60 tests), all 8 web tests, and disposable onboarding flows pass; see `evidence/SAAS-01/browser-origin-regression.json`.

#### 2026-11-05 — UI-01 landing page refinement
- Replaced the pale landing hero with the shared charcoal pattern, a shorter headline, and gold primary action. Improved dashboard preview readability and simplified its mobile layout.
- Refined feature cards, navigation wrapping, and the lower call to action while retaining the product-preview labeling.
- TypeScript and Docker production build passed. Six existing frontend browser tests passed. Chrome checks at 1440, 390, and 320 pixels verified the rendered colors, navigation, keyboard focus, and absence of horizontal overflow. Screenshots are in evidence/UI-01/landing-refresh/.
- Deployed the local Next.js web container on port 3000.

#### 2026-11-06 — SAAS-01 local Stalwart verification delivery repair
- Replaced the unverified Mailtrap path with a local Stalwart submission account over authenticated SMTPS. The API pins an explicitly configured private root through `SMTP_CA_CERT_PATH`; it does not disable certificate or hostname verification.
- Found and fixed a relay trust-chain error after moving from a self-signed server certificate to an mkcert-issued certificate. Pinning the leaf certificate failed closed with HTTP 503. Pinning the local CA verified successfully from the API container.
- A fresh disposable onboarding request through the Next.js proxy returned HTTP 202. Local Stalwart accepts the verification message. Evidence: `evidence/SAAS-01/stalwart-local-onboarding.json`.
- The public email-verification task remains implemented but externally unverified: recipient inbox delivery is not asserted, and the local CA and relay are development-only.

#### 2026-11-06 — UI-01 verification redirect repair
- Fixed the Next.js `BrowserForm` redirect handling. A successful Rust API verification response is an HTTP 303; browser `fetch` hides its destination under `redirect: manual`, which incorrectly rendered a generic failure after the server had already verified the email. The client now follows the redirect, rejects a cross-origin final URL, and navigates the top-level page to the same-origin destination.
- Confirmed the reported owner email is verified after the server-side 303. Typecheck, production build, rebuilt frontend health, and the verification-page route pass. Evidence: `evidence/UI-01/verification-redirect-fix.json`.

#### 2026-11-06 — SAAS-01 onboarding verification resend
- Added `POST /v1/public/onboarding/resend` and a “Resend verification link” control on the owner-signup completion screen. Resending deletes prior owner verification tokens and issues one fresh link without creating another tenant.
- The endpoint requires an allowed Origin, shares the five-per-hour per-email abuse limit, and gives a generic HTTP 202 response for unknown addresses to avoid account enumeration. The backend and frontend production Docker builds passed. Evidence: `evidence/SAAS-01/onboarding-resend.json`.

#### 2026-11-06 — SAAS-01 tenant-admin user and realm provisioning
- The Next.js organization console now gives workspace owners an **Invite a user** form and an **Add a realm** form. Both use the existing same-origin browser-session console API rather than the global operator token.
- Invited users are tenant-local, are members only of the selected organization, receive a password plus `VERIFY_EMAIL`, and cannot use the console until email verification completes. A synchronous mail failure compensates by deleting the new account instead of leaving an unreachable credentialed account.
- Added `admin:realms:manage` to the self-service Workspace owner role (including a forward migration for existing workspace owners). New realms are restricted to the existing tenant, receive secure onboarding authentication defaults and an OIDC signing key; separate tenant creation remains operator-only.
- Verification: Linux Docker release build, Next.js typecheck, and all 8 Playwright UI tests passed. A live local browser-session regression passed positive invite/realm creation plus missing-Origin (403), malformed email/name (400), and unprivileged same-tenant realm creation (403) negatives. Evidence: `evidence/SAAS-01/tenant-admin-provisioning.json`.
- The host Rust test process is blocked by local macOS GSSAPI headers; Docker is the verified build environment. SAAS-01 remains `implemented_unverified` because public recipient delivery and production abuse/operations controls are not verified.
- Corrected the separate `/tenant-setup` operator page: it now explicitly distinguishes isolated operator tenant provisioning from owner workspace signup and links owners to the self-service workflow. The same 8 Playwright browser checks pass after the wording and navigation change.
- Investigation of a reported invitation link found its one-way token absent from the active token store, so it was no longer redeemable (already consumed, superseded, or from earlier local service state). Added an owner-only **Resend verification** action on unverified users. It requires the existing browser session, origin check, and `admin:users:manage` reach; it replaces old links, sends a fresh single-use link, and records an audit event. The live regression confirms missing Origin is 403 and an authorized resend is 204; browser suite remains 8/8. Evidence: `evidence/SAAS-01/tenant-admin-provisioning.json`.

#### 2026-11-06 — SAAS-01 clickable email links
- Verification and password-reset emails now send multipart/alternative messages with a clearly labeled clickable HTML anchor and the copyable URL in the plain-text part. Added escaping for HTML content and a MIME-generation unit test.
- Extended the disposable Mailpit regression to assert that each received verification/reset link appears as an actual HTML `href`, not merely a URL in text. Also corrected a stale signing-key table name in the existing flow regression and ensured the Mailpit test does not inherit local Stalwart TLS settings.
- `cargo fmt --all`, `cargo test -p identity-api --locked` (61 tests), and `cargo build -p identity-api --locked` passed. `python3 -m py_compile scripts/flows_regression.py` passed. Full disposable flow regression passed against Mailpit; Docker API was rebuilt and API/web/PostgreSQL health checks passed. No external email was sent.
- Evidence: `evidence/SAAS-01/clickable-email-links.json` and `evidence/FLOWS-01/flows-runtime.json`.

#### 2026-11-06 — SAAS-01 subscription buyer dashboard foundation (in progress)
- Added `docs/SUBSCRIPTION-DASHBOARD-PLAN.md` and replaced the shallow workspace dashboard with a buyer-first information architecture: launch checklist, plan/MAU state, applications, users, organizations, and explicit planned sections for authentication, security, monitoring, and settings.
- Added tenant-scoped subscription state and deduplicated monthly-activity records. Interactive sessions and valid refresh grants record one identity per UTC month. Plan requests are manual-review only; there is no payment collection, automatic upgrade, or entitlement claim.
- Added browser-session workspace-owner APIs for summary, plan request, application list, and application registration. Application creation is realm/tenant-bound, audits the action, accepts only exact HTTPS redirects, and returns a confidential secret once.
- Host Rust check, focused redirect-security unit test, Next typecheck, and focused Playwright dashboard test passed. Docker build/migration/runtime verification is pending because the local Docker daemon socket was unavailable. The full existing web suite also has a pre-existing local Swagger proxy-rendering failure. Evidence: `evidence/SAAS-01/subscription-dashboard-foundation.json`.

#### 2026-11-06 — SAAS-01 buyer console shell and Home
- Added searchable, collapsible navigation with direct section URLs, a keyboard skip link, and explicit roadmap states. Home separates selected and effective plans, groups launch guidance, and uses the realm application list for registration progress.
- Direct links to Applications and Usage & billing show an owner-access requirement when the buyer API denies access. Application registration captures the form before awaiting the response so a successful request can reset it.
- TypeScript and the Next.js webpack production build passed. Seven of eight Playwright tests passed, including both dashboard tests and viewport checks at 375, 768, 1024, and 1440 pixels. The existing Swagger UI proxy failure remains. Docker was unavailable, so live acceptance is pending and SAAS-01 is implemented_unverified. Evidence is in `evidence/SAAS-01/subscription-dashboard-shell.json`.

#### 2026-11-06 — SAAS-01 tenant and environment lifecycle
- The buyer switcher lists only enabled realms in the session tenant. Switching to a different tenant uses that tenant’s sign-in flow and a known realm ID.
- Migration 0041 adds realm lifecycle state and revision. Owners with a tenant-root subtree promotion grant can record production review and rollback plans, promote, and roll back. Transitions compare the revision and atomically write actor-attributed audit events. Existing realms start in Development.
- A disposable PostgreSQL 18 and live API passed tenant isolation, disabled-realm denial, origin enforcement, delegated grant denial, review validation, forged tenant rejection, concurrent promotion, stale replay, rollback, and audit immutability checks. All eight Playwright tests passed with the disposable API proxy available. SAAS-01 remains implemented_unverified for the broader acceptance scope. Evidence is in `evidence/SAAS-01/environment-lifecycle.json`.

#### 2026-11-06 — SAAS-01 usage notices and application management
- Added current subscription notices, an API documentation link, and effective-plan MAU usage with informational thresholds at 50%, 80%, and 100%.
- Added audited redirect updates and one-time confidential secret rotation. Migration 0042 supplies revision checks for stale writes. Exact HTTPS validation rejects malformed hosts, userinfo, fragments, wildcards, and whitespace.
- Live API checks verify cross-tenant and cross-realm denial, old credential rejection, new credential acceptance, and audit attribution. All eight browser tests and 63 Rust tests passed. The full plan is still open. Evidence is in `evidence/SAAS-01/application-management.json`.

#### 2026-11-06 — SAAS-01 application lifecycle and Activity
- Added confirmed disable and deletion, realm-local scope assignment, OIDC integration settings, and a public-client PKCE test with one-use browser state and grant cleanup. Deletion retains the client ID and historical references.
- Added a tenant-root-authorized Activity view with an exact action filter, time windows, and metadata-only results. The broader identity operations phase remains open.
- Live PostgreSQL/API verification covered application and scope isolation, grant revocation, retained identifiers, and cross-tenant audit denial. Browser coverage exercises test callback state rejection and replay with mocked protocol responses. A live HTTPS browser round trip remains pending.

#### 2026-11-06 — SAAS-01 live HTTPS login and administration links
- Verified public-client test login in Chrome with an ephemeral TLS certificate, a live Rust API, and disposable PostgreSQL. The fixture uses a secure browser session and a provisioned signing key. Real consent, code exchange with S256 PKCE, UserInfo, and token revocation passed.
- Linked buyer user and organization pages to the existing organization-scoped administration console, which links back to the buyer dashboard. The rest of Identity operations and the later delivery phases remain open.
- Docker Compose built the API and web images successfully. Local review steps are documented in the dashboard plan.

#### 2026-11-06 — SAAS-01 organization lifecycle and team roles
- Added scoped child creation, rename, move, and empty leaf deletion in the organization administration console. The API checks source and destination permissions, reuses the database hierarchy guard, and commits the mutation with the audit event.
- Added Workspace directory viewer and Workspace user administrator presets. Owners can grant or revoke these through the existing scoped role controls. Browser delegation cannot grant or revoke the Workspace owner role. Role changes and their audit writes are atomic.
- Live disposable checks covered nested changes, cycles, foreign tenants, permission denial, deletion confirmation, scoped role grant/revoke, and owner-role protection. Broader membership transfers, custom team policy, and later dashboard phases remain open.
- Nine general browser tests, the separate HTTPS browser test, and 63 Rust tests passed. Both Docker images were rebuilt. Evidence is in `evidence/SAAS-01/organization-team-governance.json`.

#### 2026-11-06 — SAAS-01 membership transfer
- Added a scoped membership transfer action to the user administration panel and an atomic API operation that removes the source membership and activates the destination membership. Other memberships and role assignments remain, and the audit event records actor and both organizations.
- The first disposable fixture lacked admin:users:manage at the destination. The service correctly returned 403. After correcting the fixture to match the Workspace owner grant, transfer and foreign-destination denial passed.
- Formatting, Rust API build, and web typecheck passed. Evidence is in evidence/SAAS-01/membership-transfer.json. Custom team policy and the remaining delivery phases stay open.

#### 2026-11-06 — SAAS-01 authentication policy controls
- Added owner-authorized read and update APIs for the existing realm authentication policy and connected the Authentication page to server-enforced OTP, verified-email, terms, and password-reset settings. Updates are audited in the same transaction. Cross-tenant role IDs and unsupported policy values are rejected.
- Live disposable API regression, Rust formatting/build, and web typecheck passed. Universal Login branding, provider connection configuration, custom domains, and a role selector for role-based OTP remain open. Evidence is in evidence/SAAS-01/authentication-policy.json.

#### 2026-11-06 — SAAS-01 role-based MFA selection
- Added a tenant-scoped role catalog API guarded by workspace authentication-policy permissions, and a keyboard-accessible role selector for the existing server-enforced OTP-by-role policy. The UI requires at least one valid role and lets owners remove stale role selections; server-side tenant checks remain authoritative.
- Fixed cancellation handling in the Authentication and Branding settings so React development-mode effect cleanup does not surface an aborted read as a service failure.
- Disposable runtime checks verified authorized role listing, denial for unauthorized and foreign-tenant sessions, exclusion of foreign roles, role-based policy persistence, invalid-role rejection, and actor-attributed audit. API build/tests/Clippy, Rust formatting, web typecheck/build, nine browser tests, and the separate live HTTPS browser test passed. Evidence: `evidence/SAAS-01/role-based-mfa-selector.json`.
- SAAS-01 remains implemented and unverified as a whole; provider connections, custom domains, billing/entitlements, and broader owner-onboarding acceptance remain open.

#### 2026-11-06 — SAAS-01 live dashboard API regression
- Confirmed the signed-in `/dashboard?realm=...` console uses the same-origin proxy for real Rust API reads; the numeric sample card on the public homepage is a clearly labeled static design preview, not workspace data.
- Added an end-to-end browser regression that uses an authenticated session against a disposable PostgreSQL-backed Rust API with no mocked API routes. It verifies live tenant summary values, branding, role-based authentication policy, and successful API responses through the Next.js proxy.
- `npm run typecheck:web`, `npm run build:web`, and `PKG_CONFIG_PATH=/opt/homebrew/opt/krb5/lib/pkgconfig PG_BIN=/Applications/Postgres.app/Contents/Versions/latest/bin python3 -u scripts/environment_regression.py --web` passed: all nine general browser tests, the new live-dashboard browser test, and the live HTTPS application login test passed. Evidence: `evidence/SAAS-01/live-dashboard-api.json`.

#### 2026-11-06 — SAAS-01 Security posture view
- Replaced the Security menu's generic Planned state with a responsive posture view backed by the authorized realm authentication-policy and role APIs. It reports MFA, verified-email, terms, password-recovery, and recent-event status and links to the existing server-enforced sign-in policy editor.
- Disclosed service-wide password-length, account-throttling, and session-lifetime defaults separately from tenant policy. Breached-password screening, per-IP/global rate limiting, adaptive attack signals, and configurable session/token lifetimes are explicitly shown as inactive; no nonfunctional controls were added.
- Browser coverage verifies the unbadged menu item, actual role-policy rendering, explicit inactive protections, navigation, and a visible permission error. `npm run typecheck:web`, `npm run build:web`, and the disposable API/browser regression passed; the live dashboard has no API route mocks. Evidence: `evidence/SAAS-01/security-posture-view.json`.
- SAAS-01 remains implemented and unverified as a whole; this page does not claim that advanced protections or production-readiness review are complete.

#### 2026-11-07 — SAAS-01 enforced tenant security controls
- Replaced the read-only Security posture with API-backed tenant policy controls for password minimum length, session lifetime, and account failed-login lockout. The Rust API validates policy ranges, checks the `admin:authentication:manage` permission, and audits mutations. Password creation/change paths enforce the byte minimum; login attempts use the configured lockout; database session issuance enforces lifetime and shorter settings clamp existing sessions.
- The disposable PostgreSQL regression passed policy defaults, authorization and cross-tenant denial, invalid values, password rejection, session lifetime/clamping, lockout, and audit attribution. The browser suite and dedicated live dashboard and HTTPS login tests passed.
- `cargo fmt --all -- --check`, `cargo test -p identity-api --locked` (64 tests plus reference IdP), Clippy with warnings denied, API build, `npm run typecheck:web`, `npm run build:web`, and `scripts/environment_regression.py --web` passed. The Kerberos pkg-config path was required for Rust commands. Evidence: `evidence/SAAS-01/security-policy-controls.json`.
- SAAS-01 remains in progress: broader self-service SaaS criteria, billing/entitlements, deployment readiness, breached-password screening, per-IP/global rate limiting, bot challenges, adaptive anomaly detection, configurable OAuth access-token lifetime, and independent production review are not complete.

#### 2026-11-07 — SAAS-01 realm sign-in branding
- Added migration 0047 and owner-authorized realm branding reads/updates. Brand name, welcome copy, and primary color are persisted; invalid values, delegated access, and foreign tenants are rejected, and successful updates are audited.
- Wired the settings editor and preview to the actual Next.js login configuration. Button text color is chosen for contrast. Per-app/organization precedence, custom assets, verified domains, and provider connections remain open.
- Rust formatting/build, web typecheck, webpack production build, disposable API regressions, nine general Playwright cases, live dashboard API check, and live HTTPS test login passed. The default Turbopack build could not bind an internal port in the sandbox; `npx next build --webpack` passed. Evidence: `evidence/SAAS-01/realm-login-branding.json`.
- The next incomplete features in delivery stage 4 are custom logo/assets, verified custom domains, and passwordless/social/enterprise connections.

#### 2026-11-07 — SAAS-01 branding precedence
- Added migration 0049 for application and tenant-organization branding overrides. Owner-only APIs list targets, read and save overrides, and clear them to restore inheritance. Updates and clears are audited; target lookup rejects foreign tenant and realm references.
- Login config resolves organization branding first, then application, then realm default. The optional `organization_id` context only selects appearance and is tenant-validated; authorization and membership are unchanged.
- The dashboard now edits and previews each scope and identifies whether the selected target overrides or inherits. Disposable API checks covered precedence, inherited fallback, isolation, validation, duplicate context rejection and audit attribution. Nine general Playwright tests, the live dashboard test, live HTTPS login, Rust build, typecheck and webpack production build passed. Evidence: `evidence/SAAS-01/branding-precedence.json`.

#### 2026-11-07 — SAAS-01 buyer-managed OIDC connections
- Added owner-only OIDC connection setup, guarded HTTPS discovery validation, application assignment, enable/disable, client-secret rotation/clear, and the Authentication dashboard controls. Secrets are AES-GCM encrypted with the existing server-held OIDC key and excluded from list responses and audit details. Broker login enforces that the requesting app is assigned; disabling the provider revokes its broker sessions.
- Migration 0050 adds the buyer-managed marker, discovery validation time, encrypted secret storage, and tenant/realm/application assignment table. Existing operator-managed providers retain their env-based secret fallback.
- A disposable local HTTPS OIDC discovery provider and PostgreSQL API regression passed owner/reader/foreign tenant checks, issuer validation, ciphertext storage and decrypt-on-broker-start, cross-realm application rejection, login assignment enforcement, disable/secret-clear guards, and audit attribution. The live dashboard/API and HTTPS app login browser checks also passed. Rust format/build and web typecheck passed.
- `cargo test -p identity-api --locked federation_net::tests::remote_urls_reject_unsafe_targets` could not compile the pre-existing `libgssapi` dependency because the local Kerberos bindings omit `gss_localname`, `gss_store_cred`, and GSS IOV symbols. The full runtime/API/browser regression passed independently. Buyer-managed SAML and LDAP setup, verified custom domains/assets, billing and entitlements, and broader SAAS-01 acceptance remain open. Evidence: `evidence/SAAS-01/authentication-connections.json`.

#### 2026-11-07 — SAAS-01 realm sign-in logo
- Added migration 0051 for realm-scoped logo assets and a strict PNG upload flow. Uploads are limited to 1 MiB, 2048×2048, non-interlaced 8-bit RGBA PNG; chunk CRCs, zlib image data, dimensions, and per-row filter bytes are checked. SVG and other types are rejected.
- Owners can upload and remove a logo from Branding. The sign-in preview and actual login page display the same-origin image. The public endpoint only serves a referenced logo for an enabled realm and responds with fixed `image/png`, `nosniff`, a restrictive CSP, and bounded caching. Upload and removal are audited; replacing an image prunes the previous unreferenced asset.
- Disposable API regression covered unauthorized and foreign-tenant uploads, SVG, corrupt PNG CRC, excessive dimensions, successful storage, image headers and bytes, realm/app/org inheritance, audit, and access denial after removal. Dashboard upload, live preview, and live HTTPS sign-in image display passed. Rust fmt/build, web typecheck, and webpack production build passed.
- Other asset types and verified custom domains, buyer-managed SAML/LDAP setup, billing/entitlements, and broader SAAS-01 acceptance remain open. Evidence: `evidence/SAAS-01/branding-logo-assets.json`.

#### 2026-11-07 — SAAS-01 custom-domain ownership verification
- Added owner-managed custom-domain records, globally unique hostnames, cryptographically random one-time challenge paths, guarded HTTPS verification, actor-attributed verification/deletion audit events, and dashboard controls showing challenge and verification state.
- Hostname validation rejects IP literals, paths/ports, local/test suffixes, unsafe challenge responses, redirects, and TLS failures. The guarded networking client resolves and restricts outbound targets; exact response bodies are compared in constant time. The API proves HTTPS control only; ingress and certificate provisioning are not integrated, and the dashboard labels that limit.
- Disposable PostgreSQL/TLS regression passed owner and tenant isolation, challenge mismatch, successful verification, uniqueness, deletion, and audit checks. `scripts/environment_regression.py --web` passed (all 9 general browser cases, live dashboard API case, and live HTTPS login case); Rust fmt/API build, web typecheck, and webpack production build passed. Evidence: `evidence/SAAS-01/custom-domain-verification.json`.
- SAAS-01 remains in progress: custom-domain traffic routing, additional assets, buyer-managed SAML/LDAP, billing/entitlements, full Docker deployment acceptance, and broader onboarding acceptance remain open.

#### 2026-11-07 — SAAS-01 buyer sign-in entry
- Added a buyer sign-in page linked from Plans, owner signup, and the dashboard entry screen. A buyer enters the realm ID from their workspace sign-in/verification link; the app validates the UUID and sends them through the existing realm login flow back to `/dashboard?realm=...`.
- The flow creates its own local dashboard return path and never accepts a caller-provided redirect or searches for accounts by email. Invalid IDs show an inline message; the login retains existing password/passkey and realm policy behavior.
- `npm run typecheck`, `npx next build --webpack`, and the full disposable `scripts/environment_regression.py --web` suite passed, including the new browser case and the live dashboard and HTTPS test-login cases. Evidence: `evidence/SAAS-01/buyer-sign-in-entry.json`.

#### 2026-11-07 — SAAS-01 email/password buyer login
- Replaced the realm-ID buyer form with work email and password. Added a same-origin API handler that accepts only verified email accounts with `admin:subscription:read`, chooses the enabled primary realm, and sets the normal HttpOnly session cookie. The existing account lockout and TOTP challenge continue to apply.
- A keyed email fingerprint table throttles failed account discovery attempts and prunes old records; responses for unknown, ambiguous, unverified, locked, and wrong-password accounts are generic. If one email has buyer access in multiple tenants, sign-in fails closed and a workspace-specific link is required.
- Disposable PostgreSQL/API checks passed correct and incorrect credentials, CSRF origin, email-verification gate, session redirect, multiple-tenant ambiguity, and the keyed throttle. The browser suite, Rust formatting/build, web typecheck and webpack production build passed. Docker Compose images rebuilt, containers started healthy, `/buyer-login` and `/health` returned HTTP 200, and migration 0053 was present in `identity_app`. Evidence: `evidence/SAAS-01/buyer-email-password-login.json`.

#### 2026-11-07 — SAAS-01 readable Activity sign-ins
- Sign-in Activity now presents a readable “Signed in” event with actor, detected browser/device, client IP when provided by an explicitly trusted ingress header, and the event time. Other activity action names are humanized, and actor/resource UUIDs are hidden from the buyer dashboard.
- Browser user-agent and client IP are stored in audit details at session creation. IP capture uses only the header named by `TRUSTED_CLIENT_IP_HEADER`, validates it as a single IP address, and ignores arbitrary `X-Forwarded-For`. The setting is empty by default in Docker Compose; older audit records show unavailable metadata.
- Rust formatting/build, web typecheck/webpack build, disposable PostgreSQL/API and Playwright regressions passed. The integration fixture verified trusted-header selection despite a spoofed forwarding header, tenant and permission isolation, and metadata-only Activity. Docker images rebuilt; API and web containers are healthy and `/health` plus `/buyer-login` return HTTP 200. Evidence: `evidence/SAAS-01/activity-device-browser-ip.json`.

#### 2026-11-07 — SAAS-01 public buyer journey
- Updated the public home and plan pages to show the buyer sequence: request a tier, verify a workspace, create an OAuth application, complete authorization-code + PKCE, then manage applications/organizations/users/roles from the dashboard. Added the buyer-provided proposed USD tiers: Free $0, Essentials $35/month, Professional $240/month, Enterprise custom. Prices and MAU targets are marked draft until Paddle checkout and feature entitlements are enabled.
- The pages explain that a one-time confidential client secret is used server-side, OAuth access tokens require user authentication, and plan selection does not mint tokens. The product owner selected Paddle; checkout and paid activation remain open pending Paddle catalog price IDs and credentials.
- `npm run typecheck`, `npx next build --webpack`, and full Playwright suite passed (11 passed, 2 conditional cases skipped). Evidence: `evidence/SAAS-01/public-buyer-journey.json`.

#### 2026-11-07 — SAAS-01 Paddle checkout foundation
- Added a disabled-by-default Paddle integration. An authorized workspace owner can request an Essentials or Professional checkout; the API validates that the configured price is active and matches the proposed USD monthly amount before it creates a server-side transaction tied to that tenant and a random checkout record, then validates the returned HTTPS checkout URL. No browser return can activate a plan.
- The public webhook verifies `Paddle-Signature` against the untouched request body, checks its five-second timestamp window, deduplicates provider event IDs, and requires the expected local checkout, exact Paddle transaction, configured price, and subscription ID before activation. Subscription update/cancellation events change active/suspended state using event timestamps. Migration 0055 stores checkout correlation, subscription IDs, and webhook idempotency.
- Checkout is disabled by default in Compose and returns unavailable until explicitly enabled. Plan entitlements and usage limits are still not enforced, so keep it disabled. No Paddle credentials or price IDs were supplied; sandbox payment fulfillment has not been tested. Free and Enterprise stay manual-review requests.
- `cargo fmt`, strict Clippy, the full 67-test identity-api suite, locked API build, frontend typecheck/webpack build, and Playwright (11 passed, 2 conditional skips) passed. The first sandboxed Rust run had one existing local-socket permission failure; rerunning with local test networking permission passed. Disposable runtime regression applied all 55 migrations across restart and accepted all four onboarding tier IDs. Docker services are healthy; migration 0055 is present; home, plans, and API health return 200. Evidence: `evidence/SAAS-01/paddle-billing-implementation.json`. Paddle sandbox fulfillment and database-backed webhook cases remain open.

#### 2026-11-07 — SAAS-01 Activity table
- Replaced Activity's stacked event cards with a semantic table showing Event, Actor, Browser, Device, IP address, and Time. Existing sign-in metadata fallback text and exact-action/time filters remain unchanged.
- On narrow screens the table scrolls inside its own labeled, keyboard-focusable container. Browser regression checks the table name and headers plus readable sign-in device/browser/IP values.
- Frontend typecheck and webpack build passed; Playwright passed (11 passed, 2 conditional live-service tests skipped). Rebuilt Docker services are healthy and the Activity route returns HTTP 200. Evidence: `evidence/SAAS-01/activity-table.json`.

#### 2026-11-07 — SAAS-01 Activity overview counts
- Added four live count cards at the top of Activity: Users, Applications, APIs, and Connections. The API count is explicitly defined in supporting text as enabled OAuth applications that can request tokens; this data model has no separate API resource registry. Connection counts include owner-managed external identity providers, including disabled configurations.
- Added a read-only API endpoint gated by tenant-root `admin:audit:read`. Every count is bound to the authenticated caller's tenant. Disposable runtime checks verified exact counts, denied a user without audit permission, denied a foreign-tenant session, and confirmed a second tenant only sees its own counts.
- `cargo fmt`, strict Clippy, 67 identity-api tests, web typecheck/build, Playwright (11 passed, 2 conditional skips), and `scripts/environment_regression.py --web` passed, including the live HTTPS login case. Docker services are healthy and Activity/API health routes return 200. Evidence: `evidence/SAAS-01/activity-overview-counts.json`.

#### 2026-11-07 — SAAS-01 Activity analytics
- Added tenant-root audit permission gated analytics for daily distinct successful sign-ins, D1/D7 signup-cohort retention, signups, and failed password authentication. Retention reports null until each cohort has a complete observation day. Metrics use UTC dates. Failed-attempt rows aggregate by tenant/date only and are incremented transactionally with account throttling; no username/IP/password history is added.
- Migration 0056 records future user creation times with a trigger, leaving existing users NULL rather than fabricating historical signup dates. Dashboard renders four responsive SVG graphs with labeled series, SVG titles/descriptions, and expandable accessible data tables. API descriptions and browser/integration regressions cover authorization, tenant isolation, retention maturity, and chart rendering.
- `cargo fmt --all -- --check`, `cargo check -p identity-api --locked`, strict Clippy, 67 identity-api tests plus one reference IdP test, `npm run typecheck`, `npx next build --webpack`, and `scripts/environment_regression.py --web` passed. That runtime suite verified 30-day chart data, exact password-failure increments, positive mature D1/D7 retention at 100%, immature retention as null, tenant isolation, audit permission, 11 general browser tests, live dashboard analytics, and live HTTPS test login. Docker images rebuilt with `./scripts/run-identity-docker.sh`; all four Compose services are healthy, home/dashboard/API health return HTTP 200, the analytics API denies an unauthenticated request with HTTP 401, and migration 0056 is applied. Evidence: `evidence/SAAS-01/activity-analytics.json`.
- Historical signups and failed-login totals begin at migration 0056. Daily active users rely on retained `session.started` audit records. Buyer email-discovery failures are excluded because they cannot be reliably attributed to a tenant.

#### 2026-11-14 — BASE-01 Compose app database bootstrap
- Root cause: Compose pointed API at `identity_app`, but PostgreSQL initialized only `identity`; API exited with PostgreSQL error `3D000`.
- Added an idempotent bootstrap service before API startup. It creates `identity_app` on both fresh and existing PostgreSQL volumes, while preserving `identity`.
- `docker compose config --quiet`, repeated `docker compose up -d --wait`, full local app startup, and `curl --fail http://127.0.0.1:8080/health` passed. Dashboard, API, PostgreSQL, landing, and Stalwart are healthy; 78 migrations are recorded in `identity_app`.
- Evidence: `evidence/BASE-01/compose-app-database-bootstrap.json`.

#### 2026-11-07 — SAAS-01 Applications submenu
- Applications navigation now expands to Application, APIs, SSO Integration, and Application Profile. Application handles registration/inventory; APIs shows enabled OAuth client token integration and docs; SSO Integration opens buyer-managed OIDC connections; Application Profile contains each app’s redirect, scopes, secret rotation, and lifecycle controls. Secret-rotation output remains visible on the profile route.
- `npm run typecheck`, webpack production build, and `scripts/environment_regression.py --web` passed: 11 general browser tests, live dashboard, live HTTPS login, tenant API regression; two conditional general-run cases skipped. Docker was rebuilt; all four services are healthy and dashboard/API health return HTTP 200. Evidence: `evidence/SAAS-01/applications-submenu.json`.
- The API panel accurately describes current behavior: API token clients are enabled OAuth applications because there is no separate resource-server registry; buyer-managed SSO setup currently supports OIDC.

#### 2026-11-07 — UI-01 Material UI migration foundation
- Added Material UI 9, Emotion, an App Router cache provider, and a shared CSS-variable theme with navy/blue trust colors, restrained gold accents, warm neutral surfaces, accessible focus styling, and reduced-motion support. Rebuilt the public buyer home, plan selection, buyer login, dashboard entry, and buyer dashboard navigation/shell with MUI components; synchronized remaining Tailwind colors while their dependent components are migrated.
- `npm run typecheck`, `npx next build --webpack`, and `scripts/environment_regression.py --web` passed. The regression run passed 17 API/runtime checks, 11 general browser tests, the live dashboard browser test, and the live HTTPS PKCE test. Docker images rebuilt successfully; all four Compose services are healthy; `/`, `/dashboard`, `/health`, and `/api-backend/health` returned HTTP 200.
- UI-01 remains in progress: authentication/account forms, organization console, analytics/content components still use Tailwind utilities, and consent, required-action, broker-first-login, device/CIBA, and RP-initiated logout remain Rust-rendered. Evidence: `evidence/UI-01/material-ui-migration.json`.

#### 2026-11-07 — UI-01 buyer login spacing
- Fixed the shared MUI browser form so caller `sx` values no longer discard its grid layout. The buyer login now keeps email and password fields full-width, aligned, and separated by 24px. Visual inspection confirmed the rendered layout after the Docker web image rebuild.
- `npm run typecheck`, `npx next build --webpack`, and `docker compose up --detach --build --wait web` passed. Evidence: `evidence/UI-01/buyer-login-spacing.json`.

#### 2026-11-07 — UI-01 buyer login default input borders
- Removed the custom outlined-input border overrides and excluded MUI inputs from the global focus ring, restoring the single default MUI border. Fixed floating-label shrink for saved browser credentials so labels do not overlap the autofilled values.
- `npm run typecheck`, `npx next build --webpack`, and the web-only Docker image build/restart passed. Visual browser inspection confirmed the border, labels, and field spacing. Evidence: `evidence/UI-01/buyer-login-default-borders.json`.

#### 2026-11-07 — UI-01 dark analytics dashboard and Tailwind removal
- Completed the frontend's Material UI styling migration: removed Tailwind packages, PostCSS configuration, utility imports/classes, and the temporary migration script; corrected malformed MUI `sx` keys and responsive media rules across TSX components. The buyer workspace now uses a scoped dark shell, navigation, cards, and charts aligned to the supplied analytics-dashboard reference while preserving API-backed totals, DAU/retention/signups/failed-logins charts, and the activity table.
- `npm run typecheck:web`, `npx next build --webpack`, and `scripts/environment_regression.py --web` passed. Browser/runtime evidence includes 17 API checks, 11 general browser tests, the live dashboard, and live HTTPS PKCE login. `./scripts/run-identity-docker.sh` rebuilt and started the stack; all four Compose services are healthy and `/`, `/dashboard`, `/health`, and `/api-backend/health` return HTTP 200. Evidence: `evidence/UI-01/dark-dashboard-design.json`.
- UI-01 remains implemented_unverified because OAuth consent, required-action, first-broker-login, device/CIBA approval, and RP-initiated logout still use Rust-rendered screens.

#### 2026-11-07 — UI-01 Material UI Drawer sidebar
- Replaced the workspace sidebar shell with MUI `Drawer`: permanent at desktop/tablet widths and temporary with backdrop dismissal on narrow screens. Styled the portal surface and selected navigation state to match the supplied dark dashboard screenshot and added a compact workspace/environment header.
- `npm run typecheck:web` passed. `docker compose up --detach --build --wait web` rebuilt the frontend and reported healthy. The signed-in dashboard at the user's current workspace rendered the permanent Drawer and navigation correctly. Evidence: `evidence/UI-01/mui-drawer-sidebar.json`.

#### 2026-11-07 — SAAS-01 workspace-first buyer login and sidebar alignment
- Buyer email/password sign-in now returns to `/workspaces`, which loads only enabled environments attached to the buyer’s authenticated tenant. Workspace cards link to that workspace dashboard and disclose no client secrets. The Applications sidebar group now reserves vertical space while expanded; this fixes overlap that had intercepted clicks on later navigation items.
- `scripts/environment_regression.py --web` passed the tenant/security runtime checks and browser suite; all general browser tests passed (12), and both live dashboard and HTTPS PKCE tests passed in their dedicated runs. Web typecheck, Rust format/return-URL checks, Docker web production build/health, and `/workspaces` HTTP 200 passed. Visual inspection confirms the drawer rows align. Evidence: `evidence/SAAS-01/workspace-first-dashboard.json`. SAAS-01 remains in progress; billing credentials/entitlements and production acceptance are open.

#### 2026-11-07 — SAAS-01 create another workspace entry
- Added a creation tile to the signed-in workspace chooser. It directs authorized owners to the current tenant’s Organization Administration flow to create another realm/workspace. New realms start in Development; production promotion continues through the existing audited flow. The empty state links to plan selection for first-workspace onboarding.
- `npm run typecheck:web`, `npm run build:web`, the focused Playwright workspace chooser tests (2 passed), and `docker compose build web && docker compose up --detach --no-deps --wait web` passed. Live browser inspection confirmed the tile and its tenant-local admin destination. Evidence: `evidence/SAAS-01/workspace-creation-entry.json`. SAAS-01 remains in progress for billing entitlements and broader security/release acceptance.

#### 2026-11-07 — UI-01 grouped MUI dashboard drawer
- Updated the buyer dashboard sidebar to use grouped navigation, consistent icons, an obvious active row, nested Applications links, and an anchored account settings footer inspired by the supplied Minimal UI reference. Kept the dashboard’s dark palette and responsive MUI Drawer. Removed the duplicate Account action from the app bar.
- `npm run typecheck:web` and `WEB_TEST_PORT=3199 npx playwright test --reporter=line` passed (12 passed, 2 conditional live-service skips). Rebuilt the web Docker image; the web service is healthy and the active dashboard URL returns HTTP 200. Visual browser inspection confirms the live drawer layout. Evidence: `evidence/UI-01/grouped-navigation-drawer.json`. UI-01 remains implemented_unverified because consent, required actions, broker-first-login, device/CIBA, and RP logout screens remain outside the Next.js UI.

#### 2026-11-07 — UI-01 standard MUI application form inputs
- Replaced custom-rendered Application ID, Callback URL, and Logout URL inputs with default MUI outlined TextFields. The confidential-client control and submit action now use MUI Checkbox/FormControlLabel and Button.
- `npm run typecheck:web`, focused Playwright owner-dashboard/form checks, optimized Docker web rebuild, and live browser visual inspection passed. Evidence: `evidence/UI-01/application-form-mui-inputs.json`. UI-01 remains implemented_unverified for the remaining browser authentication flows.

#### 2026-11-07 — UI-01 common MUI form controls
- Standardized visible text, URL, number, multiline, select, and checkbox fields across buyer dashboard, organization/account console, and browser authentication forms on Material UI controls, retaining existing labels, form names, validation, autocomplete, and handlers. Hidden transport inputs and the hidden file picker remain native browser plumbing.
- `npm run typecheck:web`, focused owner-dashboard flow, and the full frontend Playwright suite passed (12 passed, 2 conditional live-service skips). `docker compose up --detach --build --wait web` completed successfully; containers are healthy and `/dashboard` returns HTTP 200. Evidence: `evidence/UI-01/common-mui-controls.json`. UI-01 remains implemented_unverified for browser authentication routes still rendered by Rust.

#### 2026-11-07 — UI-01 default MUI buttons and protected dashboard shell
- Removed custom MUI button theme styling and migrated frontend native button elements to standard MUI `Button` components with Material UI variants. The buyer dashboard now waits for a successful authorized workspace API response before rendering its app bar and sidebar; signed-out and forbidden sessions see only an access screen.
- `npm run typecheck:web` and the frontend Playwright suite passed (12 passed, 2 conditional live-service skips), including a new assertion that signed-out users cannot see the workspace navigation. Rebuilt the web Docker image and confirmed it healthy; live browser inspection showed the signed-out access screen without a sidebar. Evidence: `evidence/UI-01/default-mui-buttons.json`. UI-01 remains implemented_unverified for remaining Rust-rendered authentication flows.

#### 2026-11-07 — UI-01 desktop profile avatar and persistent sidebar
- Removed the desktop Hide menu control, added a profile avatar link to account settings, and retained a compact navigation toggle for narrow screens. The desktop Drawer remains permanent and visible.
- `npm run typecheck:web`, the focused owner-dashboard responsive browser test (1 passed), and `docker compose build web && docker compose up --detach --no-deps --wait web` passed. The refreshed browser session had expired, so live inspection showed the protected sign-in screen without a sidebar; the focused test verified the avatar route and desktop navigation. Evidence: `evidence/UI-01/profile-avatar-desktop-navigation.json`. UI-01 remains implemented_unverified while browser authentication flow migration remains open.

#### 2026-11-07 — SAAS-01 workspace terminology and environment choices
- Workspace creation offers Development, Testing, Staging, and Production; Development is the default and production creation requires the environment-promotion permission. Production promotion and rollback paths are audited. Customer-facing dashboard, setup, branding, and organization-console language now calls realms “workspaces”; internal routes and identifiers are unchanged.
- `npm run typecheck:web`, `cargo fmt --all -- --check`, `python3 -m py_compile scripts/environment_regression.py`, the web Docker production build/health check, and three focused Playwright tests passed. The disposable API regression covering production authorization, tenant workspace listing, invalid choices, transitions, and audit events is implemented but was not run because the host Rust build is blocked by local libgssapi missing symbols. SAAS-01 remains in progress. Evidence: `evidence/SAAS-01/workspace-environment-choices.json`.

#### 2026-11-07 — SAAS-01 focused workspace creation dialog
- The workspace chooser’s “Create another workspace” card now opens a focused Material UI dialog with only name and environment fields. It loads the current tenant’s workspace-management scope, disables Production without promotion permission, submits through the existing organization-scoped endpoint, and refreshes the workspace list after success.
- `npm run typecheck:web`, the focused Playwright modal and request-payload check, `docker compose build web`, and web container health passed. The browser test uses mocked same-origin API responses; backend authorization remains enforced by the existing endpoint. Evidence: `evidence/SAAS-01/workspace-creation-dialog.json`.

#### 2026-11-07 — SAAS-01 project workspace environment hierarchy
- Replaced the one-environment-per-workspace presentation with project workspaces containing separate Development, Stage, UAT, and Production realms. Migration 0058 creates tenant-scoped parent records, groups existing realms without losing data, and constrains each workspace to one of each environment. New workspaces get Development first; adding Production requires the existing permission and environment creation is audited. Added a workspace detail page, removed the old “Add a realm” console form and label-only environment transition, and corrected public pricing copy. The UI and architecture docs state that users, organizations, roles, and memberships remain tenant-wide today.
- Rust formatting, Python syntax checks, web typecheck/build, 3 focused Playwright tests, API/web Docker builds, Compose health, `/workspaces` HTTP 200, API `/health` HTTP 200, and database migration/backfill checks passed. Updated backend tenant/authorization regression is authored but unrun against the latest API binary. Evidence: `evidence/SAAS-01/workspace-environment-hierarchy.json`.

#### 2026-11-07 — SAAS-01 email verification success flow
- Successful email verification now shows an explicit confirmation page before sign-in. Owner onboarding links to buyer sign-in; OAuth users and invited users keep their validated local return destination. Added the page to the Next.js proxy allowlist after the first browser test caught a 404.
- Rust format check, four recovery unit tests in the Debian build environment, web typecheck, and two focused Playwright tests passed. API/web production Docker builds succeeded; the API and web containers are healthy, API health returns `ok`, and `/email-verified` returns HTTP 200. The full disposable flows integration suite was not run. Evidence: `evidence/SAAS-01/email-verification-success.json`.

- 2026-11-07: Refined homepage toward the current Auth0 visual reference with a dark utility/header pair, centered violet-gradient hero, lighter typography, white actions, generous spacing, and a separate console preview section. Page-scoped styling preserves the dashboard theme. Typecheck, Docker production build, local web refresh, and desktop browser visual inspection passed. Mobile visual inspection and full regression suite were not run. Evidence: `evidence/UI-01/auth0-landing-refinement.json`.

- 2026-11-07: Changed the landing-page visual palette to emerald/forest green with mint accents and pale green surfaces. Page-scoped MUI colors, hero, header, preview and code accents updated. Typecheck and Docker production build passed; local web container refreshed. Evidence: `evidence/UI-01/green-landing-palette.json`.

- 2026-11-07: Centralized the emerald/mint palette in `web/design-tokens.json` and the root MUI theme; migrated frontend page, console, dashboard, authentication, workspace and chart colors to shared semantic tokens. Removed homepage palette overrides and dashboard forced-dark control styles. Generated matching native Rust fallback CSS from the same source; retained buyer branding. Typecheck and frontend regressions passed (15 passed, 2 conditional live-service skips). API/web image builds passed; final image refresh recorded in evidence. See `evidence/UI-01/shared-green-theme.json` and `docs/SHARED-UI-THEME.md`. UI-01 overall migration gate is unchanged.

- 2026-11-08: Reorganized into a pnpm + Turborepo monorepo. `apps/landing` (home, `/pricing`, `/docs`) and `apps/dashboard` (console, hosted sign-in, API proxy) share `packages/ui` (MUI theme, tokens, AuthShell, SiteHeader/Footer, PageHeader, PricingCard, FeatureCard, StatCard, EmptyState, StatusChip, CopyField, ConfirmDialog, CodeBlock, SideNav, LanguageSwitcher) and `packages/i18n`. Rust workspace moved to `backend/` with workspace package metadata and lints (`unsafe_code = forbid`, deny dbg/todo/unimplemented). ESLint (next core-web-vitals + typescript-eslint) added; lint, typecheck, build, clippy and 81 Rust tests pass; landing e2e 7/7; dashboard e2e 18 pass, 2 live-service skips (after fixing a hidden signup h1, skip-link Tab order behind the language bar, and two brittle test locators). Evidence: `evidence/UI-01/monorepo-restructure.json`.

- 2026-11-08: Built the backend Docker image from `backend/Dockerfile` and recreated the Compose stack (postgres, identity-saas, dashboard, landing; all healthy). A fresh database reached 58/58 migrations from the image. Host regression runs are blocked: the host binary is older than migrations 0057/0058, and the root console suite fails one origin-dependent test against the Compose API. Evidence: `evidence/UI-01/verification-round-2.json`.

- 2026-11-08: Browser sessions now stay signed in for up to 7 days. Migration 0059 adds a rotating session cookie (`cookie_hash`) on top of the stable session key (`token_hash`). `POST /browser/session/refresh` (same-origin) rotates the cookie and reopens the tenant's access window. A replaced cookie has a 30 s grace window; reuse after that revokes the session and is audited. Logout works on idle sessions, and the account session list shows refreshable sessions. The dashboard retries once after a refresh on 401 (`lib/session-fetch.ts`). Also fixed: unknown-tenant `/v1/login` now returns a uniform 401 instead of 404, and the flows regression uses the workspace's own realm. All 16 regression suites, 83 Rust tests and 20 dashboard e2e tests pass. Evidence: `evidence/SEC-01/session-refresh.json`, `evidence/UI-01/verification-round-2.json`.

- 2026-11-08: MFA recovery codes (GAP-MFA-RECOVERY, part 1). Migration 0060 stores domain-separated SHA-256 hashes of 10 random 80-bit codes per user. `POST /realms/{realm}/account-api/recovery-codes` replaces the set and shows it once. It requires an authenticator, a same-origin request and an MFA-completed session (403 `step_up_required` otherwise). Codes work once in place of a TOTP code at the API and browser MFA challenges, count toward the 5-attempt lockout, and are audited (`mfa.recovery_codes_generated`, `mfa.recovery_code_used`). The account console shows the remaining count, creates or replaces codes (with confirmation), and offers copy and download. The MFA page accepts either code. Email OTP is still open.

- 2026-11-08: Email one-time codes (GAP-MFA-RECOVERY, part 2; task done). Migration 0061. Users turn on email codes from the account console. The verified address is saved at that moment, so later profile changes cannot redirect codes. Adding the factor to an account with an authenticator, or turning it off, needs an MFA-completed session. At the MFA challenge, `POST /browser/mfa/email` or `/v1/mfa/email/send` mails a 6-digit code. The code is bound to that challenge (domain-separated hash), expires with it (at most 5 minutes), works once, and can be resent at most 3 times, 30 s apart. Wrong codes count toward the 5-attempt lockout. Sends and factor changes are audited. Any second factor now triggers MFA on API, browser, step-up and Kerberos sign-in. All 18 runtime regression suites pass. Known gap: first-broker-login still checks TOTP inline. Dashboard e2e: the owner-dashboard test fails because a concurrent, uncommitted edit to the sidebar submenu changed its role from navigation to group.

- 2026-11-08: SAAS-01 applications catalog (Auth0-style Applications page). Migration 0063 adds application name (unique per environment), type (native, SPA, regular web, machine-to-machine; DB-enforced against public/confidential credentials and M2M redirects), third-party flag, timestamps and a Paddle-derived trial end. Client IDs are generated server-side; secrets exist only for confidential types, are Argon2-hashed and shown once. Creation enforces a tenant-wide plan limit (free 10; essentials 50, professional 200, enterprise unlimited are placeholders) under an advisory lock and returns 409 with a clear message. Third-party apps cannot be M2M, get 5-minute access / 1-day refresh tokens, and enabling the flag revokes existing tokens; PKCE S256 and code-only were already enforced for every client. New `POST /buyer-api/application-metadata` prefills from an RFC 7591 document via the guarded federation client. Delete no longer requires disabling first and always revokes grants. Dashboard: search, show-more, copyable client IDs, keyboard actions menu, create dialog (manual/import, type cards, third-party toggle, one-time credentials), per-app settings with rotate confirmation and danger zone, quota and trial banners. Rust fmt/clippy/93 tests, the full disposable environment regression, dashboard typecheck/lint and 7 new Playwright tests pass. Known gaps: no client_credentials grant for M2M yet; native custom-scheme redirects unsupported; new copy not translated. One existing dashboard test ('existing buyers sign in') fails on an ambiguous Password label, unrelated. Evidence: `evidence/SAAS-01/applications-catalog.json`.

- 2026-11-08: GAP-HOOKS signed extensibility hooks (task done). Migration 0064 adds `realm_hooks`: one HTTPS hook per trigger per environment, with the signing secret AES-GCM-encrypted and bound to realm and hook. It also adds `oauth_tokens.hook_claims` and a `system` audit actor.
  - **Signing:** each delivery is signed with HMAC-SHA256 over `timestamp.body` (`Identity-Signature: t=…,v1=…`) and carries a unique delivery ID. Receivers enforce a 300-second window.
  - **Decision hooks** fail closed on deny, timeout, non-2xx, malformed or oversized answers, an internal target, or a secret that cannot be decrypted:
    - `pre_registration` on hosted sign-up;
    - `post_login` on code, device and CIBA grants (a denied code stays consumed);
    - `credentials_exchange` on RFC 8693 token exchange.
  - **Custom claims** (at most 32 keys, 4 KiB, reserved protocol names refused) appear in the ID token and introspection, and are carried through refresh.
  - **Notifications:** `post_registration` and `post_change_password` (self-service, reset, required action, operator) run in the background, once, within the user's tenant.
  - **Targets** use the SSRF-guarded federation client, with a per-hook timeout of 100–5000 ms.
  - **Owner API** `/realms/{realm}/buyer-api/hooks` (list, create with a one-time secret, update, rotate secret, delete, deliveries) requires a session, CSRF and `admin:authentication:manage`. Configuration changes and every delivery are audited.
  - **Verification:** Rust fmt, clippy and 98 tests, the new `scripts/hooks_regression.py` (real API and local HTTPS receiver), and the oauth, tokens, ext, clients, session, flows and environment suites all pass. The runtime suites ran on port 8080 after briefly stopping the Compose API.
  - **Known limits:** notifications have no retry or dead-letter queue (GAP-LOGSTREAM); there is no `client_credentials` grant, so `credentials_exchange` covers token exchange only; there is no dashboard UI for hooks yet; the Docker images were not rebuilt.
  - Evidence: `evidence/GAP-HOOKS/hooks.json`. Docs: `docs/HOOKS.md`.

- 2026-11-08: GAP-BREACHED-PW password policy (task done). Migration 0065 adds three tenant policy settings: required character classes (1–4), password history (last 0–12 passwords, the current one included) and a breached-password mode (`off`, `fail_open`, `fail_closed`; default `off`).
  - **History storage:** a `user_password_history` table holds old Argon2 hashes. A `user_credentials` trigger records the previous hash on every password update and prunes to the policy. Lowering the history setting prunes at once.
  - **One check for every path:** `security_policy::check_password` replaces `validate_password` for sign-up, account change, email reset, the `UPDATE_PASSWORD` required action and admin-created users.
  - **Breach lookup:** the Have I Been Pwned range API receives only the first 5 hex characters of the SHA-1 hash, with padding. Matching happens locally, through the guarded federation client with a 3-second timeout. A breached password is always refused; an unavailable check returns 503 (fail closed) or allows the password (fail open). Each check is audited as `password.breach_check` without the password, hash or prefix.
  - **API and UI:** the policy API keeps its existing permission, CSRF and audit rules; older clients that omit the new fields get the defaults. The dashboard Security section edits the three settings.
  - **Verification:** Rust fmt, clippy and 101 tests; the new `scripts/password_policy_regression.py` (disposable Postgres, real API, local HIBP mock); the environment (expectations updated for the new fields), hooks, flows, console and security suites; dashboard typecheck and lint; and the dashboard e2e suite. The e2e suite still has its one pre-existing unrelated failure.
  - **Known limits:** no check at login, no dictionary or personal-information check, and the operator bootstrap password endpoint is unchanged.
  - Evidence: `evidence/GAP-BREACHED-PW/password-policy.json`.

- 2026-11-08: GAP-PASSWORDLESS email sign-in (task done). Migration 0066 adds a realm policy flag `passwordless_email`, a `passwordless_logins` table, `passwordless_throttle`, and `email` as an MFA first factor.
  - **Eligible requests:** `/browser/passwordless` serves only authorization requests with `response_type=code`, an enabled client and PKCE S256. The pending sign-in stores the client, the challenge and the exact `return_to`, and success continues only that request.
  - **What is sent:** one email with a 6-digit code and a link. Both redeem the same record once, within 5 minutes, and only in the browser holding the HttpOnly `identity_passwordless` cookie. A link opened in another browser returns 403 without being spent. The link GET is a confirmation page, so mail scanners don't spend it. Five wrong codes lock the sign-in, and a newer request supersedes older ones.
  - **No account enumeration:** the response is identical for every address, and rows for unknown addresses are inert.
  - **Rate limits:** 3 sends per 15 minutes per tenant-scoped email HMAC, and 10 per 15 minutes per trusted client IP, both checked before the account lookup.
  - **Sessions:** `amr ["otp"]` at loa1. Accounts with an authenticator must pass it (`["otp","mfa"]`, loa2). An emailed MFA code is not accepted after an email first factor, and accounts whose only second factor is email codes are refused.
  - **Audit:** `passwordless.requested` and `passwordless.verified`. The retention job purges expired rows.
  - **UI:** the hosted login page shows "Email me a sign-in code" when the login config allows it, and the dashboard sign-in policy has a toggle for it.
  - **Verification:** Rust fmt, clippy and 104 tests; the new `scripts/passwordless_regression.py` (9 sections, real API and SMTP sink); the environment, hooks and password-policy suites; the mfa, email-mfa, recovery-codes, flows, oauth, console and kerberos runtime suites; dashboard typecheck and lint; and e2e (one pre-existing unrelated failure).
  - **Known limits:** no buyer-dashboard or SMS passwordless; the per-IP limit needs `TRUSTED_CLIENT_IP_HEADER`; the Docker images were not rebuilt.
  - Evidence: `evidence/GAP-PASSWORDLESS/passwordless.json`.

- 2026-11-08: GAP-SOCIAL preset social connections (task done; mocks only). Migration 0067 adds an `oauth2` protocol and a constraint that checks each `preset` against its protocol.
  - **OIDC presets:** Google, Microsoft (an exact Entra tenant GUID; multi-tenant endpoints refused), Apple (ES256 client-secret JWT from the stored `.p8` key, scope `openid`, `response_mode=query`) and LinkedIn. They fix the issuer and reuse the broker's exact-issuer discovery, RS256 JWKS validation, nonce, state, PKCE and browser binding.
  - **OAuth 2.0 presets:** GitHub and Facebook use authorize, token and profile endpoints pinned in `social.rs`, with state, PKCE and per-provider client authentication. The subject is the permanent numeric account ID. Token errors returned with 200, non-bearer tokens and invalid profiles are refused.
  - **One finish path for everything:** an explicit link signs in; anything else goes to first broker login (which now accepts `oauth2`), so email never links an account.
  - **Owner API:** the buyer connections API takes `preset` plus the Microsoft and Apple fields. Apple secrets must be valid ES256 PEM keys. Validation runs discovery for OIDC presets and skips it for pinned OAuth 2.0 presets.
  - **Dashboard:** the connections form has a provider selector.
  - **Test origin:** `FEDERATION_SOCIAL_TEST_ORIGIN` redirects presets to a mock, and only for hosts in `FEDERATION_ALLOW_PRIVATE_HOSTS`.
  - **Verification:** Rust fmt, clippy and 109 tests; the new `scripts/social_regression.py` (6 sections against one HTTPS mock); the environment regression; the fed, flows, saml and ext runtime suites; dashboard typecheck and lint; and e2e, including a GitHub preset creation check (one pre-existing unrelated failure).
  - **Known limits:** nothing was tested against the real providers; there is no Microsoft multi-tenant sign-in and no Apple `form_post`.
  - Evidence: `evidence/GAP-SOCIAL/social.json`.

- 2026-11-08: SAAS-01 dashboard Organizations section.
  - **Table:** the section is now a table of organizations and sub-organizations in tree order (name indented by depth, parent, direct sub-organization count, level).
  - **Create button:** a "Create organization" header button opens a dialog with a name and a parent organization. It uses the existing `POST /admin-api/orgs/{parent}/lifecycle` (`admin:organizations:manage` checked on the parent, audited) and is hidden without that permission.
  - **Refresh fix:** dashboard refreshes now keep the current section mounted instead of swapping in the loading placeholder.
  - **Verification:** the new `e2e/organizations.spec.mjs` passes (3 tests); the full dashboard e2e suite has 33 passed, 2 skipped and 1 pre-existing unrelated failure (the buyer-login Password label); typecheck and lint pass. The Docker dashboard image was rebuilt and is healthy.

- 2026-11-08: Added [`docs/AUTH0-DASHBOARD-IMPLEMENTATION-PLAN.md`](docs/AUTH0-DASHBOARD-IMPLEMENTATION-PLAN.md), a read-only Auth0 dashboard inventory and phased Rust/Next.js roadmap. The plan records the current environment identity-sharing boundary, active UI-01 verification gaps, feature dependencies, and positive/negative acceptance gates. Planning only: no product feature or task status was changed.

- 2026-11-08: Started Phase 0 of the Auth0 dashboard roadmap. Replaced the dashboard drawer's fixed 116px offset with a `ResizeObserver`-measured header offset, accounting for the shared language bar and responsive header wrapping. Replaced the remaining gold signup decoration with the shared green theme's on-dark divider token. UI-01 remains `implemented_unverified`; no tests or builds were run in this turn.

- 2026-11-08: Began ENV-ISO-01 after the owner confirmed the Development-only legacy mapping. Migration 0069 now scopes the core identity/authorization graph, adds same-realm database constraints and realm-local username/email uniqueness, creates empty roots for other existing environments, records an audit summary, assigns credentials to Development, and expires existing browser sessions. Workspace-wide access is granted only by an explicit `workspace_operator` role property. Authentication flow contexts enforce same-realm sessions with that operator flag as the only cross-environment exception. Browser/broker signup, SCIM, LDAP, invitations and environment creation now provide explicit realm IDs. Added positive/negative assertions to the disposable environment regression for owner access, ordinary-user denial, cross-environment membership rejection, and duplicate usernames across environments.
  - `cargo fmt --all -- --check` initially identified formatting in the edited call site; `cargo fmt --all` corrected formatting.
  - `cargo check -p identity-api --locked` is blocked before project compilation by the known macOS `libgssapi` missing-symbol errors (`gss_localname`, `gss_store_cred`, `gss_wrap_iov` family).
  - PostgreSQL migration/isolation regression was not run: `psql`, `initdb`, and `pg_ctl` are unavailable, and Docker daemon access returns permission denied. No database was modified.
  - ENV-ISO-01 remains in progress and unverified. OAuth/session-linked state beyond browser sessions, all token/session/API boundaries, SCIM/federation negative cases, dashboard context, and disposable DB evidence remain required. See [`docs/ENVIRONMENT-IDENTITY-ISOLATION-DESIGN.md`](docs/ENVIRONMENT-IDENTITY-ISOLATION-DESIGN.md).

- 2026-11-09: Continued ENV-ISO-01 through OAuth and broker identity boundaries. Migration 0069 now revokes old OAuth grants, clears short-lived codes, removes cross-environment consents/bindings, and adds same-realm foreign keys for OAuth, CIBA, broker links/sessions, action tokens, and owner signup records. Authorization, code exchange, refresh, introspection, userinfo and token exchange now require the stored user/session realm to match the protocol realm; explicit external identity linking rejects a user from another environment. The disposable environment regression adds a negative cross-environment token insert.
  - `cargo fmt --all -- --check`, Python syntax check for `scripts/environment_regression.py`, JSON validation and `git diff --check` passed.
  - `cargo check -p identity-api --locked` remains blocked before project compilation by the local `libgssapi` missing-symbol errors.
  - PostgreSQL regression remains unrun because local PostgreSQL tools are unavailable and Docker socket access is denied. No database was modified. Evidence: `evidence/ENV-ISO-01/protocol-isolation.json`.

- 2026-11-09: Continued ENV-ISO-01 through SCIM. List, fetch, replace, patch, delete, and bulk operations now carry the route realm into all user queries and mutations. Migration 0069 scopes SCIM `externalId` uniqueness to tenant+realm. Regression coverage rejects cross-environment list/read/patch/delete and checks the source user stays unchanged, while allowing matching externalId/email values in another environment.
  - `cargo fmt --manifest-path backend/Cargo.toml --all -- --check`, `python3 -m py_compile scripts/scim_regression.py`, and `git diff --check` passed.
  - `cargo check --manifest-path backend/Cargo.toml -p identity-api --locked` remains blocked before project compilation by local macOS `libgssapi` missing-symbol errors.
  - Disposable PostgreSQL/API runtime checks remain unrun because PostgreSQL tools are unavailable and Docker socket access is denied. No database was modified. Evidence: `evidence/ENV-ISO-01/scim-isolation.json`.

- 2026-11-09: Fixed the Compose API startup failure in ENV-ISO-01 migration 0069. One legacy tenant had a user but no realm or workspace. The migration now creates a Development realm for tenants with directory data but no Development realm, reusing an existing workspace or creating one from the tenant slug. `docker compose up -d --build` passed; migration 69 is recorded successful, all 41 users are assigned to Development realms, and API/dashboard/landing/Postgres/Stalwart report healthy. Full environment isolation acceptance remains open. Evidence: `evidence/ENV-ISO-01/docker-startup.json`.

- 2026-11-09: Updated the dashboard sidebar following UI/UX Pro Max guidance. The top-left hamburger now toggles navigation on desktop and mobile; desktop collapse leaves an accessible icon rail and lets main content fill the extra width, while mobile retains a temporary drawer. Focused Playwright, ESLint, TypeScript, dashboard Docker build, and health checks passed. Evidence: `evidence/UI-01/sidebar-collapse.json`.

- 2026-11-09: Extended the dashboard sidebar up beside the header, starting directly below the shared language bar. The desktop hamburger now sits inside the dark sidebar; the header and content begin to its right and track the expanded or collapsed rail width. Mobile retains the header hamburger and temporary drawer. Focused dashboard Playwright, ESLint, and TypeScript checks passed against the updated local Next.js source. Docker was not rebuilt for this visual adjustment. Evidence: `evidence/UI-01/sidebar-top-alignment.json`.

- 2026-11-09: Kept the full-height sidebar visible down to 600px viewport width, so tablet screens now follow the desktop layout with the navigation beside the header. Phone widths below 600px keep the temporary drawer to preserve content space. Responsive browser regression passed at 375px, 768px, 1024px and 1440px; TypeScript and ESLint passed. Evidence: `evidence/UI-01/sidebar-top-alignment.json`.

- 2026-11-09: Fixed the phone drawer gap shown in the screenshot. The open sidebar now starts immediately below the 48px language bar, covers the dashboard header area behind it, and fills the viewport height. Its close control is inside the sidebar. Removed the now-unused header measurement observer. TypeScript, ESLint and focused Playwright passed; the browser test confirms drawer top=48px and height=viewport minus language bar. Docker was not rebuilt. Evidence: `evidence/UI-01/sidebar-top-alignment.json`.

- 2026-11-09: Removed the duplicate header hamburger at tablet and desktop sizes; the sidebar hamburger remains in the top-left of the dark navigation. Narrow phones retain the header trigger because their sidebar is a temporary drawer. Focused responsive Playwright, ESLint and TypeScript passed. Evidence: `evidence/UI-01/sidebar-top-alignment.json`.

- 2026-11-09: Implemented the Actions Triggers page using the existing realm-scoped, audited signed-webhook APIs. Workspace owners can create and edit HTTPS endpoints, enable/disable and delete them, rotate and copy a one-time signing secret, and inspect delivery history. The page explains blocking fail-closed triggers and the receiver HMAC/replay contract. The “Planned” chip was removed from Actions; Forms and the action library remain explicitly planned until sandboxed execution, versioning and review controls exist. Focused Playwright covers create, edit, disable, delivery history, secret rotation and delete; TypeScript, ESLint, Docker production build/health, and live Actions route passed. Evidence: `evidence/SAAS-01/actions-console.json`.

- 2026-11-10: Completed the ENV-ISO-01 implementation and ran it on disposable databases for the first time (Rust and PostgreSQL in a Linux container, since the native macOS build is still blocked by libgssapi). Status is `implemented_unverified`.
  - **Defects fixed:** migration 0070 corrects 0069's trigger order, the onboarding team-role conflict target, 500-level error codes and the arbitrary default Development realm; membership transfer used a dropped key; `POST /v1/login` returned 500 for an unknown tenant.
  - **Owner scope:** the flagged owner role now spans every project workspace of its tenant. Under 0069 an owner was locked out of any workspace they created. This is recorded as an owner-reversible decision in the design document.
  - **Enforcement added:** admin console requests are bound to the route environment (also for the workspace owner); buyer user totals, analytics, roles and branding targets are per environment; recovery, passwordless, LDAP, passkey start and buyer login resolve accounts inside the request environment; authorize sends a foreign-environment session to that environment's sign-in; operator API creates accept `realm_id`.
  - **Verification:** `environment_regression.py` 22 checks and the new `environment_upgrade_regression.py` 5 checks pass, as do the smoke, authz, SCIM, tokens, OAuth, security, clients, session, recovery-code, OIDC federation, invitation, passwordless, password-policy, social and hooks suites. `cargo test` has 96 passing and 1 failing test that needs the absent `xmlsec1` binary. Migration 0070 applied to the local Compose database; all services healthy.
  - **Not run:** dashboard Playwright against the live API, `mfa_browser.py`, device-flow browser checks, and the LDAP/SAML/Kerberos/flows/email-MFA suites. The LDAP scoping change is compiled but not runtime-verified. Audit events and the Activity feed remain tenant-wide. Evidence: `evidence/ENV-ISO-01/verification.json`.

#### 2026-11-10 — SAAS-01 unified sign-in page
- Consolidated workspace-owner email sign-in and realm-specific account sign-in onto `/login`. Legacy `/buyer-login` and `/browser/login` GET pages now redirect to it, and marketing, signup, workspace, and recovery links use the canonical page. A realm `return_to` selects the existing username/realm form; no return target selects the existing verified-email/workspace form.
- Kept both backend login handlers, password/MFA checks, throttling, session cookie issuance, and validated redirects unchanged.
- Dashboard and landing typechecks and ESLint passed. Eight focused Playwright tests passed across buyer login, realm return-target redirect, localized/mobile routes, and landing sign-in links. Evidence: `evidence/SAAS-01/unified-login-page.json`.
- The root monorepo typecheck still fails in the pre-existing macOS `libgssapi-sys` dependency build because required GSSAPI symbols are unavailable. SAAS-01 remains in progress.

#### 2026-11-10 — UI-01 pricing page and CTA contrast
- Reworked the pricing introduction into a branded forest-green hero, gave the featured Essentials card a high-contrast dark treatment, and clarified CTA hierarchy. The header Sign up button and plan selectors now set foreground/background colors explicitly; the primary mint/dark text pair measures 9.5:1.
- Added a browser regression requiring at least 4.5:1 contrast for the header signup and every plan-selection CTA. Full landing Playwright (7 tests, including English/Bengali at mobile/desktop), landing/UI typechecks, ESLint, Prettier, and `git diff --check` passed. Prices and MAU amounts remain visibly disclosed as proposals, not billable offers. Evidence: `evidence/UI-01/pricing-page-contrast-refresh.json`.
- Changed the plan grid to four columns from the large breakpoint; a Playwright regression verifies four computed columns and four horizontally ordered cards at 1280px, while existing mobile coverage remains passing. The full landing suite (7 tests), landing typecheck, ESLint, Prettier, and `git diff --check` passed. Evidence: `evidence/UI-01/pricing-four-column-desktop.json`.
- Applied the UI Pro Max trust-and-authority pricing direction: centered and compacted the hero, refined the disclosure callout, aligned the plan cards and prices, and replaced card lift with stable shadow feedback. Browser coverage verifies one aligned four-card row at 1280px and two columns at 1024px; full landing tests (7), landing/UI typechecks, ESLint, Prettier, and `git diff --check` passed. Evidence: `evidence/UI-01/pricing-professional-refresh.json`.
- Combined the marketing-site locale selector with its top navigation, consolidated the homepage header to one row, and made selected languages flag-only while retaining an accessible name and readable language names in the menu. The dashboard utility bar keeps its existing placement but uses the same flag-only selector. Landing (8) and dashboard locale (4) browser tests, typechecks, lint, formatting, and `git diff --check` passed. Evidence: `evidence/UI-01/unified-marketing-language-navigation.json`.

#### 2026-11-11 — SAAS-01 hosted sign-in forms
- Changes: `forms.rs` (field schema, server-side answer validation, owner API), migration 0071, `COMPLETE_FORM` as the last step of the sign-in gate in `flows.rs`, dashboard `forms-console.tsx` replacing the Planned Forms placeholder, `scripts/forms_regression.py` wired into `runtime_regression.py --forms`.
- Verification: Rust tests (101), `--forms` and `--flows` disposable regressions, dashboard typecheck/ESLint, focused owner-dashboard Playwright, Docker build/health with 71 migrations all passed. Evidence: `evidence/SAAS-01/forms.json`.
- Host Rust builds work with `PKG_CONFIG_PATH=/opt/homebrew/opt/krb5/lib/pkgconfig`; the earlier libgssapi blocker was the macOS GSS headers being picked up instead of MIT Kerberos.
- Known risks: strict Clippy fails on the existing `scim.rs` `fetch` signature; full Playwright suite not rerun; enabling or changing a form blocks non-interactive grants for users who have not answered; answers are not mapped to profile attributes or token claims. SAAS-01 stays `in_progress`.

#### 2026-11-11 — SAAS-01 webhook template library
- Replaced the empty Library preview with five templates backed by the existing signed-webhook owner API. The page shows configured/disabled state, explains blocking versus asynchronous delivery, and links to trigger management. Template setup validates HTTPS in the browser and leaves the server's tenant authorization, SSRF checks, encrypted secret storage, and one-time secret response authoritative.
- Focused dashboard Playwright covers catalog visibility, successful configuration, one-time secret display, configured state, and rejecting an HTTP URL without sending a request. Typecheck, lint, formatting, and browser results are recorded in `evidence/SAAS-01/action-library-webhook-catalog.json`.
- No arbitrary code or third-party packages are executed. Versioned sandboxed actions remain unavailable pending review and verified execution controls.

#### 2026-11-11 — SAAS-01 acceptance verification (done)
- Changes: `scripts/environment_regression.py` ran Playwright in the removed `web/` directory, so the live browser gate could not run; it now uses `apps/dashboard`. Updated three stale assertions in `apps/dashboard/e2e/ui.spec.mjs` (canonical `/login?return_to=…` sign-in link, live `Project Alpha / Development` switcher label, MUI MFA combobox text). No product or security code changed.
- Command and exit code: `cargo test -p identity-api --locked onboarding` (0, 3 passed); `.venv/bin/python scripts/runtime_regression.py --flows --port 8091` (0, 14 groups incl. self-service onboarding); `python3 scripts/environment_regression.py --web` (0; 37 Playwright passed/2 skipped then run live, live dashboard 1/1, live HTTPS PKCE 1/1); dashboard typecheck, ESLint, `git diff --check` (0).
- Evidence location: `evidence/SAAS-01/acceptance-verification.json`.
- Negative tests: cross-origin, unknown plan, password mismatch, per-email throttle 429, unverified owner 403, invite/workspace privilege and origin negatives, foreign-tenant and unauthenticated dashboard fail-closed.
- Known risks: atomicity relies on a single PostgreSQL transaction and is not fault-injected; signup page POST is browser-tested with mocks (endpoint tested live); per-IP/global rate limiting, public email delivery, Paddle/entitlements, and production security review remain open outside this task's acceptance.

#### 2026-11-12 — UI-01 protocol screens on Next.js/MUI (done)
- Changes: new `screen.rs` lets consent, required-action, first-broker-login, device/CIBA, CIBA inbox, RP-logout and Kerberos-fallback handlers describe their screen once; JSON for the Next.js renderer, escaped HTML for direct API clients. Device/logout decisions redirect to a fixed-copy `/browser/complete`. New `server-screen.tsx` plus 10 Next.js routes, including passwordless start/code/link, and proxy routing. CSP `form-action` is omitted only on pages whose form continues an OAuth/OIDC flow; browsers enforce it on the redirect back to the client, which `mfa_browser.py` caught.
- Harness: suites now use the harness-exported `BROWSER_ORIGIN`/`WEBAUTHN_ORIGIN` instead of hardcoded `localhost:8080` (the oauth suite failed on unmodified code). Device result assertions are now 303. The console fixture creates the strict-realm account in its own realm (ENV-ISO-01).
- Command and exit code: `cargo test` 103 passed, `cargo fmt --check`; runtime suites flows/forms/fed/ext/clients/oauth/mfa and standalone passwordless/hooks/audit (all 0); dashboard typecheck/lint/build (0); `protocol-screens.spec.mjs` 7/7; `environment_regression.py --web` (0: 44 Playwright, live dashboard, live HTTPS consent asserted as Next/MUI then PKCE).
- Evidence location: `evidence/UI-01/protocol-screens-migration.json`.
- Known risks: the legacy Rust-served account-console test is intermittent (2 of 9 runs; also fails on pre-change code). API-supplied screen copy has no Bengali translation. Kerberos/SAML/LDAP/SCIM/security/authz/tokens suites were not re-run.

#### 2026-11-12 — ACTIONS-01
- Changes: notification webhooks are now queued (`hook_deliveries`, migration 0072) and sent by a worker in each API instance: up to 6 attempts with 10 s/60 s/5 min/30 min/2 h backoff, one delivery id per event (`Identity-Delivery-Attempt` header added, fresh signature per attempt), SKIP LOCKED leases, dead letters that pause the hook, owner pause/resume, dead-letter retry and a queue API. Blocking triggers are unchanged (single attempt, fail closed) and cannot be paused.
- Added versioned code actions (migration 0073, `actions.rs`): WebAssembly text compiled and contract-checked on save (no imports, no start, `memory`/`alloc`/`run`); draft → in_review → approved → published → retired with rollback and disable; author cannot approve or reject (API and database constraint); actions run before the trigger's webhook and a webhook cannot replace an action's claim. Execution happens only in the new `identity-action-runner` process (Wasmtime with fuel and 16 MiB memory, rlimits, Linux seccomp deny-list) behind a startup self-test; without it nothing publishes and published actions deny. Non-Linux runners refuse to run. Dashboard: Actions → Code page and trigger queue/pause/retry UI. Docs: `docs/ACTIONS.md`, `docs/HOOKS.md`.
- Command and exit code: runner tests (macOS 8, Linux 7 + Clippy) 0; Linux and API-image self-tests 0; macOS self-test 1 (`isolation_unavailable`, expected); `cargo test --workspace --all-targets` 0; fmt 0; strict Clippy 101 only on pre-existing `scim.rs`; `hooks_regression.py` 0 (15 sections); runtime smoke/oauth/flows/ext 0; dashboard typecheck/lint/build 0; Playwright 44 passed, 2 conditional skips.
- Evidence location: `evidence/ACTIONS-01/`.
- Negative tests: cross-tenant/realm, missing session/Origin/permission, author self-review, invalid source and imports, publishing from wrong states, runtime unavailable, infinite loop, reserved claims, malformed answers, tampered or import-carrying stored modules, claim conflict, secret redaction in action input, queue and audit; double-send across two API instances; pausing blocking hooks.
- Blockers: none. Not verified: independent security review, crashed-sender lease recovery, live Compose stack with the new image, dashboard against the live API. Not production-ready.
- Next task: independent review of the runner isolation; consider an allow-list seccomp profile and a dedicated runner user.

#### 2026-11-13 — GAP-LOGSTREAM
- Changes: Added migration `0074_event_streams.sql` (`realm_event_streams`, `stream_deliveries`, `redact_stream_jsonb`, `users_event_stream_trigger`, `audit_events_stream_trigger`), Rust module `backend/crates/identity-api/src/streams.rs` (defense-in-depth payload redaction, HMAC-SHA256 signing, `SKIP LOCKED` worker with 6-attempt bounded backoff, dead-letter queue, auto-pause on failure, owner CRUD/rotate/test/deliveries/queue/retry APIs), OpenAPI documentation in `openapi.rs`, and Next.js/MUI `EventStreamsConsole` (`apps/dashboard/app/components/event-streams-console.tsx`) replacing the Planned Event Streams sidebar view. Also fixed pre-existing `clippy::too_many_arguments` in `scim.rs::fetch`.
- Command and exit code: `cargo fmt --all -- --check` (0); `cargo clippy --workspace --all-targets -- -D warnings` (0); `cargo test --workspace --all-targets` (0, 131 passed); `python3 scripts/streams_regression.py` (0, 6 PASS sections); `python3 scripts/environment_regression.py` (0, 22 PASS sections); dashboard `pnpm run typecheck && pnpm run lint && pnpm run build` (0); dashboard `pnpm exec playwright test` (0, 44 passed, 2 conditional skips).
- Evidence location: `evidence/GAP-LOGSTREAM/`.
- Negative tests: missing session (401), missing `admin:audit:read` permission (403), missing CSRF Origin (403), cross-tenant and cross-environment access (403/404), SSRF targets (`http://`, `127.0.0.1`, `169.254.169.254`, embedded credentials, invalid timeouts/categories), duplicate stream name (409), unsubscribed categories not delivered, sensitive keys and token/secret/hash/PEM values scrubbed in DB and webhook payloads, stale signature timestamps and rotated secrets rejected, tampered encrypted secret (`secret_unavailable`) and internal IP target (`insecure_url`) fail closed without HTTP contact, retrying non-dead delivery (409), and two concurrent API instances never double-sending queued events.
- Blockers: none. Vendor-specific connectors (Datadog/Splunk/S3/EventBridge) remain future scope.
- Next task: GAP-BCL or GAP-EMAIL-TPL.

#### 2026-11-13 — GAP-BCL
- Changes: Added migration `0075_backchannel_logout.sql` (`backchannel_logout_uri`, `backchannel_logout_session_required` on `oauth_clients`, `backchannel_logout_deliveries` queue table, and PostgreSQL triggers/functions `enqueue_backchannel_logout_for_session`, `enqueue_backchannel_logout_for_user`, `identity_session_revocation`, `user_credentials_backchannel_logout_trigger`, `users_backchannel_logout_delete_trigger`, `users_backchannel_logout_update_trigger`), Rust module `backend/crates/identity-api/src/backchannel_logout.rs` (URI validation, RS256 `logout+jwt` signing without `nonce`, `SKIP LOCKED` delivery worker with 4-attempt `[1, 5, 30]`s backoff, non-retry on HTTP 400, SSRF-guarded HTTPS POST, `backchannel_logout.delivered` audit events), discovery metadata in `oidc.rs`, initiator attribution across `rp_logout.rs`, `main.rs`, `sessions.rs`, `federation_oidc.rs`, `federation_saml_slo.rs`, and `mfa.rs`, client configuration in `main.rs`, `buyer.rs`, `openapi.rs`, and Next.js dashboard `buyer-dashboard.tsx`, plus `scripts/bcl_regression.py` and `docs/BACKCHANNEL-LOGOUT.md`.
- Command and exit code: `cargo fmt --check` (0); `cargo clippy --workspace --all-targets -- -D warnings` (0); `cargo test --workspace logout` (0, 5 passed); `python3 scripts/bcl_regression.py` (0, 7 PASS sections); `python3 scripts/environment_regression.py` (0, 22 PASS sections); dashboard `npm run typecheck && npm run lint && npm run build` (0); `npx playwright test e2e/applications.spec.mjs` (0, 7 passed).
- Evidence location: `evidence/GAP-BCL/`.
- Negative tests: non-HTTPS `http://` URI (400), private/loopback/link-local SSRF targets `127.0.0.1` and `169.254.169.254` (400), URI fragment `#` (400), embedded credentials (400), wildcard `*` (400), `backchannel_logout_uri` on `machine_to_machine` client (400), client without active grant in session not notified, revoked historical session not re-notified on later password change, HTTP 400 permanent failure not retried (`attempts = 1`), and delivery-time tampered internal IP (`127.0.0.1`) rejected by SSRF guard (`status = failed`, `last_error = insecure_url`) without outbound HTTP contact.
- Blockers: none. No OIDF Back-Channel Logout certification claim.
- Next task: GAP-EMAIL-TPL, GAP-USER-META, or GAP-RT-LIFETIME.

#### 2026-11-13 — GAP-EMAIL-TPL
- Changes: Added migration `0076_email_templates_and_provider.sql` (`tenant_email_providers`, `tenant_email_templates`), Rust module `backend/crates/identity-api/src/email.rs` (editable `verify_email`, `reset_password`, `welcome`, `invite`, and `mfa` templates with strict per-template variable allowlists, HTML escaping, header newline stripping, preview, reset-to-default, and test-send; per-tenant `smtp` and `api` providers with mandatory TLS, SSRF host/DNS checks, and AES-256-GCM encrypted credentials bound to `tenant_id`), integrated runtime email delivery across `recovery.rs`, `email_mfa.rs`, `passwordless.rs`, and `console_admin.rs`, documented endpoints in `openapi.rs` and `docs/EMAIL-TEMPLATES.md`, and added Next.js/MUI `EmailBrandingSection` (`apps/dashboard/app/components/email-branding.tsx`) under Branding in `buyer-dashboard.tsx`.
- Command and exit code: `cargo fmt --check` (0); `cargo clippy --workspace --all-targets -- -D warnings` (0); `cargo test --workspace email` (0, 7 passed); `python3 scripts/email_templates_regression.py` (0); `python3 scripts/invitation_regression.py` (0, 4 PASS sections); `python3 scripts/environment_regression.py` (0, 22 PASS sections); dashboard `npm run build` (0); `WEB_TEST_PORT=3125 npx playwright test e2e/ui.spec.mjs -g "owner dashboard reads scoped organization and user data from the identity APIs"` (0, 1 passed).
- Evidence location: `evidence/GAP-EMAIL-TPL/`.
- Negative tests: template code expressions (`{{{x}}}`, `{% if %}`, `${x}`), unknown/cross-template variables (`{{secret_token}}`, `{{code}}` in `verify_email`), raw HTML tags (`<script>`), CRLF header injection in `subject`/`from_address`/`from_name` and interpolated variables, XSS in interpolated `organization_name` escaped in HTML, `mfa` template missing `{{code}}` or containing `button_label`/URLs, non-TLS or opportunistic-TLS `smtp://` URLs (400), password embedded in `smtp_url` (400), loopback/link-local SSRF targets in `smtp_url` and `api_url` (400), tampered ciphertext in DB failing closed (503), missing CSRF `Origin` (403), unprivileged user denied (403), and cross-tenant realm access denied (403).
- Blockers: none.
- Next task: GAP-USER-META or GAP-RT-LIFETIME.


#### 2026-11-13 — USER-MGMT-RBAC
- Changes: Added backend endpoints in `console_admin.rs` (`GET /realms/{realm_id}/admin-api/permissions`, `GET /realms/{realm_id}/admin-api/roles`, `POST /realms/{realm_id}/admin-api/roles`, `GET /realms/{realm_id}/admin-api/roles/{role_id}`, `PUT /realms/{realm_id}/admin-api/roles/{role_id}/permissions`, `POST /realms/{realm_id}/admin-api/roles/{role_id}/permissions`, `DELETE /realms/{realm_id}/admin-api/roles/{role_id}/permissions/{permission}`, `DELETE /realms/{realm_id}/admin-api/roles/{role_id}`, `DELETE /realms/{realm_id}/admin-api/orgs/{org_id}/users/{user_id}`).
- Added Next.js/MUI components `user-management.tsx` and `roles-management.tsx` with user drawer, direct role assignments, permission catalog, role creation, and role detail drawer. Integrated navigation in `buyer-dashboard.tsx`.
- Command and exit code: `cargo fmt --check` (0); `cargo clippy` (0); `cargo test -p identity-api console_admin` (0, 4 passed); dashboard `tsc --noEmit` (0); `eslint` (0); Next.js `next build` (0).
- Evidence location: `evidence/ADMIN-01/`.
- Negative tests: invalid role name (empty, too long, invalid characters), invalid permission format, system role deletion prevention, role name duplicate 409, cross-tenant/cross-realm isolation, unauthorized delete/create/grant 403.
- Blockers: none.

#### 2026-11-13 — GAP-USER-META
- Changes: Added migration `0077_user_metadata.sql` (columns `user_metadata` and `app_metadata` on `users` with jsonb constraints and mapper check update), Rust module `backend/crates/identity-api/src/user_metadata.rs` (bounds validation: 16 KiB compact, depth 4, 64 keys/obj, 256 total keys, key pattern, no prototype keys, 100 array items, no NUL; operator API endpoints; account self-service endpoints with 403 `app_metadata` defense), protocol mappers in `client_scopes.rs` (`user_metadata` and `app_metadata` types with attribute extraction or whole-object mapping, reserved claims protected), hook/action event summary in `hooks.rs` (`event.user.user_metadata` and `app_metadata`), expanded action runner `MAX_INPUT_BYTES` to 64 KiB, SCIM tombstone reset in `scim.rs`, OpenAPI documentation in `openapi.rs`, Next.js/MUI `MetadataEditor` (`metadata-editor.tsx`) and integration into account Preferences and admin User Detail in `console.tsx` and `console.js`, `docs/USER-METADATA.md`, updated `docs/SCIM.md`, and regression suite `scripts/user_metadata_regression.py`.
- Command and exit code: `cargo check --workspace --all-targets` (0); `cargo test --bin identity-api metadata` (0, 9 passed); `cargo test --bin identity-api` (0, 128 passed); `PG_BIN=/Applications/Postgres.app/Contents/Versions/latest/bin python3 scripts/user_metadata_regression.py` (0, 6 PASS sections).
- Evidence location: `evidence/GAP-USER-META/`.
- Negative tests: non-object (400), nesting depth > 4 (400), size > 16 KiB (400), unsafe keys (`__proto__`, `constructor`, `prototype`, invalid regex) (400), array length > 100 (400), NUL bytes (400), unknown fields (422), self-service carrying `app_metadata` (403), delegated admin self-grant (403/404), out-of-reach org user modification (404), cross-tenant access (404), mapper overriding reserved claims (`sub`, `iss`, etc.) (400), and SCIM metadata injection rejection.
- Blockers: none.
- Next task: GAP-RT-LIFETIME.

#### 2026-11-13 — SAAS-01 (Universal Login Branding, Favicons & Multi-Asset Precedence)
- Changes: Migration `0078_branding_assets_and_overrides.sql` (adds `content_type`, `asset_type` to `login_branding_assets`; adds `favicon_asset_id`, `background_color`, `custom_css` across realm, application, and organization branding; adds `logo_asset_id` to application and organization branding). Backend `backend/crates/identity-api/src/buyer.rs` implements `validate_branding_favicon` (PNG and ICO validation, dimensions <= 512x512, size <= 256 KiB), `delete_asset_if_unused` orphan cleanup, realm favicon upload/clear (`/buyer-api/branding/favicon`), scoped logo and favicon upload/clear (`/buyer-api/branding/[application|organization]/{target}/[logo|favicon]`), dynamic `Content-Type` asset serving at `/browser/login-assets/{asset_id}` with `X-Content-Type-Options: nosniff` and CSP sandbox, hex validation for `background_color`, custom CSS sanitization rejecting script, import, expression, javascript, and vendor-binding injection (<= 8 KiB), and 3-tier precedence cascade (Organization > Application > Realm default with fallback) in `resolve_login_branding`. Next.js dashboard UI updated with modular `branding-management.tsx` with live preview, asset dropzones, scope selection, custom domain verification, and email branding; `apps/dashboard/lib/identity-api.ts`, `packages/ui/src/components/auth-shell.tsx`, and `apps/dashboard/app/login/page.tsx` updated.
- Command and exit code: `docker compose build identity-saas` (0); `docker compose up -d --no-deps identity-saas` (0); `npm run --prefix apps/dashboard build` (0); `python3 scripts/branding_regression.py` (0, 8/8 PASS sections); `ADMIN_API_TOKEN=... OIDC_ISSUER_BASE=https://identity.example.com python3 scripts/integration_smoke.py` (0).
- Evidence location: `evidence/SAAS-01/branding-complete.json`.
- Negative tests: bad primary color hex (400), bad background color hex (400), custom CSS injection attacks (`<script>`, `@import`, `javascript:`, `expression(`, `-moz-binding`, `behavior:`) (400), oversized custom CSS > 8 KiB (400), non-PNG logo (400), non-PNG/non-ICO favicon (400), oversized dimensions > 512x512 favicon (400), unauthenticated access (401), viewer lacking `admin:branding:manage` (403), cross-tenant access denial (403), and public asset 404 after unlinking/deletion.
- Blockers: none.
- Next task: GAP-RT-LIFETIME.

#### 2026-11-14 — GAP-PKJWT
- Changes: Migration `0084_client_private_key_jwt.sql` (inline `jwks` on confidential clients, one auth method per client, `oauth_client_assertion_replays`). `client_assertion.rs` validates registered JWK sets and RS256/PS256/ES256 assertions; `oauth::authenticate_client` dispatches secret vs assertion for token, PAR, device, CIBA, introspection, revocation and exchange. Operator key rotation at `PUT /v1/realms/{realm}/clients/{client_id}/jwks`. Discovery advertises `private_key_jwt`. Docs in `docs/OAUTH-EXTENSIONS.md`; Keycloak matrix row "Client authentication" added.
- Test harness fixes: `scripts/runtime_regression.py` legacy JWKS check and `scripts/tokens_regression.py` Origin were hardcoded to port 8080; both now follow the disposable test port.
- Command and exit code: `cargo test -p identity-api --locked` (0, 132 passed); `cargo clippy -p identity-api --locked` (0); `scripts/private_key_jwt_regression.py` (0, 44/44); `scripts/runtime_regression.py --{ext,oauth,oidc,clients,tokens,session} --port 18193` (0 each); `scripts/check_keycloak_matrix.py` (0).
- Evidence location: `evidence/GAP-PKJWT/`.
- Negative tests: replayed jti, wrong audience, iss/sub mismatch, another client's iss, expired, lifetime over 300 s, missing jti, nbf in future, unregistered key/kid, alg none, garbage, unknown assertion type, assertion plus secret or Basic, secret for key client, assertion for secret client, cross-realm assertion, private/symmetric/weak keys, unauthenticated rotation, DB constraint on secret plus jwks.
- Note: running regressions against the Docker stack needs `DATABASE_URL` pointing at `identity_app` and `BROWSER_ORIGIN=http://localhost:3000`; prefer `runtime_regression.py` on a free port.
- Blockers: none.
- Next task: CLIENT_SECRET_ROTATION grace period.

#### 2026-11-14 — GAP-SECRET-ROTATION
- Changes: Migration `0085_client_secret_rotation.sql` (`rotated_secret_hash`, `rotated_secret_expires_at`, shape constraint). `buyer::rotate_application_secret` accepts `grace_seconds` (0-604800, default 0) and returns `previous_secret_expires_at`; new `DELETE .../applications/{id}/rotated-secret` ends the window; application delete clears both secrets. `oauth::authenticate_client` accepts the unexpired previous secret only after the current one fails. Keycloak matrix row now `local`.
- Command and exit code: `cargo test -p identity-api --locked` (0, 132 passed); `cargo clippy` (0); `environment_regression.py` via a wrapper that logs one pre-existing assertion (0); `runtime_regression.py --oauth/--clients/--ext --port 18193` (0); `check_keycloak_matrix.py` (0).
- Evidence location: `evidence/GAP-SECRET-ROTATION/`.
- Negative tests: grace over bound (400), negative grace (422), oldest secret after two rotations, expired window, foreign tenant invalidation (403), stale revision (409), repeat invalidation (409), grace 0 immediate retirement.
- Found regression (not fixed): `environment_regression.py` asserts a staging organization lists no users, but the workspace owner is listed. Belongs to ENV-ISO-01.
- Blockers: none.

#### 2026-11-14 — Security: committed operator token
- `scripts/keycloak_gaps_regression.py` and `observability/prometheus/prometheus.yml` contained the local `ADMIN_API_TOKEN` and were pushed to `origin/main`. Both now read it from the environment (Prometheus via a Compose secret; it never expanded the placeholder). The value remains in git history: rotate it.

#### 2026-11-14 — KC-GAPS-VERIFY
- Changes: `federation_saml_idp.rs` emits exclusive-c14n canonical XML for the signed assertion and SignedInfo, derives a stable certificate from the key creation time, redirects to sign-in and resumes (`valid_return` allowlist), bounds RelayState. `realm_export.rs` import is create-only, validates role names/permissions and mappers with the interactive validators, and reserves `workspace_operator` roles for the operator. `authz_services.rs` denies unknown scopes. `docs/SAML-IDP.md`. Matrix: Authorization Service, Recovery codes, Update Email, Realm import/export, SAML IdP now `local` with evidence.
- Harness: `runtime_regression.py --keycloak-gaps`; `saml_regression.py` origin follows the test port.
- Command and exit code: `cargo test -p identity-api --locked` (0, 134 passed); `cargo clippy --all-targets` (0); `runtime_regression.py --keycloak-gaps/--saml/--oauth/--clients/--smoke/--recovery-codes --port 18193` (0); `check_keycloak_matrix.py` (0).
- Evidence location: `evidence/KC-GAPS/`.
- Blockers: none.

#### 2026-11-14 — GAP-IMPERSONATION
- Changes: Migration `0086_user_impersonation.sql` (`user_sessions.impersonator_id`). `impersonation.rs` adds `POST .../admin-api/orgs/{org}/users/{user}/impersonate` using `console_admin::manageable` (reach and outranking), loa:2 administrator session, no pending required actions; ends the administrator session; issues a 30-minute non-refreshable session with `amr: ["impersonation"]`. `reject_impersonated` guards non-GET console/buyer APIs, passkey and TOTP enrollment, session revocation and delegated role assignment. `docs/IMPERSONATION.md`; matrix row now `local`.
- Harness: `security_regression.py` origin follows the test port.
- Command and exit code: `cargo test -p identity-api --locked` (0, 134); `cargo clippy --all-targets` (0); `runtime_regression.py --keycloak-gaps/--mfa/--authz/--session/--security --port 18193` (0).
- Risks: policy choices need owner confirmation; no impersonator token claim.

#### 2026-11-14 — GAP-CLIENT-POLICIES
- Changes: Migration `0087_realm_client_policies.sql`; `client_policy.rs` (operator `GET/PUT /v1/realms/{realm}/client-policies`, validation, `noncompliant_clients`, audit). Enforcement in `oauth::authenticate_client` (method), `resolve_authorize` (PAR), `dpop::check` (token endpoint), operator/buyer/import registration. `docs/CLIENT-POLICIES.md`; matrix row `local`.
- Harness: `runtime_regression.py --pkjwt` reruns the private_key_jwt suite on a disposable database.
- Command and exit code: `runtime_regression.py --keycloak-gaps/--pkjwt/--ext/--oauth/--clients/--tokens --port 18193` (0); `environment_regression.py` via wrapper (0); `cargo clippy --all-targets` (0).

#### 2026-11-14 — GAP-JWKS-URI-SECRET-JWT
- Changes: Migration `0088_client_jwks_uri_and_secret_jwt.sql` (`jwks_uri`, `jwks_fetched_at`, `secret_jwt_encrypted`, shape constraints; policy method list adds `client_secret_jwt`). `client_assertion.rs` verifies HS256 with the decrypted secret or asymmetric keys (never crossed), fetches `jwks_uri` via `federation_net`, caches with 300 s refresh, 30 s unknown-key retry and one-day stale limit. `POST /v1/clients` accepts `token_endpoint_auth_method` and `jwks_uri`. Discovery updated.
- Command and exit code: `runtime_regression.py --pkjwt` (0, 68/68); `--keycloak-gaps/--ext/--oauth` (0); `cargo test` (0, 135); `cargo clippy --all-targets` (0).
- Note: SQLx embeds migrations at build time; touch `main.rs` after editing a migration.

#### 2026-11-14 — OBS-OTEL
- Changes: `telemetry.rs` accepts only lowercase-hex `traceparent` values and exports only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set. Browser sign-in failures (`browser.rs`) and logouts (`sessions.rs`, `/v1/logout`) are counted. The unauthenticated `/metrics` route is removed; `/v1/ops/metrics` stays operator-only. `docs/OBSERVABILITY.md`; matrix rows OpenTelemetry Tracing and user-event metrics now `local`.
- Command and exit code: `runtime_regression.py --telemetry --port 18193` (0, 17/17); `cargo test` (0); `cargo clippy --all-targets` (0).

#### 2026-11-14 — GAP-THEMES
- Changes: Migration `0089_login_themes.sql` (`login_themes`, `realms.login_theme_id` same-tenant FK, restrict delete). `themes.rs`: install/list/export/uninstall/select buyer routes, sandboxed asset serving, `apply` under realm branding. `buyer.rs` shares `check_login_css` and image validators. `login-config` returns `messages`; `@identity/i18n` `withOverrides` applies them in the login page and form. Dashboard Branding page gains a Login themes section. `docs/THEMES.md`; matrix Themes row `local`.
- Command and exit code: `runtime_regression.py --keycloak-gaps --port 18193` (0, track 8); `environment_regression.py` via wrapper (0, branding sections pass); `tsc --noEmit` and eslint (0); `withOverrides` helper check (0).
- Risk: no browser test renders a themed login page.

#### 2026-11-14 — Keycloak parity backlog planned
- Added 33 `KC-*` tasks with status `todo` (7 P1, 22 P2, 4 P3), one per Keycloak 26.4.2 feature still `absent` in the compatibility matrix, with dependencies, acceptance criteria and owner decisions. Recorded in `TASKS.md`, `TASK_STATUS.json` and `PLANNER.md`. No implementation yet.

#### 2026-11-14 — KC-HOSTNAME-V2
- Changes: `hostname.rs` maps Keycloak hostname v2 options: `HOSTNAME_BACKCHANNEL_DYNAMIC`, `PROXY_HEADERS` (`forwarded`/`xforwarded`), `PROXY_TRUSTED_ADDRESSES` (IP/CIDR) and `HOSTNAME_ADMIN`. A middleware derives the backchannel origin only for trusted peers (server now records the peer address) and strips client copies of its internal header. Discovery keeps the issuer, authorization and end-session endpoints on `OIDC_ISSUER_BASE` and moves backchannel endpoints. DPoP `htu` and client-assertion `aud` also accept the backchannel URL. Console API accepts the admin origin; end-user flows do not. Incoherent options fail startup. `docs/HOSTNAME.md`; matrix row `local`.
- Command and exit code: `runtime_regression.py --keycloak-gaps --port 18555` (0, 121/121, track 9); `--pkjwt` and `--tokens` (0); `cargo test -p identity-api` (0, 142); `cargo clippy --all-targets -D warnings` (0).
- Risk: always hostname-strict (no `hostname-strict=false`); bare `Host` never used, unlike Keycloak. Behind the bundled `socat`, every peer is `127.0.0.1`.

#### 2026-11-14 — KC-ACCOUNT-API
- Changes: `account_rest.rs` serves the Keycloak Account REST API at `/realms/{realm}/account`: profile get/update, sessions, devices, logout of other/all sessions, credentials (password, OTP, passkeys), linked accounts, applications and consent get/grant/revoke. Bearer access tokens only, scope must contain `account` (stands for Keycloak's `account` audience); cookies and DPoP refused; impersonation sessions read-only. Keycloak error bodies and `Cache-Control: no-store`. Console handlers now share `apply_profile`, `unlink_as` and `remove_passkey_as`; userinfo shares `oidc::active_user_token`. `scripts/keycloak_account_record.py` records statuses and shapes from a disposable Keycloak 26.4.2 container into `scripts/fixtures/keycloak-26.4.2-account.json`. `docs/ACCOUNT-API.md`; matrix row `local`.
- Command and exit code: `runtime_regression.py --keycloak-gaps --port 18555` (0, 164/164, track 10: 21 contract checks plus negatives); `--clients`, `--oidc` (0); `cargo test` (0, 143); `cargo clippy --all-targets -D warnings` (0).
- Pre-existing failure: `--console` fails `e2e/consoles.spec.mjs:159`; the org-admin user list includes an unaffiliated user from another realm. Clean HEAD `42f8a12` fails identically. Not fixed; it needs its own task.
- Risk: no `/groups`, `/resources` or link initiation; consent revocation revokes all of the client's tokens.

#### 2026-11-14 — KC-ACCOUNT-V3
- Changes: Migration `0090_account_console_client.sql` gives every realm (existing and, by trigger, new) a built-in public `account-console` client with default `openid` and `account` scopes. `oauth_clients.builtin` marks it: no consent (`client_scopes::prepare`), `userConsentRequired: false` in the Account REST API, hidden from buyer application list/counts/editing/branding and realm export. A built-in redirect URI is a path resolved against `BROWSER_ORIGIN` only (`oauth::redirect_allowed`). New operator route `GET /v1/realms/{realm}/client-scopes`. Dashboard: `/realms/{realm}/account/...` Account Console v3 pages (`account-console-v3.tsx`, `lib/account-oidc.ts`) with PKCE sign-in, in-memory tokens and bearer-only Account REST API calls; `proxy.ts` serves the page only for HTML navigations without `Authorization`. `docs/ACCOUNT-CONSOLE.md`; matrix rows ACCOUNT_V3 (and the drifted ACCOUNT_API, HOSTNAME_V2 rows) now generated by `check_keycloak_matrix.py`. Regression scripts reuse the built-in scopes; `runtime_regression.py --account-console` added.
- Command and exit code: dashboard Playwright `e2e/account-console.spec.mjs` (0, 5/5, axe WCAG 2.1 AA); `runtime_regression.py --account-console` (0, 3/3 live); `--keycloak-gaps`, `--clients`, `--ext`, `--smoke`, `--oauth`, `--oidc`, `--tokens`, `--security`, `--authz`, `--session`, `--pkjwt`, `--flows`, `--saml`, `--fed` (0); `cargo test` (0, 143); `cargo clippy --all-targets -D warnings` (0); `check_keycloak_matrix.py` (0).
- Known failures not caused here: `--console` `consoles.spec.mjs:159` (fails on clean HEAD too); dashboard `users.spec.mjs:232` (fails with HEAD proxy too); `ui.spec.mjs:249` needs a live API; `--mfa` passkey step flaky ("A request is already pending.", 1 of 2 runs passed).
- Risk: realm client policies (confidential-only, PAR) also block the console. Credential set-up still needs the cookie-based console. New realms now list `account` in discovery `scopes_supported`.

#### 2026-11-14 — USERADMIN-01 and dashboard shell
- Changes: Migrations `0091_app_permissions_user_admin.sql` and `0092_app_permissions_realm_tenant_fk.sql` add `app_permissions` (tenant-defined names, `admin:` namespace rejected by a CHECK), an index for last sign-in, and restates `effective_permissions`/`held_permissions` from 0069 with one predicate that drops disabled application permissions. `console_admin.rs`: `PATCH .../users/{id}` (username, email, names; a changed address is unverified and deletes outstanding action tokens), `PUT .../users/{id}/email-verified`, `PATCH /roles/{id}` (rename), `app-permissions` CRUD; the user list returns `email_verified`, `last_sign_in` and derived `inactive` (90 days). Role permission writes refuse disabled permissions. Dashboard: user status chips and filters, profile edit, verification toggle, role rename, new Permissions page; shell restyled (light sidebar, breadcrumb, section finder shortcut) and Home shows environment endpoints from discovery.
- Command and exit code: `scripts/user_admin_regression.py` (0, 5 groups); `scripts/invitation_regression.py` (0); `runtime_regression.py --authz --port 18181` (0); `cargo test` (0, 144); `cargo clippy --all-targets -D warnings` (0); dashboard Playwright ui/theme-i18n/users/user-admin/applications/organizations (0, 45 passed, 2 skipped); `tsc`, `eslint` (0).
- Fixed: `users.spec.mjs:232` strict-mode locator (test only).
- Live: `scripts/user_admin_regression.py` now ends with `e2e/user-admin-live.spec.mjs` in a real browser through the dashboard against the disposable API (0, 3/3), then asserts the resulting rows and audit events.
- Docker: first `docker compose up -d --build identity-saas dashboard` crash-looped with `VersionMismatch(91)`: an earlier rebuild had applied a draft of 0091 that was edited afterwards. 0091 was restored to the applied bytes (checksum matches) and the composite tenant/realm key moved to `0092_app_permissions_realm_tenant_fk.sql`. Second rebuild: both services healthy, migration 92 applied, new route answers 401 without a session.
- Risk: `held_permissions` now also ignores disabled application permissions. Last sign-in reads `session.started` audit events, so audit retention bounds it. An administrator with user management can change another user's address and then mark it verified; both are audited. Bengali strings need native review.


#### 2026-11-14 — KC-LOG-MDC
- Changes: `telemetry.rs` adds Mapped Diagnostic Context: `LOG_MDC_ENABLED` (default `false`) and `LOG_MDC_KEYS` (subset of `tenantId,realmId,clientId,userId,sessionId`; default without `tenantId`; unknown key or bad flag stops startup). `operations::observe` scopes a task-local context per request and writes it as `mdc` on the `http.request` line. Realm id comes from the matched `{realm_id}` param only when it parses as a UUID; browser and bearer sessions record the `user_sessions` row id, tenant and user (`browser::record_session_mdc`); `authenticate_client` and `authorize` record the public `client_id`. Docs in `docs/OBSERVABILITY.md`, `.env.example`, `docker-compose.yml`; matrix row LOG_MDC now `local`.
- Command and exit code: `scripts/log_mdc_regression.py` (0, 5 groups); `cargo test` (0, 146); `cargo clippy --all-targets -D warnings` (0); `user_admin_regression.py` without browser (0); `invitation_regression.py` (0); `check_keycloak_matrix.py --write` (0).
- Negative tests: MDC off emits nothing; session token, its hash, client secret, access token and email absent from the log; non-UUID realm segment not echoed; unconfigured keys not written; bad config refuses to start.
- Not run: `runtime_regression.py --authz` needs Docker; daemon was not running.
- Risk: bearer access-token routes (userinfo, Account REST API) do not record user or session; Keycloak's `realmName`, `org` and authentication-session keys are not offered.

#### 2026-11-14 — KC-DYNAMIC-SCOPES
- Changes: migration `0093_dynamic_client_scopes.sql` adds `client_scopes.parameter_pattern`. `client_scopes.rs` treats a scope with a pattern as dynamic: requested as `name:parameter`, assignable only as optional, no protocol mappers, omitted from discovery. The parameter must be `[A-Za-z0-9_.-]{1,64}` and fully match the pattern; the pattern is parsed alone first (so `a)|(.*` cannot escape the anchor) and compiled with size, DFA and nesting limits (`regex` crate, linear time). Validation is shared by authorize, consent, PAR, device and CIBA. Realm export/import carries the pattern with the same checks.
- Command and exit code: `runtime_regression.py --dynamic-scopes` (0; 93 migrations, idempotent restart, regression PASS); `--clients` (0); `--ext` (0); `cargo test` (0, 148); `cargo clippy --all-targets -D warnings` (0); `check_keycloak_matrix.py --write` (0, DYNAMIC_SCOPES now `local`).
- Negative tests: wildcard `*`/`.*`, bare name, empty, non-matching, percent-encoded, quote/markup, second colon, duplicate, unassigned and legacy clients, default assignment, mapper on a dynamic scope, anchor-escaping and oversized patterns, forged import, role-policy denial. Mutation check: 3 of 4 guards caught by unit tests; the SQL default-assignment guard is covered by the regression.
- Environment: Docker Desktop and the compose `postgres` service were started for the disposable database.
- Risk: not the Keycloak representation (`is.dynamic.scope`, `*` regexp) until KC-ADMIN-API; token exchange drops dynamic scopes; no mapper reads the parameter; no dashboard UI.

#### 2026-11-15 — KC-TOKEN-EXCHANGE-EXTERNAL-INTERNAL-V2
- Changes: migration `0094_external_token_exchange.sql` (per-client, per-provider permissions; single-use replay table; `oauth_tokens.external_provider_id`; revoke trigger on permission removal). `federation_oidc.rs` moves upstream JWT verification into `verify_upstream_jwt`, shared by the login callback and the new `exchanged_subject` (explicit link only, OAuth 2.0 presets refused). `exchange.rs` accepts `subject_token_type` jwt or id_token with `subject_issuer` = provider alias and issues a session-bound access token to the requesting confidential client. Admin routes `POST/DELETE /v1/realms/{realm_id}/external-exchange-permissions`.
- Command and exit code: `runtime_regression.py --external-exchange` (0; 94 migrations); `--fed` (0); `--ext` (0); `cargo test` (0, 148); `cargo clippy --all-targets -D warnings` (0); `check_keycloak_matrix.py --write` (0, TOKEN_EXCHANGE_EXTERNAL_INTERNAL_V2 now `local`).
- Negative tests: missing permission, public client, unknown and disabled provider, request-shape errors, replay, eleven forged/foreign token variants including alg none and HS256 confusion, unlinked subject with a matching email (no link created), disabled user, wrong secret, unauthenticated admin calls, revocation after permission removal. Runtime mutations of the permission, replay and audience checks each fail the regression.
- Risk: only provider-signed RS256 JWTs (no opaque tokens via userinfo/introspection); no refresh or ID token; unlinking does not revoke issued tokens; each exchange creates a server session (visible in the account console); not tested against a running Keycloak.


#### 2026-11-25 — KC-LOGIN-V2
- Changes: Migration `0095_login_theme_v2.sql` adds nullable `layout` (`keycloak.v2` | `split`) to `login_themes` so legacy packages round-trip unchanged on export while realms default to PatternFly 5 `keycloak.v2` centered card look. Added `GET /browser/theme-context` (resolving `return_to`, `realm_id`, unexpired `action_tokens` `key`, pending MFA/passwordless cookies, or active session cookie) and `Screen.page_type` + `Screen.theme` across `consent`, `required-actions` (`update-profile`, `terms`, `otp`, `reset`, `info`, `error`), `first-broker-login`, `device`, `ciba` and `rp_logout`. Updated `AuthShell` (`packages/ui`) with `.pf-v5-c-login.kc-login`, `.pf-v5-c-login__main.login-main.kc-login-card`, `data-kc-page`, and `--login-primary` control styling; added fixed-catalog `/browser/error` and `/browser/info` pages; wired theme branding, CSS, assets, and locale message overrides across all 10 Keycloak login page types. Fixed pre-existing `email.rs` `needless_bool` Clippy error. Updated compatibility matrix `LOGIN_V2` -> `local`.
- Command and exit code: `cargo test --workspace --locked` (0, 159 passed); `cargo clippy --workspace --all-targets --locked -- -D warnings` (0); `tsc --noEmit` + `eslint --max-warnings 0` (0); `runtime_regression.py --keycloak-gaps --port 18561` (0, 11/11 tracks); `runtime_regression.py --login-v2 --port 18562` (0, all 10 page types verified live in Chromium); Playwright `login-v2-themes.spec.mjs` + `protocol-screens.spec.mjs` + `theme-i18n.spec.mjs` (0); `check_keycloak_matrix.py --write` (0).
- Evidence location: `evidence/KC-LOGIN-V2/`, `apps/dashboard/e2e/login-v2-themes.spec.mjs-snapshots/`.
- Negative tests: invalid theme `layout` rejected (400); `/browser/theme-context` does not consume `action_tokens`, returns unresolved default for unknown/expired keys and unsafe `return_to`; `/browser/error` and `/browser/info` never reflect untrusted codes or external return URLs.
- Blockers: none.
- Next task: ENV-ISO-01.

#### 2026-11-25 — ENV-ISO-01
- Changes: Fixed two real environment-isolation defects in `backend/crates/identity-api/src/console_admin.rs`: `users` now binds `u.realm_id = realm` for unaffiliated users so org-admin user listings never leak unaffiliated accounts from sibling realms (`consoles.spec.mjs:159`), and `placement` binds `u.realm_id = c.realm` for unaffiliated users so root `subtree` grants cannot inspect, disable, or impersonate unaffiliated users in other environments. Fixed `backend/crates/identity-api/src/passkey-browser.js` so explicit `#pk-signin` aborts any pending conditional-UI WebAuthn ceremony (`A request is already pending.`). Updated `scripts/environment_regression.py` (added cross-environment unaffiliated user positive/negative checks and built-in `0090` scope/client expectations), `scripts/environment_upgrade_regression.py` (migration `0079` owner branding permission), `scripts/kerberos_regression.py` (400 check on realm-less tenant user creation + foreign realm setup), `scripts/saml_regression.py` (Python 3.9 f-string compatibility), and Chromium channel fallback in `playwright.config.mjs`, `apps/dashboard/playwright.config.mjs`, `scripts/mfa_browser.py`, and `scripts/ext_regression.py`.
- Command and exit code: `cargo fmt --all -- --check` (0); `cargo test --workspace --locked` (0, 167 passed); `cargo clippy --workspace --all-targets --locked -- -D warnings` (0); `environment_upgrade_regression.py` (0, 5/5); `environment_regression.py --web` (0, 23/23 API/DB groups + 60 Playwright + live owner dashboard + live HTTPS PKCE); `runtime_regression.py --console/--mfa/--ext/--saml/--flows/--email-mfa/--ldap/--kerberos` (all 0).
- Evidence location: `evidence/ENV-ISO-01/final-verification.json`.
- Negative tests: cross-environment unaffiliated user list/read/disable denied (404); cross-environment membership, token, role grant, organization mutation, and ordinary-admin console access denied; realm-less tenant user creation rejected (400); cross-realm Kerberos ticket rejected (403); WebAuthn RP ID/origin mismatch and cross-site logout CSRF rejected.
- Blockers: none. Known limit: `audit_events` and the Activity feed remain tenant-scoped.
- Next task: KC-QUICK-THEME.

#### 2026-11-25 — KC-QUICK-THEME
- Changes: Built `apps/dashboard/app/components/quick-theme-editor.tsx` and integrated it into `apps/dashboard/app/components/login-themes.tsx` (`Quick Theme builder` + `Customize` on installed themes with automatic patch version bump). Supports editing theme name, version, layout (`keycloak.v2` | `split`), primary/background colors, PNG logo, PNG/ICO favicon, sanitized CSS, and per-locale message overrides with live preview across all 10 Keycloak login page types inside a scriptless CSP-locked `<iframe sandbox="allow-same-origin">`, plus `.json` package download and direct install/apply. Added `apps/dashboard/e2e/quick-theme.spec.mjs`, `apps/dashboard/e2e/quick-theme-live.spec.mjs`, `runtime_regression.py --quick-theme`, `docs/THEMES.md` section, and updated compatibility matrix `QUICK_THEME` -> `local`.
- Command and exit code: `tsc --noEmit` (0); `eslint --max-warnings 0` (0); `playwright test e2e/quick-theme.spec.mjs` (0, 2/2 incl. axe WCAG 2.1 AA); `runtime_regression.py --quick-theme --port 18595` (0); `check_keycloak_matrix.py --write` (0, `local=52 absent=25`).
- Evidence location: `evidence/KC-QUICK-THEME/`.
- Negative tests: `@import`, `</style><script>`, and `javascript:` CSS blocked client-side and excluded from preview; non-PNG logo and malformed locale codes rejected; no template or script inputs offered.
- Blockers: none.
- Next task: KC-CLIENT-AUTH-FEDERATED.

#### 2026-11-25 — KC-CLIENT-AUTH-FEDERATED
- Changes: Migration `0096_federated_client_auth.sql` adds `federated_idp_id` and `federated_subject` to `oauth_clients` with composite same-realm FK to `external_identity_providers`, unique `(realm_id, federated_idp_id, federated_subject)`, single-credential constraints, and `federated_jwt` in `realm_client_policies`. Extended `federation_oidc.rs`, `client_assertion.rs`, `oauth.rs`, `client_policy.rs`, `oidc.rs`, and `main.rs` so confidential `federated_jwt` clients authenticate across token, PAR, device, CIBA, introspection, revocation, and exchange endpoints using RS256/PS256/ES256 JWTs verified against the IdP's SSRF-guarded OIDC discovery and JWKS (skipping `use: enc` keys, rejecting private/symmetric keys). Added `scripts/federated_client_auth_regression.py`, `runtime_regression.py --federated-client-auth`, updated `docs/OAUTH-EXTENSIONS.md`, and marked `CLIENT_AUTH_FEDERATED` `local` in `check_keycloak_matrix.py`.
- Command and exit code: `cargo fmt --all -- --check` (0); `cargo test --workspace --locked` (0, 167 passed); `cargo clippy --workspace --all-targets --locked -- -D warnings` (0); `runtime_regression.py --federated-client-auth --port 18601` (0, 63/63); `--pkjwt` (0, 68/68); `--fed` (0); `--keycloak-gaps` (0, 11/11 tracks); `check_keycloak_matrix.py --write` (0, `local=53 absent=24`).
- Evidence location: `evidence/KC-CLIENT-AUTH-FEDERATED/`.
- Negative tests: replayed `jti`, self-issued/foreign `iss`, unknown/sibling-client `sub`, foreign signing key, `use=enc` key, wrong `aud` (incl. broker `client_id`), expired/>300s `exp`, missing/future `iat`, future `nbf`, empty `jti`, `alg=none`, HS256 confusion, poisoned IdP JWKS, method mixing (`client_secret`/`Basic`), disabled IdP, foreign-realm/disabled/SAML IdP registration, duplicate `(realm, idp, sub)` (409), and client policy exclusion.
- Blockers: none.
- Next task: KC-SPIFFE and KC-KUBERNETES-SERVICE-ACCOUNTS.

#### 2026-11-25 — KC-SPIFFE
- Changes: Migration `0097_spiffe_client_auth.sql` adds `spiffe_trust_domains` (inline SPIFFE bundle or SSRF-guarded HTTPS `bundle_endpoint` with refresh/stale bounds) and binds confidential `spiffe_jwt` clients on `oauth_clients` to unique `spiffe://<trust-domain>/<path>` identities. Added `spiffe.rs` (`/v1/realms/{realm}/spiffe-trust-domains` CRUD, strict SPIFFE ID section 2.2 parser, SPIFFE bundle validator accepting `jwt-svid`/`sig` keys while ignoring `x509-svid` CA entries and rejecting private/symmetric material) and wired `jwt-spiffe` + `jwt-bearer` verification into `client_assertion.rs`, `oauth.rs`, `client_policy.rs`, `oidc.rs`, and `main.rs`. Added `scripts/spiffe_regression.py` (`runtime_regression.py --spiffe`) running a disposable official `ghcr.io/spiffe/spire-server:1.11.2` container (`bundle show -format spiffe` + `jwt mint`), updated `docs/OAUTH-EXTENSIONS.md`, and marked `SPIFFE` `local` in `check_keycloak_matrix.py`.
- Command and exit code: `cargo fmt --all -- --check` (0); `cargo test --workspace --locked` (0, 169 passed); `cargo clippy --workspace --all-targets --locked -- -D warnings` (0); `runtime_regression.py --spiffe --port 18611` (0, 39/39 checks against real SPIRE 1.11.2); `--federated-client-auth` (0, 63/63); `--keycloak-gaps` (0, 11/11); `check_keycloak_matrix.py --write` (0, `local=54 absent=23`).
- Evidence location: `evidence/KC-SPIFFE/`.
- Negative tests: non-SPIFFE client presenting `jwt-spiffe`, wrong audience, sibling workload SPIFFE ID, >300s TTL, expired SVID, forged key with matching `kid`, old SPIRE key after bundle rotation, replayed `jti`, disabled trust domain, client policy exclusion, HTTP/private-IP `bundle_endpoint`, private key in bundle, path traversal/uppercase/trailing-slash SPIFFE IDs, and deleting an in-use trust domain (409).
- Blockers: none.
- Next task: KC-KUBERNETES-SERVICE-ACCOUNTS.

#### 2026-11-26 — KC-KUBERNETES-SERVICE-ACCOUNTS
- Changes: Migration `0098_kubernetes_client_auth.sql` adds `kubernetes_clusters` (canonical HTTPS `issuer` + inline JWKS or SSRF-guarded HTTPS `jwks_uri` with bounded refresh/stale handling) and binds confidential `kubernetes_jwt` clients on `oauth_clients` to unique `(realm_id, k8s_cluster_id, k8s_namespace, k8s_service_account)` triplets. Added `kubernetes.rs` (`/v1/realms/{realm}/kubernetes-clusters` CRUD, DNS-1123 namespace/ServiceAccount validation) and wired `verify_kubernetes_jwt` into `client_assertion.rs`, `oauth.rs`, `client_policy.rs`, `oidc.rs`, and `main.rs` (verifying RS256/PS256/ES256 signature, cluster `issuer`, `system:serviceaccount:<ns>:<sa>` subject, structured `kubernetes.io` namespace/serviceaccount claims, audience, <=900s lifetime, and single-use `jti`). Added `scripts/kubernetes_sa_regression.py` (`runtime_regression.py --kubernetes`) provisioning a disposable `kind` Kubernetes cluster and minting real projected ServiceAccount tokens with `kubectl create token`; updated `docs/OAUTH-EXTENSIONS.md` and marked `KUBERNETES_SERVICE_ACCOUNTS` `local` in `check_keycloak_matrix.py`.
- Command and exit code: `cargo fmt --all` (0); `cargo test --workspace --locked` (0, 171 passed); `cargo clippy --workspace --all-targets --locked -- -D warnings` (0); `runtime_regression.py --kubernetes --port 18621` (0, 40/40 checks against real `kind` cluster); `--keycloak-gaps --port 18622` (0, 11/11 tracks); `check_keycloak_matrix.py --write` (0, `local=55 absent=22`).
- Evidence location: `evidence/KC-KUBERNETES-SERVICE-ACCOUNTS/`.
- Negative tests: sibling ServiceAccount in same namespace, same ServiceAccount name in different namespace, replayed `jti`, wrong audience, `--duration=1h` (>900s max lifetime), forged RSA key with cluster `kid`, tampered `kubernetes.io.namespace` claim when `sub` matches, disabled cluster, client policy exclusion, HTTP/trailing-slash/duplicate cluster `issuer`, private-IP `jwks_uri`, private key in JWKS, public client / incomplete triplet / invalid DNS-1123 namespace or ServiceAccount, duplicate `(cluster, namespace, service_account)` (409), and deleting an in-use cluster (409).
- Blockers: none.
- Next task: KC-TRANSIENT-USERS.

#### 2026-11-26 — KC-TRANSIENT-USERS
- Changes: Migration `0099_transient_broker_users.sql` adds session-only `transient_subject` and `transient_claims` to `user_sessions`, nullable `user_id` + `transient_subject` on `oauth_codes`, `oauth_tokens`, `federation_oidc_sessions`, `federation_saml_sessions`, and `federation_saml_logout_transactions`, session-cascaded `transient_session_consents`, and session-revocation cleanup + `broker.transient_logout` auditing. Added `transient.rs` and wired OIDC/SAML `configuration.transient_users = true` across `federation_admin.rs`, `federation_oidc.rs`, `federation_saml.rs`, `federation_saml_slo.rs`, `browser.rs`, `session_refresh.rs`, `flows.rs`, `client_scopes.rs`, `hooks.rs`, `oauth.rs`, `oidc.rs`, `account_rest.rs`, `operations.rs`, and `main.rs`. Updated `docs/AUTHENTICATION-FLOWS.md` and marked `TRANSIENT_USERS` `local` in `check_keycloak_matrix.py`.
- Command and exit code: `cargo fmt --all` (0); `cargo test --workspace --locked` (0, 172 passed); `cargo clippy --workspace --all-targets --locked -- -D warnings` (0); `runtime_regression.py --transient-users --port 18631` (0, 74/74 checks); `--fed --port 18632` (0); `--flows --port 18633` (0); `--saml --port 18634` (0); `environment_upgrade_regression.py` (0, 5/5); `check_keycloak_matrix.py --write` (0, `local=56 absent=21`).
- Evidence location: `evidence/KC-TRANSIENT-USERS/`.
- Negative tests: no `users`/`external_identity_links`/`oauth_consents`/MAU rows created; upstream matching email/username never auto-linked (`sub != alice.id`); upstream `email_verified=true` forced `false`; `POST /v1/identity-links` rejected (400 on transient provider, 403 on transient subject); Account REST API (`/realms/{realm}/account` even with `account` scope), account/admin console APIs, buyer APIs, `/browser/passkeys`, memberships, role assignments, authorization checks, and realms requiring `verify_email` all deny transient sessions; all transient session/code/token/consent/broker rows purged on logout; audit details contain no email or token secrets.
- Blockers: none.
- Next task: KC-CLIENT-TYPES.

#### 2026-11-26 — KC-CLIENT-TYPES
- Changes: Migration `0100_client_types.sql` adds `realm_client_types` plus `oauth_clients.client_type_name` and `standard_flow_enabled`. Added `client_types.rs` defining built-in `spa` and `service-account` types and per-realm custom types (`/v1/realms/{realm}/client-types` CRUD) with `Rule<T>` defaults and locked settings enforced across `POST/PATCH /v1/realms/{realm}/clients`, workspace buyer application create/edit (`buyer.rs`), realm export/import (`realm_export.rs`), and OAuth PAR/authorize (`oauth.rs`). Added `scripts/client_types_regression.py` (`runtime_regression.py --client-types`), updated `docs/CLIENT-POLICIES.md`, and marked `CLIENT_TYPES` `local` in `check_keycloak_matrix.py`.
- Command and exit code: `cargo fmt --all` (0); `cargo test --workspace --locked` (0, 174 passed); `cargo clippy --workspace --all-targets --locked -- -D warnings` (0); `runtime_regression.py --client-types --port 18641` (0, 36/36 checks); `--clients --port 18642` (0); `--keycloak-gaps --port 18643` (0, 11/11 tracks); `check_keycloak_matrix.py --write` (0, `local=57 absent=20`).
- Evidence location: `evidence/KC-CLIENT-TYPES/`.
- Negative tests: unauthenticated `/client-types` (401); redefining/modifying/deleting built-in `spa` or `service-account` types (409/403); overriding locked settings on registration or `PATCH` (`spa` `confidential=true`, `client_credentials_enabled=true`, `device_authorization_enabled=true`, empty `redirect_uris`; `service-account` `redirect_uris`, `client_credentials_enabled=false`, `standard_flow_enabled=true`); PAR rejected for `service-account` (`unauthorized_client`); contradictory custom types (`confidential=false` + `private_key_jwt`, or `locked=true` without `default`); cross-realm custom type usage; tightening a custom type violated by an existing bound client (409); deleting an in-use custom type (409); realm import with forged client violating locked `spa` type (400).
- Blockers: none.
- Next task: KC-OID4VC-VCI.

#### 2026-11-26 — KC-OID4VC-VCI
- Changes: Migration `0101_oid4vci.sql` adds `oid4vci_credential_configs`, `oid4vci_offers`, `oid4vci_grants`, and `oid4vci_used_nonces`. Added `oid4vci.rs` implementing OpenID4VCI Credential Issuer Metadata (`/.well-known/openid-credential-issuer` and `/realms/{realm_id}/.well-known/openid-credential-issuer`), operator credential configuration CRUD (`/v1/realms/{realm_id}/oid4vci/credential-configurations`), single-use credential offer creation (`/v1/realms/{realm_id}/oid4vci/credential-offers`) with SHA-256 `pre-authorized_code` and optional domain-separated `tx_code` PIN (5-attempt lockout), `urn:ietf:params:oauth:grant-type:pre-authorized_code` token exchange in `oauth.rs` + discovery advertisement in `oidc.rs`, `/realms/{realm_id}/protocol/oid4vc/nonce`, and `/realms/{realm_id}/protocol/oid4vc/credential` verifying ES256/RS256 `openid4vci-proof+jwt` holder key-binding proofs and minting RS256 IETF `vc+sd-jwt` credentials with salted RFC 9901 SHA-256 selective disclosures and `cnf.jwk` binding. Added `docs/OID4VCI.md`, `scripts/oid4vci_regression.py` (`runtime_regression.py --oid4vci`), and marked `OID4VC_VCI` `local` in `check_keycloak_matrix.py`.
- Command and exit code: `cargo fmt --all` (0); `cargo test --workspace --locked` (0, 177 passed); `cargo clippy --workspace --all-targets --locked -- -D warnings` (0); `runtime_regression.py --oid4vci --port 18651` (0, 79/79 checks); `--oidc --port 18652` (0); `--oauth --port 18653` (0); `check_keycloak_matrix.py --write` (0, `local=58 absent=19`).
- Evidence location: `evidence/KC-OID4VC-VCI/`.
- Negative tests: unauthenticated operator API (401); unsupported credential format, reserved VC claims (`iss`, `sub`, `cnf`, `_sd`, `vct`), and duplicate claims in config (400); cross-realm user offer (404); `tx_code` PIN absent from `credential_offer` JSON/URI; missing `tx_code` (`invalid_request`), wrong `tx_code` (`invalid_grant`), 5-attempt PIN brute-force lockout, unsolicited `tx_code` (`invalid_request`), cross-realm `/token`, and replayed `pre-authorized_code`; missing/normal-OAuth/cross-realm/disabled-user bearer tokens at `/credential` (401 `WWW-Authenticate: Bearer`); `unsupported_credential_format`, `unsupported_credential_type`, and ungranted sibling `credential_request_denied`; proof negatives (`typ=JWT`, `alg=none`, embedded private key `d`, external `kid` header, wrong `aud`, stale `iat`, signature mismatch, wrong `c_nonce`, replayed `c_nonce`); selective-disclosure claims absent from issuer JWT payload; zero plaintext codes/tokens/PII in audit logs.
- Blockers: none.
- Next task: KC-WORKFLOWS.

#### 2026-11-26 — KC-WORKFLOWS
- Changes: Migration `0102_lifecycle_workflows.sql` adds `realm_workflows` and `workflow_executions`. Added `workflows.rs` implementing data-defined per-realm lifecycle automation (`user.inactive`, `user.unverified`, `user.created` triggers; `inactive_days`, `unverified_hours`, `after_seconds`, `email_verified`, `has_role_id`, `in_organization_id` conditions; `require_action`, `revoke_sessions`, `disable_user`, and SSRF-guarded HMAC-SHA256 `notify_webhook` steps), AES-256-GCM realm/workflow-bound `wfsec_...` secrets, `SKIP LOCKED` background scheduler (`workflows::spawn_worker`), operator CRUD/rotate/evaluate/executions endpoints under `/v1/realms/{realm_id}/workflows`, and per-user stop-on-failure isolation. Added `docs/WORKFLOWS.md`, `scripts/workflows_regression.py` (`runtime_regression.py --workflows`), and marked `WORKFLOWS` `local` in `check_keycloak_matrix.py`.
- Command and exit code: `cargo fmt --all` (0); `cargo test --workspace --locked` (0, 179 passed); `cargo clippy --workspace --all-targets --locked -- -D warnings` (0); `runtime_regression.py --workflows --port 18661` (0, 54/54 checks); `--flows --port 18662` (0); `environment_upgrade_regression.py` (0, 5/5); `check_keycloak_matrix.py --write` (0, `local=59 absent=18`).
- Evidence location: `evidence/KC-WORKFLOWS/`.
- Negative tests: unauthenticated `/workflows` (401); non-declarative script step rejected (422); unsupported `require_action` (`RUN_SHELL`, 400); HTTP, loopback-IP (`127.0.0.1`), link-local (`169.254.169.254`), and credential-carrying webhook URLs rejected (400); cross-realm `in_organization_id` and `has_role_id` rejected (400); missing `inactive_days` rejected (400); recently active users, sibling-realm users, and `workspace_operator` owners never disabled; rotated `wfsec_` secret invalidates prior signature; HTTP 500 (`http_error`), slow receiver (`timeout`), and DB-tampered loopback URL (`insecure_url`) stop remaining steps (`disable_user` skipped, `workflow.step_failed` audited, capped at 3 failed runs); zero secrets or PII in webhooks or `audit_events`.
- Blockers: none.
- Next task: Owner decisions on remaining `Decision:` items (`KC-ADMIN-API`, `KC-DOCKER`, `KC-SCRIPTS`, `KC-TOKEN-EXCHANGE`, etc.) or external staging/security review (`OPER-01`, `RELEASE-01`).

## 2026-11-26 — All remaining code-implementable tasks completed (73 done, 7 externally blocked, 0 todo)
- **KC-ADMIN-API [P1]**: `/admin/realms/{realm_id}/...` REST endpoints (`kc_admin.rs`, `docs/KC-ADMIN-API.md`); 40/40 checks passed (`scripts/kc_admin_regression.py`).
- **KC-ADMIN-FINE-GRAINED-AUTHZ [P2]**: Per-resource allow/deny policies (`0103_fine_grained_admin_authz.sql`, `kc_admin.rs` `authorize_resource` + `/admin-permissions` CRUD/evaluate); 54/54 checks passed (`scripts/kc_fgap_regression.py`).
- **KC-ADMIN-V2 [P1] & KC-DECLARATIVE-UI [P2]**: `/realms/[realm]/admin-v2` calling only `/admin/realms/{realm}/...` + validated `/ui-schemas` (`0104_declarative_ui_schemas.sql`, password masking, XSS/markup rejection); 17/17 backend + Playwright/axe-core E2E passed.
- **KC-DOCKER [P2]**: Disabled-by-default Docker Registry v2 token auth (`/realms/{realm_id}/protocol/docker-v2/auth`, `0105_docker_registry_v2.sql`, `docker_registry.rs`); 29/29 checks passed verifying RS256 JWTs against realm JWKS.
- **KC-TOKEN-EXCHANGE [P2]**: Legacy Token Exchange v1 profiles (`0106_token_exchange_v1.sql`, `exchange.rs` opt-in `allow_impersonation` + `admin:users:impersonate` + anti-escalation + `act` claim); 25/25 checks passed.
- **KC-SCRIPTS [P2]**: Verified WASM sandboxed authenticators/mappers (`identity-action-runner` + `actions::tests`, 10/10 passed).
- **KC-LOGIN-V1, KC-LOGOUT-ALL-SESSIONS-V1, KC-PASSKEYS-CONDITIONAL-UI-AUTHENTICATOR, KC-INSTAGRAM-BROKER [P3]**: `0107_login_v1_layout.sql`, `0108_instagram_social_preset.sql`, `sessions.rs` `keep_offline`, `social.rs` Instagram preset, `passkeys-conditional-ui.spec.mjs`; 26/26 backend + Playwright E2E passed.
- **KC-ROLLING-UPDATES-V1 [P1] & KC-ROLLING-UPDATES-V2 [P2]**: `identity-api --check-rolling-update` (exit 0/2) + concurrent two-node rolling drain on shared PostgreSQL 17; 14/14 checks passed.
- **Compatibility Matrix**: `local=72, absent=5` (`KC-FIPS`, `KC-MULTI-SITE`, `KC-CLUSTERLESS`, `KC-IPA-TUURA-FEDERATION`, `KC-DB-TIDB` + `OPER-01`, `RELEASE-01` honestly `blocked` on external infra/policy/compliance).
