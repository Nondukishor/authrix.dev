-- KC-TOKEN-EXCHANGE-EXTERNAL-INTERNAL-V2. A confidential client may exchange a JWT signed by an
-- OIDC provider of its realm only with an explicit permission row (deny by default). Each subject
-- token is accepted once. Issued tokens record the provider, so removing the permission or the
-- provider ends them.
CREATE TABLE oauth_external_exchange_permissions (
  realm_id uuid NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
  client_pk uuid NOT NULL,
  provider_id uuid NOT NULL REFERENCES external_identity_providers(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (realm_id, client_pk, provider_id),
  FOREIGN KEY (realm_id, client_pk) REFERENCES oauth_clients(realm_id, id) ON DELETE CASCADE
);

CREATE TABLE oauth_external_exchange_replay (
  token_hash bytea PRIMARY KEY,
  realm_id uuid NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX oauth_external_exchange_replay_expiry ON oauth_external_exchange_replay(realm_id, expires_at);

ALTER TABLE oauth_tokens
  ADD COLUMN external_provider_id uuid REFERENCES external_identity_providers(id) ON DELETE CASCADE;

CREATE FUNCTION revoke_external_exchange_permission() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE oauth_tokens SET revoked_at = now()
   WHERE client_pk = OLD.client_pk AND external_provider_id = OLD.provider_id AND revoked_at IS NULL;
  RETURN OLD;
END $$;
CREATE TRIGGER revoke_external_exchange_permission BEFORE DELETE ON oauth_external_exchange_permissions
  FOR EACH ROW EXECUTE FUNCTION revoke_external_exchange_permission();
