# Implementation status (27 October 2026)

This page is the snapshot from that date. The current comparison inventory is [KEYCLOAK-COMPATIBILITY.md](KEYCLOAK-COMPATIBILITY.md).

## Implemented as Rust source (uncompiled in this environment)
- Unlimited-depth parent-linked organizations and tenant parent validation.
- Organization reparenting with cross-tenant and cycle prevention.
- Tenant-scoped user registration (profile-only; **not authentication**).
- Organization membership creation and active status.
- Role assignment validation requiring active local membership and an enabled user.
- Scoped permission checking (`local` / `subtree`) denying disabled users or inactive membership.
- Local-only demonstration HTTP API and unit tests.
- Initial PostgreSQL schema proposal (not connected or migrated automatically).

## Not implemented
- Persistence integration, real tenant provisioning, admin authentication and actor authorization.
- Password credentials, recovery, MFA, WebAuthn/passkeys, login/logout and secure sessions.
- OAuth 2.0/OIDC endpoints, PKCE, signing/JWKS, token issuance/refresh/revocation.
- SAML, LDAP/AD, Kerberos, identity brokering, social login and SCIM.
- Composite roles, groups, inheritance boundaries, resource authorization policy engine.
- Admin/account consoles, themes, email, webhooks, plugins and billing.
- Production audit enforcement, anti-CSRF, rate limits, secrets management, HA and compliance tests.

**Security:** The API is an unauthenticated demo bound to 127.0.0.1 only. Do not expose it or use for identity credentials, user-facing authentication or production access control. In-memory state is lost on restart. SQL schema is a design artifact, not a live persistence layer.

## Next acceptance criteria
1. Compile and test via `cargo fmt --all --check && cargo test --workspace`.
2. Add authenticated administrator context; remove all externally supplied actor trust.
3. Implement SQLx-backed transactions and integration tests using temporary PostgreSQL.
4. Integrate a proven OIDC implementation and independently validate against conformance tests.
5. Run complete threat modeling and third-party security audit before production.
