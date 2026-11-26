# Architecture Decisions

## ADR-001: PostgreSQL-Only Database Backend (`KC-DB-TIDB`)
- **Date**: 2026-11-26
- **Status**: Accepted (Owner Decision)
- **Context**: `KC-DB-TIDB` tracks Keycloak's experimental `DB_TIDB` database option. This server relies extensively on PostgreSQL-specific capabilities across 108 SQLx migrations (`uuid`, `jsonb`, `bytea`, `timestamptz`, `FOR UPDATE SKIP LOCKED`, triggers, recursive CTEs, `pg_advisory_lock`, `CHECK` constraints, and partial indexes).
- **Decision**: Support **PostgreSQL only** (PostgreSQL 17+). TiDB is explicitly out of scope and not supported.
- **Consequences**: No MySQL/TiDB SQL dialect translation layer is maintained; all schema, security, and HA guarantees target PostgreSQL.

## ADR-002: PostgreSQL-Backed Shared Sessions & State (`KC-CLUSTERLESS`)
- **Date**: 2026-11-26
- **Status**: Accepted (Owner Decision)
- **Context**: `KC-CLUSTERLESS` tracks Keycloak's experimental external Infinispan session/work-cache mode. Unlike Keycloak's in-memory Infinispan cluster, this server already persists all user sessions (`user_sessions`), OAuth tokens (`oauth_tokens`), MFA/passkey ceremonies, login throttling, and rate-limit state directly in PostgreSQL.
- **Decision**: Use **PostgreSQL** as the sole shared session and state store across stateless `identity-api` replicas. No external Redis or Infinispan cluster is required.
- **Consequences**: Stateless horizontal scaling works out of the box (verified via two-node Docker Compose HA smoke test and rolling-update drain suite) without introducing a second distributed state tier.
