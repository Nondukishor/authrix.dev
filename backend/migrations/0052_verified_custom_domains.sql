CREATE TABLE realm_custom_domains (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  realm_id uuid NOT NULL,
  domain text NOT NULL UNIQUE CHECK (length(domain) BETWEEN 1 AND 253),
  verification_token text NOT NULL CHECK (length(verification_token) BETWEEN 40 AND 64),
  created_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz,
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX realm_custom_domains_tenant_idx ON realm_custom_domains(tenant_id, realm_id);
