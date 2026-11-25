# Keycloak compatibility

This is the comparison inventory for one pinned Keycloak release. It is not a claim that this server replaces that release, speaks its admin API, or holds an OIDC or SAML certification.

## Pin

| | |
|---|---|
| Version | `26.4.2` |
| Git tag | `26.4.2` |
| Git commit | `60dc235ca35db219c25f4ae601d5b91a9a7d31ee` |
| Image | `quay.io/keycloak/keycloak:26.4.2` |
| Image digest | `sha256:3617b09bb4b7510a8d8d9b9fc5707399e2d70688dbcc2f8fb013a144829be1b9` |
| Image created | 2025-10-23T07:02:18Z |
| Feature list | `common/src/main/java/org/keycloak/common/Profile.java at tag 26.4.2` |
| Digest observed | 2026-11-02 |

The image pin is a written reference. The SAML and external-OIDC suites start `target/debug/reference_idp` and do not pull or run that image.

## How to read a row

- **interoperated** means a disposable suite talked to the pinned image. No current row uses it.
- **local** means the behavior is implemented and tested on this server, including the Rust reference IdP.
- **absent** means it is not implemented.

Every row states the difference. An interoperated or local row also cites evidence that is in this repository.

Unlimited-depth organizations are an intentional product extension. They are not Keycloak's realm organizations.

## Server features

These are the features declared in the pinned `Profile.java`, in that file's order.

