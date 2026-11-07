-- Align buyer plan identifiers with the current commercial proposal. These are
-- still manual-review selections; this migration does not grant paid entitlements.
ALTER TABLE tenant_plan_requests
  DROP CONSTRAINT tenant_plan_requests_plan_check;
UPDATE tenant_plan_requests SET plan = CASE plan
  WHEN 'developer' THEN 'free'
  WHEN 'growth' THEN 'essentials'
  ELSE plan
END;
ALTER TABLE tenant_plan_requests
  ADD CONSTRAINT tenant_plan_requests_plan_check
  CHECK (plan IN ('free', 'essentials', 'professional', 'enterprise'));

ALTER TABLE tenant_subscriptions
  ALTER COLUMN effective_plan DROP DEFAULT,
  DROP CONSTRAINT tenant_subscriptions_effective_plan_check;
UPDATE tenant_subscriptions SET effective_plan = CASE effective_plan
  WHEN 'developer' THEN 'free'
  WHEN 'growth' THEN 'essentials'
  ELSE effective_plan
END;
ALTER TABLE tenant_subscriptions
  ADD CONSTRAINT tenant_subscriptions_effective_plan_check
  CHECK (effective_plan IN ('free', 'essentials', 'professional', 'enterprise')),
  ALTER COLUMN effective_plan SET DEFAULT 'free';
