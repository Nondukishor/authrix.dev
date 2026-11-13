-- RFC 7523 / OIDC Core 9 private_key_jwt client authentication.
-- A confidential client authenticates with exactly one method: a secret or a public JWK set.
ALTER TABLE oauth_clients ADD COLUMN jwks jsonb,
  ADD CONSTRAINT oauth_clients_jwks_shape CHECK (
    jwks IS NULL OR (
      client_type='confidential'
      AND jsonb_typeof(jwks->'keys')='array'
      AND jsonb_array_length(jwks->'keys') BETWEEN 1 AND 10
      AND octet_length(jwks::text) <= 32768
    )
  ),
  ADD CONSTRAINT oauth_clients_single_auth_method CHECK (secret_hash IS NULL OR jwks IS NULL);

ALTER TABLE oauth_clients DROP CONSTRAINT oauth_client_secret_required,
  ADD CONSTRAINT oauth_client_secret_required CHECK (
    (client_type='public' AND secret_hash IS NULL AND jwks IS NULL)
    OR (client_type='confidential' AND (secret_hash IS NOT NULL OR jwks IS NOT NULL OR buyer_deleted_at IS NOT NULL))
  );

-- Each client assertion jti is accepted once until the assertion expires.
CREATE TABLE oauth_client_assertion_replays (
  client_pk uuid NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
  jti_hash bytea NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (client_pk, jti_hash)
);
CREATE INDEX oauth_client_assertion_replays_expiry_idx ON oauth_client_assertion_replays(expires_at);
