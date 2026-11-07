-- Buyer dashboard foundation. A selected plan is an interest/request until a billing
-- provider changes the effective plan; no migration grants paid entitlements.
CREATE TABLE tenant_subscriptions (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  effective_plan varchar(24) NOT NULL DEFAULT 'developer'
    CHECK (effective_plan IN ('developer','growth','enterprise')),
  state varchar(24) NOT NULL DEFAULT 'manual_review'
    CHECK (state IN ('manual_review','active','suspended')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO tenant_subscriptions(tenant_id)
SELECT id FROM tenants ON CONFLICT (tenant_id) DO NOTHING;

-- One durable record per identity per calendar month. The session trigger covers
-- successful interactive authentication; refresh activity is recorded by the API.
CREATE TABLE tenant_monthly_active_users (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  month_start date NOT NULL,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, month_start),
  FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX tenant_monthly_active_users_month_idx
  ON tenant_monthly_active_users(tenant_id,month_start);

-- Preserve the current month's already-issued interactive sessions when upgrading an
-- existing tenant. Expired historical sessions are intentionally not counted.
INSERT INTO tenant_monthly_active_users(tenant_id,user_id,month_start,first_seen_at)
SELECT tenant_id,user_id,date_trunc('month',created_at AT TIME ZONE 'UTC')::date,created_at
FROM user_sessions
WHERE expires_at > now()
  AND date_trunc('month',created_at AT TIME ZONE 'UTC') = date_trunc('month',now() AT TIME ZONE 'UTC')
ON CONFLICT (tenant_id,user_id,month_start) DO NOTHING;

CREATE OR REPLACE FUNCTION record_monthly_active_user() RETURNS trigger AS $$
BEGIN
  INSERT INTO tenant_monthly_active_users(tenant_id,user_id,month_start)
  VALUES(NEW.tenant_id,NEW.user_id,date_trunc('month',NEW.created_at AT TIME ZONE 'UTC')::date)
  ON CONFLICT (tenant_id,user_id,month_start) DO NOTHING;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
CREATE TRIGGER user_sessions_record_monthly_active
  AFTER INSERT ON user_sessions FOR EACH ROW EXECUTE FUNCTION record_monthly_active_user();

-- Existing self-service owners gain only buyer controls for their own tenant.
INSERT INTO role_permissions(tenant_id,role_id,permission)
SELECT tenant_id,id,permission
FROM roles CROSS JOIN (VALUES
  ('admin:applications:manage'),
  ('admin:subscription:read'),
  ('admin:subscription:request')
) AS requested(permission)
WHERE name='Workspace owner'
ON CONFLICT (tenant_id,role_id,permission) DO NOTHING;
