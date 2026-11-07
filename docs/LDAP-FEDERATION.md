# Read-only LDAP federation

LDAP-01 adds a TLS-verified asynchronous `ldap3` client and an atomic directory importer. Only LDAPS is accepted. The operator must allowlist the exact server host and port using `LDAP_ALLOWED_ENDPOINTS` (comma-separated LDAPS origins). Connections use normal certificate/hostname verification. `LDAP_CA_FILE` optionally supplies a PEM trust bundle for enterprise directories; it does not disable verification. Referrals are never followed.

Create a disabled provider with the existing administrator-only `POST /v1/identity-providers` API, protocol `ldap`, and public configuration such as:

```json
{
  "url": "ldaps://directory.example:636",
  "base_dn": "ou=people,dc=example,dc=org",
  "bind_dn": "cn=identity-reader,dc=example,dc=org",
  "username_attribute": "uid",
  "external_id_attribute": "entryUUID",
  "object_class": "inetOrgPerson",
  "page_size": 500
}
```

Supply the bind secret through `FEDERATION_LDAP_SECRET_<ALIAS>` (uppercase alias, hyphens replaced with underscores), using an actual secret manager in deployed environments. Never place it in provider configuration. Both bind DN and secret must be nonempty; anonymous/unauthenticated simple binds cannot authenticate users. Use the existing provider enable API after reviewing the configuration and allowlist.

`POST /v1/realms/{realm_id}/identity-providers/{alias}/ldap/sync` accepts `{"full":true}` or `{"full":false}` and requires the administrator credential. Results report created/updated/disabled entries and pages. The first incremental request becomes a full scan. Subsequent incremental scans use an inclusive `modifyTimestamp` watermark from observed entries, not the API server's clock. Equal timestamps are deliberately reprocessed. Only a successful full scan reconciles deletions; schedule full scans regularly. Network failures, unsupported/missing critical paging controls, referrals, malformed records, repeated cookies, mapping conflicts and size/time limits abort the transaction without deprovisioning users from a partial snapshot.

Mappings use `(provider_id, immutable external ID)`. `entryUUID` is canonicalized, while `objectGUID` uses the exact 16 bytes encoded as hex. `sAMAccountName`/`objectGUID`/`user` can be configured for AD-shaped entries. No identity is linked by username or email. A preexisting or duplicate case-folded username causes a conflict and rollback. Migration 0021 deliberately fails if legacy usernames already conflict after case folding; resolve ownership explicitly before retrying, never merge users automatically.

Imported users receive no roles, groups or memberships. API and browser password authentication bind as the exact DN associated with the imported identity, retaining existing MFA/session logic. LDAP-owned users cannot set a local password or fall back to local credentials. LDAP passwords are never stored in PostgreSQL.

`pwdAccountLockedTime` and the AD `userAccountControl` disabled bit deny access. A custom `disabled_attribute` and matching `disabled_value` may be specified together. Remote disable, deletion during full reconciliation, and disabling the provider disable mapped local users and revoke their sessions and pending MFA challenges. This implementation treats disable as monotonic: later sync does not reactivate a disabled local account. Deliberate administrator recovery is required; automatic reactivation/recovery UI is outside this task. Removing providers with imported identities is blocked by foreign keys, preventing orphaned accounts from falling back to local authentication.

Verification uses a uniquely named disposable OpenLDAP 2.4.57 container (`osixia/openldap:1.5.0`), a per-run CA, random credentials and isolated PostgreSQL. The old test-server image is an interoperability fixture, not a production deployment recommendation. Runtime keys/data remain under ignored `target/ldap-tests/`; containers and databases are removed by the harness. Run:

```sh
cargo build --workspace --locked --target-dir target
/tmp/identity-protocol-venv/bin/python scripts/runtime_regression.py --ldap
```

Production limitations: AD-shaped mapping is covered by unit tests, not a live Windows AD installation. StartTLS, Kerberos binds, directory writes, group synchronization, automatic reactivation, scheduling and password-change flows are not implemented here. HTTP Negotiate sign-in is a separate path (`docs/KERBEROS.md`). There is no claim of Keycloak parity, AD interoperability certification, or production readiness.

Client and fixture references: [ldap3 API](https://docs.rs/ldap3/0.12.1/ldap3/), [pinned OpenLDAP fixture](https://github.com/osixia/docker-openldap/tree/v1.5.0).
