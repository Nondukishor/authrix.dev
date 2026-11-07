ALTER TABLE realms
  ADD COLUMN environment text NOT NULL DEFAULT 'development'
    CHECK (environment IN ('development', 'production')),
  ADD COLUMN environment_revision integer NOT NULL DEFAULT 0
    CHECK (environment_revision >= 0);

INSERT INTO role_permissions(tenant_id, role_id, permission)
SELECT tenant_id, id, 'admin:environments:promote'
FROM roles WHERE name = 'Workspace owner'
ON CONFLICT (tenant_id, role_id, permission) DO NOTHING;