| Feature | Keycloak type | Here | Evidence | Difference |
|---|---|---|---|---|
| Authorization Service | DEFAULT | local | `evidence/KC-GAPS/checks.json` | Realm administrators define resources, scopes, role or attribute policies, and permissions, and evaluate a decision for a user through the buyer API. Unknown resources and scopes deny. There are no UMA tickets, RPTs, resource-server token endpoint decisions, aggregated policies, or Keycloak policy JSON. |
| Account Management REST API | DEFAULT | local | `evidence/KC-GAPS/checks.json`<br>`scripts/fixtures/keycloak-26.4.2-account.json` | `/realms/{realm}/account` profile, sessions, devices, credentials, linked accounts, applications and consent with Keycloak paths, JSON shapes and status codes, checked against recorded Keycloak 26.4.2 responses (track 10 of the checks). Bearer token with the `account` scope in place of the `account` audience. No groups, UMA resources or link initiation. See `docs/ACCOUNT-API.md`. |
| Account Console version 3 | DEFAULT | local | `evidence/KC-ACCOUNT-V3/results.json` | `/realms/{realm}/account/` pages (personal info, signing in, device activity, linked accounts, applications) use only the Account REST API with a PKCE token for the built-in `account-console` client. No credential set-up actions, groups or resources pages; MUI look, not PatternFly. See `docs/ACCOUNT-CONSOLE.md`. |
| Fine-Grained Admin Permissions | PREVIEW | absent |  | Fine-grained admin permissions v1 is not implemented. The local admin checks are a different organization-scoped model. |
| Fine-Grained Admin Permissions version 2 | DEFAULT | local | `evidence/ADMIN-01/regressions.json` | Admin calls need an organization-scoped admin permission, subtree reach, containment, and outranking. That is not the Keycloak FGAP v2 schema or admin UI. |
| Admin API | DEFAULT | absent |  | The operator /v1 routes are not the Keycloak Admin REST API, and tenant consoles reject that bearer. |
| New Admin Console | DEFAULT | absent |  | The admin console is this server's own shell. It is not the Keycloak admin console. |
| New Login Theme | DEFAULT | local | `evidence/KC-LOGIN-V2/results.json`<br>`evidence/KC-GAPS/checks.json` | Interactive login pages (login, register, reset, OTP, WebAuthn, consent, error, info, update-profile, terms) render with a PatternFly 5 Login v2 centered card look (`keycloak.v2`) or optional two-column split layout, and apply the realm's installed theme package (CSS, colors, logo, favicon, per-locale text overrides) through `/browser/login-config`, `/browser/theme-context`, and server screen payloads. FreeMarker templates, scripts, and Keycloak theme JARs are not used. See `docs/THEMES.md`. |
| Legacy Login Theme | DEPRECATED | absent |  | Login pages are this server's own templates. Neither the new nor the legacy Keycloak login theme is shipped. |
| WYSIWYG theme configuration tool | EXPERIMENTAL | local | `evidence/KC-QUICK-THEME/results.json`<br>`evidence/KC-QUICK-THEME/runtime-results.json` | The dashboard Branding page provides a Quick Theme visual editor (and Customize on installed themes) that edits colors, layout (`keycloak.v2` or `split`), PNG logo, PNG/ICO favicon, sanitized CSS, and per-locale text overrides with a live preview across all 10 login page types in a scriptless CSP-locked iframe, and downloads or installs/applies a standard login theme package. FreeMarker templates, scripts, and Keycloak theme JARs are not offered. See `docs/THEMES.md`. |
| Docker Registry protocol | DISABLED_BY_DEFAULT | absent |  | Not implemented. No local substitute is claimed for this Keycloak feature. |
| Ability for admins to impersonate users | DEFAULT | local | `evidence/KC-GAPS/checks.json` | An administrator with admin:users:impersonate and a loa:2 session can start a 30-minute session as a user they outrank. Their own session ends. The impersonated session carries amr impersonation, is read-only in the console APIs, and cannot change factors. There is no impersonator token claim and no operator API path. Token exchange still refuses impersonation. |
| Write custom authenticators using JavaScript | PREVIEW | absent |  | Protocol mappers are the two built-in kinds. JavaScript authenticators and script mappers are rejected. |
| Token Exchange Service | PREVIEW | absent |  | The preview token-exchange grant is not implemented. The local exchange is a separate constrained profile. |
| Standard Token Exchange version 2 | DEFAULT | local | `evidence/EXT-01/regressions.json` | Exchange is one hop between allowlisted confidential clients in the same realm and tenant. It cannot expand scope, impersonate, accept an external token, or chain. |
| External to Internal Token Exchange version 2 | EXPERIMENTAL | local | `evidence/KC-TOKEN-EXCHANGE-EXTERNAL-INTERNAL-V2/summary.json` | A confidential client exchanges a JWT or ID token signed by an OIDC provider of its realm (`subject_issuer` = provider alias) for its own access token. It needs an explicit permission for that provider. The token is verified against the provider JWKS (RS256, issuer, audience = broker client id, expiry, azp), is accepted once, and maps only to an explicitly linked enabled user; email is never used. No refresh or ID token is issued. Opaque external tokens, SAML and OAuth 2.0 social presets are not accepted, and permissions are a /v1 operator API, not Keycloak fine-grained permissions. |
| W3C Web Authentication (WebAuthn) | DEFAULT | local | `evidence/MFA-01/regressions.json` | WebAuthn registration and assertion were tested locally with a software authenticator. A Keycloak WebAuthn ceremony was not part of the suite. |
| Client configuration policies | DEFAULT | local | `evidence/KC-GAPS/checks.json` | A realm policy can require confidential clients, restrict client authentication methods, require PAR, and require DPoP. It applies to every client at registration and on each request, and lists clients that no longer comply. There are no conditions, profiles, PKCE or redirect executors, or FAPI profiles. |
| OpenID Connect Client Initiated Backchannel Authentication (CIBA) | DEFAULT | local | `evidence/EXT-01/regressions.json` | CIBA is poll-only. The user approves in this server's browser with password and TOTP. There is no ping or push backchannel. |
| OAuth 2.0 Pushed Authorization Requests (PAR) | DEFAULT | local | `evidence/EXT-01/regressions.json` | PAR stores the authorize request for a confidential client. Request-object JWTs and remote request URIs are rejected. |
| Dynamic OAuth 2.0 scopes | EXPERIMENTAL | local | `evidence/KC-DYNAMIC-SCOPES/summary.json` | A client scope with a parameter pattern is dynamic: it is requested as `name:parameter`, only as an optional assignment, and the parameter must fully match the pattern (anchored, size-limited regex) within `[A-Za-z0-9_.-]{1,64}`. The parameterized scope is consented per value and reaches the token response and introspection. Dynamic scopes carry no protocol mappers, are not listed in discovery, and are dropped by token exchange. Keycloak's `is.dynamic.scope` attributes and `*` regexp syntax are not used; this is the /v1 operator API. |
| Client Secret Rotation | PREVIEW | local | `evidence/GAP-SECRET-ROTATION/secret-rotation.json` | An owner rotates a client secret from the buyer API and may keep the previous secret valid for up to 7 days, or end that window early. Only one previous secret is kept. There are no Keycloak client policies, executors, or scheduled automatic rotation. |
| Step-up Authentication | DEFAULT | local | `evidence/MFA-01/regressions.json` | Step-up raises ACR to loa:2 with an enrolled factor and, in the browser, retires that browser's lower-assurance session. Keycloak's step-up condition API is not implemented. |
| Authenticates client based on assertions issued by identity provider | PREVIEW | local | `evidence/KC-CLIENT-AUTH-FEDERATED/summary.json`<br>`evidence/KC-CLIENT-AUTH-FEDERATED/runtime-results.json` | Confidential clients registered with `token_endpoint_auth_method` = `federated_jwt` (`federated_idp_alias` and `federated_subject`) authenticate across token, PAR, device, CIBA, introspection, revocation and exchange endpoints using JWT assertions (`RS256`, `PS256`, `ES256`) signed by an enabled external OIDC identity provider of the same realm. Discovery and JWKS are resolved over the SSRF-guarded client; `iss` (provider issuer), `sub` (`federated_subject`), `aud`, `iat`, `exp` (<= 300 s), `nbf`, and single-use `jti` are enforced. Configured on `/v1/clients`, not the Keycloak Admin REST API. See `docs/OAUTH-EXTENSIONS.md`. |
| SPIFFE trust relationship provider | PREVIEW | local | `evidence/KC-SPIFFE/summary.json`<br>`evidence/KC-SPIFFE/runtime-results.json` | Operators register SPIFFE trust domains per realm (`/v1/realms/{realm}/spiffe-trust-domains`) with an inline SPIFFE bundle (`spire-server bundle show -format spiffe`) or an SSRF-guarded HTTPS `bundle_endpoint` cached in PostgreSQL, and bind confidential `spiffe_jwt` clients to an exact `spiffe://<trust-domain>/<path>` ID. Clients authenticate with `urn:ietf:params:oauth:client-assertion-type:jwt-spiffe` (or `jwt-bearer`) JWT-SVIDs verified against `jwt-svid`/`sig` keys (`x509-svid` CA entries skipped), enforcing `sub`, `aud`, `exp` (<= 300 s), and single-use `jti` when present; verified against a disposable official `spire-server` 1.11.2 container. See `docs/OAUTH-EXTENSIONS.md`. |
| Kubernetes service accounts trust relationship provider | EXPERIMENTAL | absent |  | Not implemented. No local substitute is claimed for this Keycloak feature. |
| Kerberos | DEFAULT | local | `evidence/KERB-01/regressions.json` | SPNEGO is accepted with MIT GSSAPI against a disposable MIT KDC. It is not Keycloak's Kerberos user federation, and a domain-joined browser was not tested. |
| Recovery codes | DEFAULT | local | `evidence/MFA-01/recovery-codes.json` | Users generate a set of single-use recovery codes stored as hashes and may use one in place of a second factor. It is this server's MFA step, not Keycloak's recovery-codes authenticator or required action. |
| Update Email Action | DEFAULT | local | `evidence/KC-GAPS/checks.json` | Changing a verified email stores it as pending and mails a one-hour, single-use link bound to that pending address. The address changes only when the link is confirmed from an allowed origin. It is the account console path, not Keycloak's UPDATE_EMAIL required action. |
| FIPS 140-2 mode | DISABLED_BY_DEFAULT | absent |  | Not implemented. No local substitute is claimed for this Keycloak feature. |
| OAuth 2.0 Demonstrating Proof-of-Possession at the Application Layer | DEFAULT | local | `evidence/EXT-01/regressions.json` | DPoP is ES256 only, without server nonces. UserInfo checks the proof. Other resource servers are not included. |
| OAuth 2.0 Device Authorization Grant | DEFAULT | local | `evidence/EXT-01/regressions.json` | Device authorization is off unless the client opts in. Approval is a browser form on this server, not a Keycloak device page. |
| Transient users for brokering | EXPERIMENTAL | absent |  | An unlinked upstream identity gets no session until an administrator links it. Transient broker users are not created. |
| Multi-site support | DISABLED_BY_DEFAULT | absent |  | A disposable two-process failover shares one PostgreSQL database. Multi-site replication is not implemented. |
| Store all session data, work cache and login failure data in an external Infinispan cluster. | EXPERIMENTAL | absent |  | Not implemented. No local substitute is claimed for this Keycloak feature. |
| Client Types | EXPERIMENTAL | absent |  | Not implemented. No local substitute is claimed for this Keycloak feature. |
| Hostname Options V2 | DEFAULT | local | `evidence/KC-GAPS/checks.json` | Frontend URL (`OIDC_ISSUER_BASE`), dynamic backchannel URLs from trusted proxy headers (`forwarded` or `xforwarded`, trusted addresses only), and admin console origin (track 9 of the checks). Always hostname-strict; the bare `Host` header is never used. See `docs/HOSTNAME.md`. |
| Persistent online user sessions across restarts and upgrades | DEFAULT | local | `evidence/OPER-01/regressions.json` | Sessions are PostgreSQL rows. A disposable exercise served one session from a second API process and again after a snapshot restore. That is not Keycloak's Infinispan persistent-session feature, and production database failover is not evidenced. |
| Support for the OID4VCI protocol as part of OID4VC. | EXPERIMENTAL | absent |  | Not implemented. No local substitute is claimed for this Keycloak feature. |
| OpenTelemetry Tracing | DEFAULT | local | `evidence/OBS-OTEL/checks.json` | Request spans are exported as OTLP/HTTP JSON when OTEL_EXPORTER_OTLP_ENDPOINT is set, continue a valid W3C traceparent, honor its sampled flag, and carry route templates only. There is no OTLP gRPC, no database or outbound-call child spans, and no OpenTelemetry SDK. |
| declarative ui spi | EXPERIMENTAL | absent |  | Not implemented. No local substitute is claimed for this Keycloak feature. |
| Organization support within realms | DEFAULT | local | `evidence/AUTHZ-01/regressions.json` | Organizations are an unlimited-depth tree inside a tenant, with local or subtree role scope. That is an intentional extension, not Keycloak realm organizations, domains, or organization identity providers. |
| Passkeys | DEFAULT | local | `evidence/MFA-01/regressions.json` | Passkey registration and sign-in were tested in Chrome with a software authenticator. Conditional UI and a Keycloak passkey ceremony were not tested. |
| Passkeys conditional UI authenticator | DEPRECATED | absent |  | Passkeys are an explicit ceremony. The deprecated conditional-UI authenticator is not implemented. |
| Collect metrics based on user events | DEFAULT | local | `evidence/OBS-OTEL/checks.json` | Operator-only Prometheus counters count password and passkey sign-in success and failure, MFA attempts, token issue, refresh and validation, and session creation, refresh, expiry and logout. Counters are per process and have no realm or client labels. |
| IPA-Tuura user federation provider | EXPERIMENTAL | absent |  | Not implemented. No local substitute is claimed for this Keycloak feature. |
| Logout all sessions logs out only regular sessions | DEPRECATED | absent |  | A signed-in user can revoke every one of their sessions. That local API is not this deprecated Keycloak logout flag. |
| Rolling Updates | DEFAULT | absent |  | Not implemented. No local substitute is claimed for this Keycloak feature. |
| Rolling Updates for patch releases | PREVIEW | absent |  | Not implemented. No local substitute is claimed for this Keycloak feature. |
| Workflows | EXPERIMENTAL | absent |  | Authentication is a fixed set of realm policy flags. There is no workflow engine and no configurable execution graph. |
| Mapped Diagnostic Context (MDC) information in logs | PREVIEW | local | `evidence/KC-LOG-MDC/summary.json` | `LOG_MDC_ENABLED` and `LOG_MDC_KEYS` add an `mdc` object to request log lines with tenantId, realmId, clientId, userId and sessionId where known; ids only, never tokens or personal data. Keycloak's realmName, org and authentication-session keys are not offered. See `docs/OBSERVABILITY.md`. |
| TiDB database type | EXPERIMENTAL | absent |  | The only tested database is PostgreSQL. |
| Instagram Identity Broker | DEPRECATED | absent |  | Not implemented. No local substitute is claimed for this Keycloak feature. |

