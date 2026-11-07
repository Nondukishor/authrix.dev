-- A self-service workspace owner can add realms only within its own tenant. This is deliberately
-- separate from tenant creation, which remains an operator-only operation.
INSERT INTO role_permissions(tenant_id,role_id,permission)
SELECT tenant_id,id,'admin:realms:manage'
FROM roles
WHERE name = 'Workspace owner'
ON CONFLICT (tenant_id,role_id,permission) DO NOTHING;
