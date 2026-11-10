# Password policy (GAP-BREACHED-PW)

Tenant-wide rules, in `backend/crates/identity-api/src/security_policy.rs` and migration `0065_password_policy.sql`. Regression: `PG_BIN=… python3 scripts/password_policy_regression.py`.

## Rules

| Setting | Range | Default | Effect |
|---|---|---|---|
| `password_min_bytes` | 12–128 | 12 | Minimum length in bytes. The maximum is 1024 |
| `password_min_character_classes` | 1–4 | 1 | Distinct classes required among lowercase letters, uppercase letters, digits and symbols |
| `password_history` | 0–12 | 0 | The last N passwords, the current one included, cannot be reused. 0 turns history off |
| `breached_password_check` | `off`, `fail_open`, `fail_closed` | `off` | Have I Been Pwned check, with what to do when the check is unavailable |

**Where the rules apply.** Every new password goes through `check_password`:
- hosted sign-up;
- the account-console password change;
- email reset;
- the `UPDATE_PASSWORD` required action;
- users created by an admin.

**Where they don't apply.**
- The operator bootstrap endpoint `POST /v1/credentials/password` keeps its own 12-byte minimum.
- Passwords are not checked at login.

## Breached-password check

**Lookup.**
- The server computes SHA-1 of the password and sends only the first 5 hex characters to `GET {BREACHED_PASSWORD_RANGE_URL}{prefix}` with `Add-Padding: true`. The default URL is `https://api.pwnedpasswords.com/range/`.
- It compares the returned suffixes locally. Padding rows (count 0) never match.
- The request uses the guarded federation client: HTTPS, public addresses, no redirects, a bounded body and a 3-second timeout.

**Outcomes.**
- A breached password is always refused.
- If the lookup fails, `fail_closed` returns 503 and `fail_open` accepts the password.

**Audit.** Each check is audited as `password.breach_check` with `{source, outcome}`. Outcomes are `clean`, `breached`, `unavailable_allowed` and `unavailable_denied`. The record never holds the password, its hash or the prefix.

**Why it defaults to off.** A tenant opts in through the policy API, so deployments make no outbound calls unless asked.

## History

- `user_password_history` stores previous Argon2 hashes.
- A trigger on `user_credentials` records the old hash on every password update and keeps only the newest N−1, so every write path is covered.
- Lowering `password_history` prunes stored hashes immediately. Setting it to 0 deletes them.
- Checking a new password against history costs up to 12 Argon2 verifications.

## API

`GET` and `PUT /realms/{realm}/buyer-api/security-policy`:
- Each call needs a browser session, `admin:authentication:manage`, and a same-origin `PUT`.
- `PUT` replaces the whole policy. Clients that omit the three new fields get their defaults.
- Every update is audited as `tenant.security_policy.updated` with the full policy.
- The dashboard's Security section edits all three settings.
