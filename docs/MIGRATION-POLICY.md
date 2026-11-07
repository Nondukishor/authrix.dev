# Database migration policy

The API uses SQLx's embedded migrator. Migrations are forward-only, numbered and checksum tracked in `_sqlx_migrations`; each file executes transactionally under the migrator lock. Repeated startup applies only pending migrations. Never edit an applied file or hide a checksum mismatch. Add a new migration for corrections.

Migrations 0001–0016 are preserved. Migration 0017 adds protocol tenant/client/provider constraints; 0018 adds RS256 key encoding while retaining legacy Ed25519 keys. Inconsistent legacy rows make the upgrade fail transactionally. Investigate and explicitly repair their ownership before retrying; the migration never guesses an identity's tenant.

Migration failure rolls back that migration, preserving previously committed migrations. Retry after correcting the cause. Schema downgrade is unsupported; recovery requires a tested backup restore or a forward repair. Take and verify a backup before upgrading non-disposable environments. This repository has not demonstrated production restore/recovery.

Run `python3 scripts/database_regression.py` with the Compose PostgreSQL service running. It creates and removes unique disposable databases, applies the full sequence on fresh data and upgrades synthetic data from 0009, checks legacy unbound token revocation, negative tenant constraints, concurrent reciprocal organization moves, and transactional DDL rollback/retry. API startup separately verifies SQLx migration tracking and repeat startup.
