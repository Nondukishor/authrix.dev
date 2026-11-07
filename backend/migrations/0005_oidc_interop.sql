-- Persist authentication time at authorization rather than token exchange time.
ALTER TABLE oauth_codes ADD COLUMN auth_time bigint NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS oauth_tokens_realm_client_idx ON oauth_tokens(realm_id, client_pk);
