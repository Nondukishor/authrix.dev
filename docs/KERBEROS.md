# Kerberos / SPNEGO sign-in

KERB-01 accepts one HTTP Negotiate token and lets MIT Kerberos GSSAPI validate it. The API then requires the negotiated mechanism to be Kerberos, and it signs in only a principal an administrator has linked. The negotiate endpoints never read a password, so a failed ticket cannot fall back to one.

## Provider configuration

Create a disabled provider with `POST /v1/identity-providers`, protocol `kerberos`. The configuration object has exactly two fields:

```json
{
  "kerberos_realm": "TEST.LOCAL",
  "service_principal": "HTTP/login.example@TEST.LOCAL"
}
```

The realm is uppercase ASCII. The service principal is `SERVICE/host@REALM` and its realm must match. Keytabs, passwords and extra keys are rejected. `first_login_flow` is rejected for Kerberos, the same as for LDAP. Enable the provider with the existing provider API after the process environment below is in place.

## Process environment

The keytab and `krb5.conf` are not stored in the database. The API process reads:

- `KRB5_CONFIG`: an absolute path to a file
- `KRB5_KTNAME`: `FILE:` plus an absolute path to the keytab

Paths must be absolute and must not contain `.` or `..` components. `krb5.conf` must set both `dns_lookup_kdc = false` and `dns_lookup_realm = false` (the last assignment wins; comments are ignored). If either file is missing or DNS lookup is left on, negotiate returns 503. There is no password fallback. One keytab is process-wide; it is not selected per tenant.

## Ticket acceptance

`POST /v1/login/negotiate` takes `{ "realm_id", "alias" }` and an `Authorization: Negotiate <base64>` header. Unknown JSON fields, including a password, are rejected. Any non-Negotiate authorization scheme is 401. A missing header is 401 with `WWW-Authenticate: Negotiate`.

GSSAPI (libgssapi against MIT Kerberos) accepts the token in one leg. Incomplete contexts are rejected. The negotiated mechanism must be Kerberos. The context must have mutual and replay flags set, must not be anonymous, and must return a non-empty mutual token. That token is sent back as `WWW-Authenticate: Negotiate`. The acceptor name must equal the configured service principal. The client name must be `user@REALM` in the configured realm, with no `/`, so a service principal cannot sign in as a user.

Before GSS runs, a token whose clear header is raw `NTLMSSP` or offers the NTLM OID without the Kerberos OID is rejected. A list that contains both, which Windows sends, is left to GSSAPI and still has to finish on Kerberos. GSS failures are a generic 401. Tickets and GSS error text are not logged.

A valid ticket for a principal with no row in `kerberos_identity_links` is 403 and creates no session. Links are explicit: `POST /v1/kerberos-links` with `{ realm_id, alias, user_id, principal }` on the operator API. Cross-tenant users are 404. A duplicate link is 409. Nothing is linked by username or email.

A Kerberos session is `amr: ["kerberos"]` at loa1. If the user has TOTP enrolled, negotiate returns an MFA challenge instead of a session. Completing it records `kerberos` and `otp` at loa2. Kerberos alone does not satisfy loa2.

`GET /realms/{realm}/broker/{alias}/kerberos?return_to=` is the browser entry. With no ticket it returns 401, `WWW-Authenticate: Negotiate`, and an HTML page with no password form and a link to the password login. A bad ticket returns the error status and does not repeat the challenge header. Success sets the session cookie, or the MFA cookie, and redirects.

Disabling the provider deletes sessions and pending MFA challenges for linked users. It does not disable the user, so a local password still works on `POST /v1/login` only.

## Verification

The suite builds `scripts/kerberos/Dockerfile` (`debian:bookworm-slim` with MIT `krb5-kdc`), starts a disposable KDC on `127.0.0.1:48088`, and obtains tickets with Homebrew `kinit` plus `kerberos_probe`. The acceptor `krb5.conf` sets `clockskew = 15`. A token held for 80 seconds, past that skew and past a one-minute ticket life, is rejected.

```sh
export PATH="/opt/homebrew/opt/pkgconf/bin:/opt/homebrew/opt/krb5/bin:$PATH"
export PKG_CONFIG_PATH="/opt/homebrew/opt/krb5/lib/pkgconfig"
cargo build --locked --bins --target-dir target
.venv/bin/python scripts/runtime_regression.py --kerberos
```

## Limits

There are no channel bindings; the local suite is loopback HTTP. Ticket life should stay short, and a TLS proxy should terminate browsers. Delegated credentials are ignored. There is no cross-realm trust, no automatic provisioning, and no per-tenant keytab. The browser suite sends a probe token; it does not drive a domain-joined browser. This is not a Keycloak user-storage or SPNEGO parity claim, and it is not a Kerberos interoperability certification.
