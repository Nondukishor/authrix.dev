-- Kerberos/SPNEGO (KERB-01). Principals are linked by an administrator, never by username or email.
ALTER TABLE external_identity_providers DROP CONSTRAINT external_identity_providers_protocol_check;
ALTER TABLE external_identity_providers ADD CONSTRAINT external_identity_providers_protocol_check
  CHECK (protocol IN ('oidc','saml','ldap','kerberos'));

CREATE TABLE kerberos_identity_links (
  provider_id uuid NOT NULL,
  realm_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  principal text NOT NULL CHECK (
    principal ~ '^[A-Za-z0-9._-]{1,128}@[A-Z0-9][A-Z0-9.-]{0,126}[A-Z0-9]$'
    AND position('/' in principal) = 0
  ),
  user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider_id, principal),
  UNIQUE (tenant_id, user_id, provider_id),
  FOREIGN KEY (realm_id, provider_id) REFERENCES external_identity_providers(realm_id, id),
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX kerberos_identity_links_user ON kerberos_identity_links(tenant_id, user_id);

-- Remember which first factor a TOTP challenge continues, so Kerberos is not recorded as a password.
ALTER TABLE mfa_pending ADD COLUMN first_factor text NOT NULL DEFAULT 'pwd'
  CHECK (first_factor IN ('pwd','kerberos'));

-- Turning the provider off ends sessions that may have been opened with it. It does not disable
-- the user: a linked account can still have a local password.
CREATE FUNCTION kerberos_provider_disabled() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.protocol = 'kerberos' AND OLD.enabled AND NOT NEW.enabled THEN
    DELETE FROM user_sessions ss USING kerberos_identity_links l
      WHERE l.provider_id = NEW.id AND l.tenant_id = ss.tenant_id AND l.user_id = ss.user_id;
    DELETE FROM mfa_pending m USING kerberos_identity_links l
      WHERE l.provider_id = NEW.id AND l.tenant_id = m.tenant_id AND l.user_id = m.user_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kerberos_provider_disable_guard
  AFTER UPDATE OF enabled ON external_identity_providers
  FOR EACH ROW EXECUTE FUNCTION kerberos_provider_disabled();
