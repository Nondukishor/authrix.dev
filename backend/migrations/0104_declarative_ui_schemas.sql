-- KC-DECLARATIVE-UI: data-declared admin UI provider schemas and validated values.
CREATE TABLE declarative_ui_schemas (
  id uuid PRIMARY KEY,
  realm_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  provider_type text NOT NULL CHECK (
    provider_type IN (
      'identity-provider',
      'authenticator',
      'protocol-mapper',
      'user-storage',
      'workflow-step'
    )
  ),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 128),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '',
  fields jsonb NOT NULL,
  values_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT declarative_ui_schemas_unique UNIQUE (realm_id, provider_type, name)
);

CREATE INDEX declarative_ui_schemas_realm_idx
  ON declarative_ui_schemas(realm_id, provider_type, name);
