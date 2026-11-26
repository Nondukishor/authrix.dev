-- KC-ADMIN-FINE-GRAINED-AUTHZ: per-resource fine-grained admin permission policies (v1).
CREATE TABLE realm_admin_resource_policies (
  id uuid PRIMARY KEY,
  realm_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  resource_type text NOT NULL CHECK (
    resource_type IN ('user', 'group', 'role', 'client', 'idp')
  ),
  resource_id text NOT NULL CHECK (length(btrim(resource_id)) BETWEEN 1 AND 256),
  scope text NOT NULL CHECK (
    scope IN ('view', 'manage', 'manage-membership', 'map-roles', 'token-exchange')
  ),
  effect text NOT NULL DEFAULT 'allow' CHECK (effect IN ('allow', 'deny')),
  subject_type text NOT NULL CHECK (subject_type IN ('user', 'role')),
  subject_id uuid NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT realm_admin_resource_policies_unique
    UNIQUE (realm_id, resource_type, resource_id, scope, subject_type, subject_id)
);

CREATE INDEX realm_admin_resource_policies_lookup_idx
  ON realm_admin_resource_policies(realm_id, resource_type, resource_id, scope)
  WHERE enabled;
