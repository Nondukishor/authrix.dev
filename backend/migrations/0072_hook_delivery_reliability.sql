-- Durable, retried delivery for asynchronous (notification) hooks.
--
-- Each notification is stored once with a stable delivery id, which receivers use to deduplicate
-- (`Identity-Delivery-Id`). A worker leases due rows with SKIP LOCKED, so concurrent API instances
-- never send the same attempt twice; a crashed sender's lease expires and the row is retried.
-- After the last attempt the row is dead-lettered and its hook is paused until an owner resumes it.
-- Decision triggers stay synchronous, single-attempt and fail closed; they are never queued or paused.
ALTER TABLE realm_hooks
  ADD COLUMN paused_at timestamptz,
  ADD COLUMN paused_reason text CHECK (paused_reason IN ('manual', 'failures')),
  ADD CONSTRAINT realm_hooks_pause_shape CHECK ((paused_at IS NULL) = (paused_reason IS NULL)),
  ADD CONSTRAINT realm_hooks_pause_async_only CHECK (
    paused_at IS NULL OR trigger IN ('post_registration', 'post_change_password')
  ),
  ADD CONSTRAINT realm_hooks_tenant_id_key UNIQUE (tenant_id, id);

CREATE TABLE hook_deliveries (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  hook_id uuid NOT NULL,
  trigger text NOT NULL CHECK (trigger IN ('post_registration', 'post_change_password')),
  user_id uuid,
  -- The signed event body. Cleared once delivered; kept on dead letters so they can be retried.
  payload jsonb CHECK (payload IS NULL OR octet_length(payload::text) <= 16384),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'dead')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 6),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  last_outcome text CHECK (last_outcome IS NULL OR length(last_outcome) <= 64),
  last_http_status integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz,
  CHECK ((status = 'delivered') = (delivered_at IS NOT NULL)),
  CHECK (status <> 'delivered' OR payload IS NULL),
  CHECK (status = 'delivered' OR payload IS NOT NULL),
  FOREIGN KEY (tenant_id, hook_id) REFERENCES realm_hooks(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX hook_deliveries_due_idx ON hook_deliveries(next_attempt_at) WHERE status = 'pending';
CREATE INDEX hook_deliveries_hook_idx ON hook_deliveries(hook_id, created_at DESC);
