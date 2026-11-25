-- KC-WORKFLOWS: data-defined user lifecycle automation workflows, scheduler state, and execution log.
CREATE TABLE realm_workflows (
  id uuid PRIMARY KEY,
  realm_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  name text NOT NULL CHECK (
    length(name) BETWEEN 2 AND 64
    AND name ~ '^[a-z0-9][a-z0-9_-]*$'
  ),
  description text CHECK (description IS NULL OR length(description) <= 500),
  trigger text NOT NULL CHECK (
    trigger IN ('user.inactive', 'user.unverified', 'user.created')
  ),
  conditions jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (
    jsonb_typeof(conditions) = 'object'
    AND octet_length(conditions::text) <= 4096
  ),
  steps jsonb NOT NULL CHECK (
    jsonb_typeof(steps) = 'array'
    AND jsonb_array_length(steps) BETWEEN 1 AND 8
    AND octet_length(steps::text) <= 16384
  ),
  encrypted_webhook_secret bytea,
  schedule_interval_seconds integer NOT NULL DEFAULT 300 CHECK (
    schedule_interval_seconds BETWEEN 2 AND 86400
  ),
  last_evaluated_at timestamptz,
  lease_until timestamptz,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT realm_workflows_realm_id_unique UNIQUE (realm_id, id),
  CONSTRAINT realm_workflows_realm_name_unique UNIQUE (realm_id, name)
);

CREATE TABLE workflow_executions (
  id uuid PRIMARY KEY,
  workflow_id uuid NOT NULL,
  realm_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  trigger text NOT NULL CHECK (
    trigger IN ('user.inactive', 'user.unverified', 'user.created')
  ),
  status text NOT NULL CHECK (status IN ('completed', 'failed')),
  steps_completed integer NOT NULL DEFAULT 0 CHECK (steps_completed >= 0),
  failed_step text,
  error_code text,
  executed_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (realm_id, workflow_id) REFERENCES realm_workflows(realm_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT workflow_executions_failure_shape CHECK (
    (status = 'completed' AND failed_step IS NULL AND error_code IS NULL)
    OR (status = 'failed' AND failed_step IS NOT NULL AND error_code IS NOT NULL)
  )
);

CREATE INDEX workflow_executions_lookup_idx
  ON workflow_executions(workflow_id, user_id, executed_at DESC);
