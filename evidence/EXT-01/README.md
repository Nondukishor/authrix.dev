# EXT-01 evidence — 2026-10-30

Implemented profiles: PAR, opt-in device authorization, ES256 DPoP, opt-in CIBA poll,
restricted one-hop token exchange, and exact-session RP-initiated logout. The owner
approved the CIBA/exchange restrictions explicitly in this chat. Exact supported
behavior and limitations are in `docs/OAUTH-EXTENSIONS.md`.

- `regressions.json`: final source build/fmt/check/Clippy, 60 Rust tests, database
  migration/upgrade and all 16 runtime modes, with actual exit codes and durations.
- `regression/`: command logs plus snapshots of each earlier task's HTTP evidence.
- `protocol-checks.json`: PAR/device HTTP checks and expected/actual status.
- `advanced-protocol-checks.json`: DPoP/exchange/CIBA/logout HTTP checks.
- `integration-smoke.log`, `runtime-results.json`: final extension run and migration
  tracking through 0034 (including repeat startup).
- `mutation.json`: deliberately broken DPoP code/key binding caught by the missing
  proof negative; exact original source restored, rebuilt, and extension suite rerun.
  The mutation's nonzero exit is expected; it is not a successful production gate.
- `device-approved.png`: actual Chrome completion screen without codes/credentials.
- `source-manifest.json`: verified source and lockfile SHA-256 hashes.
- `par-device-regressions.json`: historical passing first-stage subset before the
  remaining four profiles were implemented; use `regressions.json` for the final gate.

Failures were retained rather than skipped:
- `check-initial.log`: build without the already-documented MIT Kerberos path failed.
- `device-initial-failure.log`: ambiguous Chrome username selector, then corrected.
- `advanced-initial-failure.log`: CIBA binding-message display was missing; repaired.
- `ciba-revoked-session-test-failure.log`: TOTP enrollment had revoked the original
  password session, so its expected negative was corrected to 401 rather than 403.
- The CIBA review found browser TOTP step-up defaulted to pwd for other first factors.
  It now preserves Kerberos and rejects passwordless contexts. HTTP negatives verify
  both and prevent CIBA approval without an actual pwd+otp context.

Docker Desktop was initially stopped and was started. Each run creates/drops only
its own disposable databases and uses synthetic identities. The development DB is
not erased. Passwords, bearer tokens and private keys are not evidence artifacts.
No external protocol conformance, Keycloak parity, independent security review or
production-readiness claim follows from these local checks. No Git metadata is
present, so no commit can be made.
