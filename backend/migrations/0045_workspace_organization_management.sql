INSERT INTO role_permissions(tenant_id, role_id, permission)
SELECT tenant_id, id, 'admin:organizations:manage'
FROM roles WHERE name = 'Workspace owner'
ON CONFLICT (tenant_id, role_id, permission) DO NOTHING;

CREATE FUNCTION provision_workspace_team_roles(workspace uuid) RETURNS void
LANGUAGE sql AS $$
  WITH inserted AS (
    INSERT INTO roles(tenant_id,name)
    VALUES (workspace,'Workspace directory viewer'), (workspace,'Workspace user administrator')
    ON CONFLICT (tenant_id,name) DO NOTHING
    RETURNING id,name
  )
  INSERT INTO role_permissions(tenant_id,role_id,permission)
  SELECT workspace,id,permission FROM inserted
  CROSS JOIN (VALUES ('admin:users:read'), ('admin:users:manage'), ('admin:sessions:manage')) AS grants(permission)
  WHERE name='Workspace user administrator' OR permission='admin:users:read';
$$;

SELECT provision_workspace_team_roles(tenant_id) FROM roles WHERE name='Workspace owner';
INSERT INTO role_permissions(tenant_id,role_id,permission)
SELECT tenant_id,id,'admin:roles:assign' FROM roles WHERE name='Workspace owner'
ON CONFLICT (tenant_id,role_id,permission) DO NOTHING;
