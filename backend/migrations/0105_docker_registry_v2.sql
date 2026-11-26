-- KC-DOCKER: Docker Registry v2 token authentication clients (disabled by default).
CREATE TABLE docker_registry_clients (
  id uuid PRIMARY KEY,
  realm_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  service text NOT NULL CHECK (length(btrim(service)) BETWEEN 1 AND 255),
  enabled boolean NOT NULL DEFAULT false,
  allowed_repositories jsonb NOT NULL DEFAULT '[]'::jsonb,
  allowed_actions jsonb NOT NULL DEFAULT '["pull"]'::jsonb,
  token_ttl_seconds integer NOT NULL DEFAULT 300 CHECK (token_ttl_seconds BETWEEN 60 AND 3600),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT docker_registry_clients_unique UNIQUE (realm_id, service)
);