## Always-on product areas

These are product areas that Keycloak provides without a feature flag in that file.

| Area | Here | Evidence | Difference |
|---|---|---|---|
| Realms | local | `evidence/BASE-04/regressions.json` | A realm belongs to a tenant. There is no realm import, export, or theme. |
| Users and credentials | local | `evidence/BASE-04/regressions.json` | Username and email are unique inside a tenant. The password rule is 12 to 1024 bytes. There is no configurable user profile or password policy. |
| Groups, roles, and composites | local | `evidence/AUTHZ-01/regressions.json` | Groups form a tree, and roles can be composite or inherited from an ancestor group. This is not the Keycloak group-path or realm/client role admin model. |
| OAuth authorization code | local | `evidence/OAUTH-01/regressions.json` | Authorization code with S256, exact redirects, consent, confidential clients, and refresh rotation is tested locally. Client credentials, the implicit grant, the resource-owner password grant, and a Keycloak client adapter are not. |
| Client authentication | local | `evidence/GAP-PKJWT/private-key-jwt.json`<br>`evidence/KC-CLIENT-AUTH-FEDERATED/summary.json`<br>`evidence/KC-SPIFFE/summary.json` | Clients authenticate with a secret (Basic or post), client_secret_jwt (HS256, secret kept encrypted), private_key_jwt with an inline JWK set or a guarded HTTPS jwks_uri (RS256, PS256, ES256), federated_jwt assertions signed by an enabled OIDC identity provider in the same realm, or spiffe_jwt SPIFFE JWT-SVIDs verified against a realm SPIFFE trust domain bundle. X.509 mTLS is not implemented. |
| OIDC provider | local | `evidence/OIDC-01/regressions.json`<br>`evidence/TOKENS-01/regressions.json` | Discovery, RS256 JWKS overlap, ID-token claims, and UserInfo are checked with an independent library. This is not an OIDF certification, and Keycloak was not the relying party. |
| SAML service provider | local | `evidence/SAML-01/regressions.json`<br>`evidence/SAML-01/saml-runtime.json` | The Rust reference IdP signs HTTP-POST assertions and AES-256-GCM assertions. Parameterized canonicalization is rejected. Keycloak 26.4.2 is the written behavior reference. |
| SAML identity provider | local | `evidence/KC-GAPS/checks.json` | Registered service providers receive an RSA-SHA256 signed assertion by HTTP-Redirect AuthnRequest and HTTP-POST response. xmlsec1 verifies the signature against the metadata certificate. ACS must match registration. AuthnRequest signatures, encrypted assertions, attribute statements, IdP-initiated SSO, and SAML logout are not implemented. |
| SAML single logout | local | `evidence/SAML-02/regressions.json`<br>`evidence/SAML-02/saml-runtime.json` | The Rust reference IdP completes a front-channel logout chain for one SessionIndex. SOAP back-channel logout is not implemented. |
| SAML SP key rollover | local | `evidence/SAML-03/regressions.json`<br>`evidence/SAML-03/saml-runtime.json` | The Rust reference IdP keeps the last signing certificate, matching the Keycloak 26.4.2 importer. Keys are deployment-wide files, metadata is unsigned, and a single-certificate IdP must re-import when the signing key is promoted. |
| External OIDC broker | local | `evidence/FED-OIDC/regressions.json`<br>`evidence/FED-OIDC/environment.json` | The Rust reference IdP is the upstream issuer for authorization code, PKCE, a refused unlinked user, and RP-initiated logout. Back-channel logout and email linking are not implemented. |
| First broker login | local | `evidence/FED-OIDC/environment.json`<br>`evidence/FLOWS-01/regressions.json` | An unlinked upstream user gets a browser link step and no session. The link step is password plus TOTP. There are no identity-provider mappers and email is not trusted. |
| LDAP federation | local | `evidence/LDAP-01/regressions.json` | Read-only LDAPS sync was tested with disposable OpenLDAP. It is not Keycloak's LDAP provider, and a live Active Directory was not used. |
| Sessions and logout | local | `evidence/MFA-01/regressions.json` | Sessions last one hour and can be listed, revoked one by one, or revoked together. Browser logout revokes bound tokens. This is not Keycloak's SSO session admin model. |
| Client scopes and protocol mappers | local | `evidence/CLIENTS-01/regressions.json` | Mappers are user_property and realm_roles. Consent and a role policy are enforced in the signed ID token and again at UserInfo. Script mappers are not available. |
| Authentication flows | local | `evidence/FLOWS-01/regressions.json` | OTP, verify-email, terms, and recovery are realm policy flags. They are enforced at the OAuth authorize and token endpoints, not through a Keycloak flow editor. |
| Required actions | local | `evidence/FLOWS-01/regressions.json` | The actions are UPDATE_PASSWORD, CONFIGURE_TOTP, UPDATE_PROFILE, VERIFY_EMAIL, and TERMS_AND_CONDITIONS. There is no required-action SPI. |
| Admin console | local | `evidence/ADMIN-01/regressions.json` | The admin console accepts only a browser session and organization-scoped admin permissions. Provisioning stays on the operator API. The Keycloak admin console is not reproduced. |
| Account console | local | `evidence/ADMIN-01/regressions.json` | The account console edits the signed-in user's profile, password, sessions, passkeys, and links. It is not the Keycloak account console. |
| Events and auditing | local | `evidence/SEC-01/regressions.json`<br>`evidence/OPER-01/audit-checks.json` | New audit rows record actor_kind operator or user. Ordinary update, delete, and truncate are rejected. Coverage is still incomplete, this is not an external tamper-evident sink, and there is no Keycloak admin event browser. |
| Brute-force protection | local | `evidence/BASE-04/regressions.json` | Login and recovery are throttled per account. There is no per-IP limit and no Keycloak brute-force mode. |
| Themes | local | `evidence/KC-GAPS/checks.json` | Owners install versioned login theme packages (CSS, colors, logo, favicon, per-locale text) and select one per realm. Templates, scripts, inheritance, and account, admin or email theme types are not supported, and Keycloak theme JARs cannot be imported. |
| Realm import and export | local | `evidence/KC-GAPS/checks.json` | A versioned JSON bundle carries roles, client scopes with mappers, and clients without secrets. Import only creates missing objects and generates new client secrets. Workspace-operator roles are operator-only. Users, credentials, and the Keycloak realm JSON format are not supported. |
| SCIM | local | `evidence/SCIM-01/regressions.json` | Keycloak 26.4.2 has no SCIM server feature. This server exposes a user-only SCIM API on the operator bearer. It is not an RFC 7644 certification. |

## Re-check

`python3 scripts/check_keycloak_matrix.py` fails if a pinned feature is missing, a cited file is missing, a row has no difference, or this page drifts from `evidence/COMPAT-01/matrix.json`.
