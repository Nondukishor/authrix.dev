-- private_key_jwt with a remote jwks_uri (jwks caches the last fetched set) and
-- client_secret_jwt (the secret is kept encrypted, bound to the client, next to its hash).
ALTER TABLE oauth_clients
  ADD COLUMN jwks_uri text CHECK (jwks_uri IS NULL OR (jwks_uri LIKE 'https://%' AND length(jwks_uri) <= 2048)),
  ADD COLUMN jwks_fetched_at timestamptz,
  ADD COLUMN secret_jwt_encrypted bytea,
  ADD CONSTRAINT oauth_clients_jwks_uri_cached CHECK (
    jwks_uri IS NULL OR (jwks IS NOT NULL AND jwks_fetched_at IS NOT NULL)),
  ADD CONSTRAINT oauth_clients_secret_jwt_shape CHECK (
    secret_jwt_encrypted IS NULL OR (secret_hash IS NOT NULL AND jwks IS NULL AND rotated_secret_hash IS NULL));

-- 0087 left its method check unnamed; drop it by definition, then add a named one.
DO $$
DECLARE c text;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'realm_client_policies'::regclass AND contype = 'c'
             AND pg_get_constraintdef(oid) LIKE '%client_auth_methods%'
  LOOP
    EXECUTE format('ALTER TABLE realm_client_policies DROP CONSTRAINT %I', c);
  END LOOP;
END $$;
ALTER TABLE realm_client_policies
  ADD CONSTRAINT realm_client_policies_methods CHECK (
    cardinality(client_auth_methods) BETWEEN 1 AND 4
    AND client_auth_methods <@ ARRAY['none','client_secret','client_secret_jwt','private_key_jwt']);
