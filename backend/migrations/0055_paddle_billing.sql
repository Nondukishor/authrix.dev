-- Paddle checkout attempts are tenant-bound and become entitlements only after a
-- verified provider event. Event IDs provide durable webhook idempotency.
CREATE TABLE paddle_checkouts (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  plan varchar(24) NOT NULL CHECK (plan IN ('essentials','professional')),
  paddle_transaction_id varchar(80) UNIQUE,
  paddle_subscription_id varchar(80),
  status varchar(24) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','created','completed','failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX paddle_checkouts_tenant_created_idx ON paddle_checkouts(tenant_id,created_at DESC);

CREATE TABLE paddle_events (
  event_id varchar(80) PRIMARY KEY,
  event_type varchar(100) NOT NULL,
  occurred_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE tenant_subscriptions
  ADD COLUMN paddle_subscription_id varchar(80),
  ADD COLUMN paddle_event_at timestamptz;
CREATE UNIQUE INDEX tenant_subscriptions_paddle_subscription_idx
  ON tenant_subscriptions(paddle_subscription_id) WHERE paddle_subscription_id IS NOT NULL;
