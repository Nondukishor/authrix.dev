-- An application permission's realm must belong to its own tenant. 0091 referenced the realm
-- alone; this ties the pair together, as other realm-scoped tables do.
ALTER TABLE app_permissions
  DROP CONSTRAINT app_permissions_realm_id_fkey,
  ADD CONSTRAINT app_permissions_tenant_realm_fk
    FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE;
