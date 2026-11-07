CREATE TABLE tenant_plan_requests (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  plan varchar(24) NOT NULL CHECK (plan IN ('developer', 'growth', 'enterprise')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE pending_owner_signups (
  email varchar(254) PRIMARY KEY,
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  realm_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE self_service_signup_limits (
  email_fingerprint bytea PRIMARY KEY CHECK (octet_length(email_fingerprint) = 32),
  window_started_at timestamptz NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0)
);
CREATE INDEX self_service_signup_limits_window_idx
  ON self_service_signup_limits(window_started_at);
