-- Tenant password complexity, reuse history and breached-password checking.
-- Breach checking is off until a tenant opts in, so no tenant makes outbound calls by default.
ALTER TABLE tenant_security_policies
  ADD COLUMN password_min_character_classes smallint NOT NULL DEFAULT 1
    CHECK (password_min_character_classes BETWEEN 1 AND 4),
  ADD COLUMN password_history smallint NOT NULL DEFAULT 0
    CHECK (password_history BETWEEN 0 AND 12),
  ADD COLUMN breached_password_check text NOT NULL DEFAULT 'off'
    CHECK (breached_password_check IN ('off', 'fail_open', 'fail_closed'));

-- Previous password hashes (Argon2 PHC strings), newest first. With history N the current
-- credential plus the N-1 newest rows here are the passwords a user may not reuse.
CREATE TABLE user_password_history (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX user_password_history_user_idx
  ON user_password_history(tenant_id, user_id, created_at DESC, id DESC);

-- Every credential write path replaces password_hash through an UPDATE (including ON CONFLICT),
-- so the database keeps history for all of them and never keeps more than the policy needs.
CREATE FUNCTION record_password_history() RETURNS trigger AS $$
DECLARE
  keep integer;
BEGIN
  IF OLD.password_hash IS NOT DISTINCT FROM NEW.password_hash THEN
    RETURN NEW;
  END IF;
  SELECT password_history - 1 INTO keep FROM tenant_security_policies WHERE tenant_id = NEW.tenant_id;
  keep := GREATEST(COALESCE(keep, 0), 0);
  IF keep > 0 THEN
    INSERT INTO user_password_history(tenant_id, user_id, password_hash)
    VALUES (OLD.tenant_id, OLD.user_id, OLD.password_hash);
  END IF;
  DELETE FROM user_password_history h
  WHERE h.tenant_id = NEW.tenant_id AND h.user_id = NEW.user_id
    AND h.id NOT IN (
      SELECT k.id FROM user_password_history k
      WHERE k.tenant_id = NEW.tenant_id AND k.user_id = NEW.user_id
      ORDER BY k.created_at DESC, k.id DESC LIMIT keep
    );
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

CREATE TRIGGER user_credentials_record_history
  BEFORE UPDATE OF password_hash ON user_credentials
  FOR EACH ROW EXECUTE FUNCTION record_password_history();
