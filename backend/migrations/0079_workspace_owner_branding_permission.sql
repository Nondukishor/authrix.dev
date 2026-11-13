-- Self-service onboarding created "Workspace owner" roles without
-- admin:branding:manage after migration 0047 ran, so owners of tenants
-- provisioned later could not open the Branding console. Grant the
-- permission to every workspace-operator owner role that lacks it.
INSERT INTO role_permissions(tenant_id, realm_id, role_id, permission)
SELECT tenant_id, realm_id, id, 'admin:branding:manage'
FROM roles
WHERE name = 'Workspace owner' AND workspace_operator
ON CONFLICT (tenant_id, realm_id, role_id, permission) DO NOTHING;
