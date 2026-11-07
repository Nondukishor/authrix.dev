ALTER TABLE oauth_tokens ADD COLUMN parent_token_hash bytea REFERENCES oauth_tokens(token_hash) ON DELETE CASCADE;
CREATE UNIQUE INDEX one_exchange_per_pair ON oauth_tokens(parent_token_hash,client_pk) WHERE parent_token_hash IS NOT NULL;
CREATE TABLE oauth_exchange_permissions (
 realm_id uuid NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
 source_client uuid NOT NULL,
 target_client uuid NOT NULL,
 PRIMARY KEY(realm_id,source_client,target_client),
 CHECK(source_client<>target_client),
 FOREIGN KEY(realm_id,source_client) REFERENCES oauth_clients(realm_id,id) ON DELETE CASCADE,
 FOREIGN KEY(realm_id,target_client) REFERENCES oauth_clients(realm_id,id) ON DELETE CASCADE
);
CREATE FUNCTION revoke_exchanged_children() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.revoked_at IS NOT NULL OR NEW.consumed_at IS NOT NULL THEN
  UPDATE oauth_tokens SET revoked_at=now() WHERE parent_token_hash=NEW.token_hash AND revoked_at IS NULL;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER revoke_exchanged_children AFTER UPDATE OF revoked_at,consumed_at ON oauth_tokens FOR EACH ROW EXECUTE FUNCTION revoke_exchanged_children();
CREATE FUNCTION revoke_exchange_permission() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE oauth_tokens SET revoked_at=now() WHERE client_pk=OLD.target_client AND parent_token_hash IN (SELECT token_hash FROM oauth_tokens WHERE client_pk=OLD.source_client) AND revoked_at IS NULL;
 RETURN OLD;
END $$;
CREATE TRIGGER revoke_exchange_permission BEFORE DELETE ON oauth_exchange_permissions FOR EACH ROW EXECUTE FUNCTION revoke_exchange_permission();
