-- Signed outbound extensibility hooks, one per trigger per realm (environment).
-- The HMAC signing secret is encrypted with the OIDC key-encryption key, bound to realm and hook.
CREATE TABLE realm_hooks (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  realm_id uuid NOT NULL,
  trigger text NOT NULL CHECK (trigger IN (
    'pre_registration','post_registration','post_login','post_change_password','credentials_exchange'
  )),
  url text NOT NULL CHECK (length(url) BETWEEN 9 AND 2048 AND url LIKE 'https://%'),
  encrypted_secret bytea NOT NULL CHECK (octet_length(encrypted_secret) BETWEEN 30 AND 512),
  timeout_ms integer NOT NULL DEFAULT 2000 CHECK (timeout_ms BETWEEN 100 AND 5000),
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (realm_id, trigger),
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX realm_hooks_tenant_trigger_idx ON realm_hooks(tenant_id, trigger) WHERE enabled;

-- Claims a post-login or credentials-exchange hook added; carried across refresh rotation and
-- returned by introspection. Reserved protocol claims are refused before they are stored.
ALTER TABLE oauth_tokens
  ADD COLUMN hook_claims jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(hook_claims) = 'object' AND octet_length(hook_claims::text) <= 8192);

-- Hook deliveries are recorded by the service itself, not by a user or operator.
ALTER TABLE audit_events DROP CONSTRAINT audit_actor_kind;
ALTER TABLE audit_events ADD CONSTRAINT audit_actor_kind
  CHECK (actor_kind IN ('operator', 'user', 'historical', 'system'));
ALTER TABLE audit_events DROP CONSTRAINT audit_actor_shape;
ALTER TABLE audit_events ADD CONSTRAINT audit_actor_shape CHECK (
    (actor_kind IN ('operator', 'system') AND actor_id IS NULL)
    OR (actor_kind = 'user' AND actor_id IS NOT NULL)
    OR actor_kind = 'historical'
);
