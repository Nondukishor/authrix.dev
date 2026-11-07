CREATE TABLE tenant_security_policies (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  password_min_bytes smallint NOT NULL DEFAULT 12
    CHECK (password_min_bytes BETWEEN 12 AND 128),
  session_lifetime_minutes smallint NOT NULL DEFAULT 60
    CHECK (session_lifetime_minutes BETWEEN 5 AND 1440),
  login_max_attempts smallint NOT NULL DEFAULT 5
    CHECK (login_max_attempts BETWEEN 3 AND 20),
  login_window_minutes smallint NOT NULL DEFAULT 15
    CHECK (login_window_minutes BETWEEN 1 AND 60),
  login_lockout_minutes smallint NOT NULL DEFAULT 15
    CHECK (login_lockout_minutes BETWEEN 1 AND 1440),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO tenant_security_policies(tenant_id)
SELECT id FROM tenants
ON CONFLICT (tenant_id) DO NOTHING;

CREATE FUNCTION create_tenant_security_policy() RETURNS trigger AS $$
BEGIN
  INSERT INTO tenant_security_policies(tenant_id) VALUES (NEW.id)
  ON CONFLICT (tenant_id) DO NOTHING;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

CREATE TRIGGER tenants_create_security_policy
  AFTER INSERT ON tenants
  FOR EACH ROW EXECUTE FUNCTION create_tenant_security_policy();

CREATE FUNCTION enforce_tenant_session_lifetime() RETURNS trigger AS $$
DECLARE
  lifetime_minutes smallint;
BEGIN
  SELECT session_lifetime_minutes INTO lifetime_minutes
  FROM tenant_security_policies
  WHERE tenant_id = NEW.tenant_id;
  IF lifetime_minutes IS NOT NULL THEN
    NEW.expires_at := now() + make_interval(mins => lifetime_minutes);
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

CREATE TRIGGER user_sessions_enforce_tenant_lifetime
  BEFORE INSERT ON user_sessions
  FOR EACH ROW EXECUTE FUNCTION enforce_tenant_session_lifetime();
