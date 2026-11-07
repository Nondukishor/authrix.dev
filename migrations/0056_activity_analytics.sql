-- Preserve a timestamp for future registrations. Existing users stay NULL because
-- their real creation time is unavailable; migration time must not be fabricated.
ALTER TABLE users ADD COLUMN created_at timestamptz;

CREATE OR REPLACE FUNCTION set_user_created_at() RETURNS trigger AS $$
BEGIN
  NEW.created_at := COALESCE(NEW.created_at, now());
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER users_created_at_guard
BEFORE INSERT ON users
FOR EACH ROW EXECUTE FUNCTION set_user_created_at();

CREATE INDEX users_tenant_created_at_idx ON users(tenant_id, created_at)
  WHERE created_at IS NOT NULL;

-- Aggregate only by tenant and UTC date. No username, IP, or credential data is
-- retained for this chart; existing throttle state is intentionally not history.
CREATE TABLE tenant_daily_login_failures (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  activity_date date NOT NULL,
  failures bigint NOT NULL DEFAULT 0 CHECK (failures >= 0),
  PRIMARY KEY (tenant_id, activity_date)
);
