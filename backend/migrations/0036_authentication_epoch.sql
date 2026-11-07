ALTER TABLE users
  ADD COLUMN auth_version bigint NOT NULL DEFAULT 1 CHECK (auth_version > 0);

ALTER TABLE mfa_pending
  ADD COLUMN auth_version bigint NOT NULL DEFAULT 1 CHECK (auth_version > 0);

ALTER TABLE webauthn_challenges
  ADD COLUMN auth_version bigint NOT NULL DEFAULT 1 CHECK (auth_version > 0),
  ADD COLUMN session_binding bytea CHECK (
    session_binding IS NULL OR octet_length(session_binding) = 32
  );

CREATE FUNCTION bump_user_auth_version_on_enable_change()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.enabled IS DISTINCT FROM NEW.enabled THEN
    NEW.auth_version := OLD.auth_version + 1;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER users_auth_version_on_enable_change
  BEFORE UPDATE OF enabled ON users
  FOR EACH ROW EXECUTE FUNCTION bump_user_auth_version_on_enable_change();

CREATE FUNCTION bump_user_auth_version_on_password_change()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' OR OLD.password_hash IS DISTINCT FROM NEW.password_hash THEN
    UPDATE users
    SET auth_version = auth_version + 1
    WHERE tenant_id = NEW.tenant_id AND id = NEW.user_id;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER user_credentials_auth_version
  AFTER INSERT OR UPDATE OF password_hash ON user_credentials
  FOR EACH ROW EXECUTE FUNCTION bump_user_auth_version_on_password_change();
