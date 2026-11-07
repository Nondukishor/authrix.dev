-- Directory identities are explicitly owned by a provider, never linked by email/name.
-- Abort the migration on legacy case-folded username conflicts; do not merge users.
CREATE UNIQUE INDEX users_tenant_username_casefold ON users(tenant_id,lower(username));
CREATE TABLE ldap_sync_state (
 provider_id uuid PRIMARY KEY REFERENCES external_identity_providers(id),
 modified_since text,
 completed_at timestamptz
);
CREATE TABLE ldap_identity_links (
 provider_id uuid NOT NULL,
 realm_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 external_id text NOT NULL,
 user_id uuid NOT NULL,
 distinguished_name text NOT NULL,
 directory_enabled boolean NOT NULL DEFAULT true,
 present boolean NOT NULL DEFAULT true,
 seen_generation uuid NOT NULL,
 PRIMARY KEY(provider_id,external_id),
 UNIQUE(tenant_id,user_id),
 FOREIGN KEY(realm_id,provider_id) REFERENCES external_identity_providers(realm_id,id),
 FOREIGN KEY(tenant_id,realm_id) REFERENCES realms(tenant_id,id),
 FOREIGN KEY(tenant_id,user_id) REFERENCES users(tenant_id,id)
);
-- Keeping these references prevents removing a provider while imported users exist.
-- Disable the provider or explicitly migrate/deprovision its users first.
CREATE INDEX ldap_identity_links_user ON ldap_identity_links(tenant_id,user_id);
CREATE FUNCTION ldap_provider_disabled() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.protocol='ldap' AND OLD.enabled AND NOT NEW.enabled THEN
  UPDATE users u SET enabled=false FROM ldap_identity_links l
   WHERE l.provider_id=NEW.id AND l.tenant_id=u.tenant_id AND l.user_id=u.id;
  DELETE FROM user_sessions ss USING ldap_identity_links l
   WHERE l.provider_id=NEW.id AND l.tenant_id=ss.tenant_id AND l.user_id=ss.user_id;
  DELETE FROM mfa_pending m USING ldap_identity_links l
   WHERE l.provider_id=NEW.id AND l.tenant_id=m.tenant_id AND l.user_id=m.user_id;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER ldap_provider_disable_guard AFTER UPDATE OF enabled ON external_identity_providers
FOR EACH ROW EXECUTE FUNCTION ldap_provider_disabled();
