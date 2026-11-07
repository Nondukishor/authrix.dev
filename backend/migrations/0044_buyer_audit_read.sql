INSERT INTO role_permissions(tenant_id, role_id, permission)
SELECT tenant_id, id, 'admin:audit:read'
FROM roles WHERE name = 'Workspace owner'
ON CONFLICT (tenant_id, role_id, permission) DO NOTHING;
