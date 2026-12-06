# Architecture Decisions

## ADR-001: PostgreSQL-Only Database Backend
- **Date**: 2026-11-26
- **Status**: Accepted
- **Context**: This server relies extensively on PostgreSQL-specific capabilities across its SQLx migrations (`uuid`, `jsonb`, `bytea`, `timestamptz`, `FOR UPDATE SKIP LOCKED`, triggers, recursive CTEs, `pg_advisory_lock`, `CHECK` constraints, and partial indexes).
- **Decision**: Support **PostgreSQL only** (PostgreSQL 17+). Alternative SQL backends (such as MySQL/TiDB) are out of scope.
- **Consequences**: No SQL dialect translation layer is maintained; all schema, security, and HA guarantees target PostgreSQL.

## ADR-002: PostgreSQL-Backed Shared Sessions & State
- **Date**: 2026-11-26
- **Status**: Accepted
- **Context**: This server persists all user sessions (`user_sessions`), OAuth tokens (`oauth_tokens`), MFA/passkey ceremonies, login throttling, and rate-limit state directly in PostgreSQL.
- **Decision**: Use **PostgreSQL** as the sole shared session and state store across stateless `identity-api` replicas. No external distributed cache cluster is required.
- **Consequences**: Stateless horizontal scaling works out of the box without introducing a second distributed state tier.
