-- Realm client policies (a fixed subset of Keycloak client-policy executors, applied to
-- every client in the realm). Absence of a row means no extra restriction.
CREATE TABLE realm_client_policies (
  realm_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  require_confidential boolean NOT NULL DEFAULT false,
  client_auth_methods text[] NOT NULL DEFAULT ARRAY['none','client_secret','private_key_jwt'],
  require_par boolean NOT NULL DEFAULT false,
  require_dpop boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE,
  CHECK (cardinality(client_auth_methods) BETWEEN 1 AND 3
         AND client_auth_methods <@ ARRAY['none','client_secret','private_key_jwt'])
);
