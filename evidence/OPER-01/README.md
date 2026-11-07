# OPER-01 — blocked on production infrastructure and review

`operations-checks.json` and `exercise.log` record an actual disposable PostgreSQL
backup/restore and two-API-node failover test. The recovery API issued an RS256 token
from the restored sealed key, old revocation remained denied, and shared sessions
worked after the first node stopped. Metrics rejected anonymous/user callers;
telemetry accepted only generated correlation IDs and did not contain fixture secrets.
The archive was private under ignored target/, removed afterwards, and never evidence.

`kms-checks.json` records a disposable OpenBao 2.7.2 Transit unwrap. Both roots
decrypt the seeds the API stored, a restarted process still accepts the enrolled
TOTP, and retention keeps a row that expired 30 seconds ago while deleting older
protocol rows. `mutation-check.txt` records the zero-margin failure. Token files,
wrapped keys, and the container were removed. No root, token, or password is in
this directory.

`external-services.json` records configuration marker presence only (no values).
Production HSM custody, database HA/PITR, tamper-evident audit, and an independent
operations review remain unavailable. See docs/OPERATIONS-RUNBOOK.md.

`regressions.json` and regression/ record the full gate after telemetry was added.
Tiny local timing is not an SLA.
