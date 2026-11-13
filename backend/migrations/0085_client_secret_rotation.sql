-- Client secret rotation with a bounded grace period (Keycloak CLIENT_SECRET_ROTATION).
-- After a rotation the previous secret hash may stay valid until rotated_secret_expires_at.
ALTER TABLE oauth_clients ADD COLUMN rotated_secret_hash text,
  ADD COLUMN rotated_secret_expires_at timestamptz,
  ADD CONSTRAINT oauth_clients_rotated_secret_shape CHECK (
    (rotated_secret_hash IS NULL) = (rotated_secret_expires_at IS NULL)
    AND (rotated_secret_hash IS NULL OR (secret_hash IS NOT NULL AND jwks IS NULL AND buyer_deleted_at IS NULL))
  );
