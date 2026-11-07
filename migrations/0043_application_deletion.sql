-- Retain the identifier and historical protocol references after deletion.
ALTER TABLE oauth_clients ADD COLUMN buyer_deleted_at timestamptz,
  ADD CONSTRAINT oauth_clients_buyer_deleted_disabled
    CHECK (buyer_deleted_at IS NULL OR (NOT enabled AND secret_hash IS NULL));

ALTER TABLE oauth_clients DROP CONSTRAINT oauth_client_secret_required,
  ADD CONSTRAINT oauth_client_secret_required CHECK (
    (client_type='public' AND secret_hash IS NULL)
    OR (client_type='confidential' AND (secret_hash IS NOT NULL OR buyer_deleted_at IS NOT NULL))
  );

CREATE INDEX oauth_codes_active_client_idx ON oauth_codes(client_pk) WHERE consumed_at IS NULL;
CREATE INDEX oauth_tokens_active_client_idx ON oauth_tokens(client_pk) WHERE revoked_at IS NULL;
