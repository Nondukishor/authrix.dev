-- Named client types with defaults and locked settings (KC-CLIENT-TYPES).
CREATE TABLE realm_client_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  realm_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  name text NOT NULL CHECK (
    length(name) BETWEEN 2 AND 63
    AND name ~ '^[a-z0-9][a-z0-9_-]*$'
    AND name NOT IN ('spa', 'service-account')
  ),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  config jsonb NOT NULL CHECK (
    jsonb_typeof(config) = 'object' AND octet_length(config::text) <= 16384
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT realm_client_types_realm_name_unique UNIQUE (realm_id, name),
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE
);

ALTER TABLE oauth_clients
  ADD COLUMN client_type_name text CHECK (
    client_type_name IS NULL
    OR (length(client_type_name) BETWEEN 2 AND 63 AND client_type_name ~ '^[a-z0-9][a-z0-9_-]*$')
  ),
  ADD COLUMN standard_flow_enabled boolean NOT NULL DEFAULT true;
