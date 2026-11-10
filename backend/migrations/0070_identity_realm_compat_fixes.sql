-- BEFORE INSERT row triggers fire in name order. The realm-deriving triggers from
-- 0069 sorted after the hierarchy guards, so a child organization or group
-- inserted without an explicit realm reached the guard with a NULL realm and was
-- rejected. Rename them so the realm is derived before the guard checks it.
ALTER TRIGGER organizations_assign_realm ON organizations RENAME TO organization_assign_realm;
ALTER TRIGGER groups_assign_realm ON groups RENAME TO group_assign_realm;

-- A child group belongs to its parent's environment, as organizations already do.
CREATE FUNCTION assign_group_node_realm() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.realm_id IS NULL THEN
    IF NEW.parent_id IS NOT NULL THEN
      SELECT realm_id INTO NEW.realm_id FROM groups
      WHERE tenant_id=NEW.tenant_id AND id=NEW.parent_id;
    ELSE
      NEW.realm_id := default_development_realm(NEW.tenant_id);
    END IF;
  END IF;
  IF NEW.realm_id IS NULL THEN RAISE EXCEPTION 'Development realm or parent group is required' USING ERRCODE='23502'; END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER group_assign_realm ON groups;
CREATE TRIGGER group_assign_realm BEFORE INSERT ON groups
FOR EACH ROW EXECUTE FUNCTION assign_group_node_realm();

-- Role names are unique per environment since 0069; the tenant-wide conflict
-- target no longer exists, which made owner onboarding fail at this call.
CREATE OR REPLACE FUNCTION provision_workspace_team_roles(workspace uuid) RETURNS void
LANGUAGE sql AS $$
  WITH inserted AS (
    INSERT INTO roles(tenant_id,name)
    VALUES (workspace,'Workspace directory viewer'), (workspace,'Workspace user administrator')
    ON CONFLICT (tenant_id,realm_id,name) DO NOTHING
    RETURNING id,name
  )
  INSERT INTO role_permissions(tenant_id,role_id,permission)
  SELECT workspace,id,permission FROM inserted
  CROSS JOIN (VALUES ('admin:users:read'), ('admin:users:manage'), ('admin:sessions:manage')) AS grants(permission)
  WHERE name='Workspace user administrator' OR permission='admin:users:read';
$$;

-- The flagged operator role is the buyer account that owns the tenant
-- subscription. 0069 limited it to the project workspace holding the grant, so
-- an owner who created another project workspace was locked out of it and could
-- never be granted access (assignments cannot cross environments). The operator
-- path now covers every project workspace of the same tenant; it still requires
-- the explicit role flag, a root-organization grant and an active membership,
-- and never crosses tenants.
CREATE OR REPLACE FUNCTION workspace_operator_permissions(p_tenant uuid, p_user uuid, p_workspace uuid)
RETURNS TABLE(permission text, subtree boolean) LANGUAGE sql STABLE AS $$
  SELECT rp.permission, bool_or(ra.scope='subtree')
  FROM role_assignments ra
  JOIN users u ON u.tenant_id=ra.tenant_id AND u.realm_id=ra.realm_id AND u.id=ra.user_id AND u.enabled
  JOIN memberships m ON m.tenant_id=ra.tenant_id AND m.realm_id=ra.realm_id
    AND m.organization_id=ra.organization_id AND m.user_id=ra.user_id AND m.active
  JOIN roles ro ON ro.tenant_id=ra.tenant_id AND ro.realm_id=ra.realm_id AND ro.id=ra.role_id
  JOIN role_permissions rp ON rp.tenant_id=ro.tenant_id AND rp.realm_id=ro.realm_id AND rp.role_id=ro.id
  JOIN organizations o ON o.tenant_id=ra.tenant_id AND o.realm_id=ra.realm_id AND o.id=ra.organization_id
  WHERE ra.tenant_id=p_tenant AND ra.user_id=p_user AND o.parent_id IS NULL
    AND EXISTS (SELECT 1 FROM buyer_workspaces w WHERE w.tenant_id=p_tenant AND w.id=p_workspace)
    AND ro.workspace_operator
    AND EXISTS (
      SELECT 1 FROM role_permissions owner_permission
      WHERE owner_permission.tenant_id=ro.tenant_id AND owner_permission.realm_id=ro.realm_id
        AND owner_permission.role_id=ro.id AND owner_permission.permission='admin:subscription:read'
    )
  GROUP BY rp.permission
$$;

-- Writes that omit the environment land in the tenant's first Development realm.
-- Ordering by random ids made that choice arbitrary for a tenant with several
-- project workspaces; order by creation instead.
ALTER TABLE realms ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
CREATE OR REPLACE FUNCTION default_development_realm(p_tenant uuid) RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT id FROM realms WHERE tenant_id=p_tenant AND environment='development'
  ORDER BY (lower(name)='primary') DESC,created_at,id LIMIT 1
$$;

-- The realm-deriving triggers reported a missing tenant environment or a missing
-- referenced row as not_null_violation, which the API can only surface as a
-- server error. Report them as the relationship errors they are: check_violation
-- for a tenant without an environment or an unusable parent, and
-- foreign_key_violation for a reference to a row outside the tenant.
CREATE OR REPLACE FUNCTION assign_user_realm() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.realm_id IS NULL THEN NEW.realm_id := default_development_realm(NEW.tenant_id); END IF;
  IF NEW.realm_id IS NULL THEN RAISE EXCEPTION 'tenant has no Development environment' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END; $$;
CREATE OR REPLACE FUNCTION assign_organization_realm() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.realm_id IS NULL THEN
    IF NEW.parent_id IS NOT NULL THEN
      SELECT realm_id INTO NEW.realm_id FROM organizations
      WHERE tenant_id=NEW.tenant_id AND id=NEW.parent_id;
      IF NEW.realm_id IS NULL THEN RAISE EXCEPTION 'invalid parent, tenant, or environment' USING ERRCODE='23514'; END IF;
    ELSE
      NEW.realm_id := default_development_realm(NEW.tenant_id);
    END IF;
  END IF;
  IF NEW.realm_id IS NULL THEN RAISE EXCEPTION 'tenant has no Development environment' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END; $$;
CREATE OR REPLACE FUNCTION assign_group_node_realm() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.realm_id IS NULL THEN
    IF NEW.parent_id IS NOT NULL THEN
      SELECT realm_id INTO NEW.realm_id FROM groups
      WHERE tenant_id=NEW.tenant_id AND id=NEW.parent_id;
      IF NEW.realm_id IS NULL THEN RAISE EXCEPTION 'invalid parent, tenant, or environment' USING ERRCODE='23514'; END IF;
    ELSE
      NEW.realm_id := default_development_realm(NEW.tenant_id);
    END IF;
  END IF;
  IF NEW.realm_id IS NULL THEN RAISE EXCEPTION 'tenant has no Development environment' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END; $$;
CREATE OR REPLACE FUNCTION attach_user_realm() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.realm_id IS NULL THEN
    SELECT u.realm_id INTO NEW.realm_id FROM users u
    WHERE u.tenant_id=NEW.tenant_id AND u.id=NEW.user_id;
  END IF;
  IF NEW.realm_id IS NULL THEN RAISE EXCEPTION 'user not found in tenant' USING ERRCODE='23503'; END IF;
  RETURN NEW;
END; $$;
CREATE OR REPLACE FUNCTION assign_user_reference_realm() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.realm_id IS NULL THEN
    SELECT realm_id INTO NEW.realm_id FROM users WHERE tenant_id=NEW.tenant_id AND id=NEW.user_id;
  END IF;
  IF NEW.realm_id IS NULL THEN RAISE EXCEPTION 'user not found in tenant' USING ERRCODE='23503'; END IF;
  RETURN NEW;
END; $$;
CREATE OR REPLACE FUNCTION assign_role_realm() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.realm_id IS NULL THEN
    SELECT realm_id INTO NEW.realm_id FROM roles WHERE tenant_id=NEW.tenant_id AND id=NEW.role_id;
  END IF;
  IF NEW.realm_id IS NULL THEN RAISE EXCEPTION 'role not found in tenant' USING ERRCODE='23503'; END IF;
  RETURN NEW;
END; $$;
CREATE OR REPLACE FUNCTION assign_group_realm() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.realm_id IS NULL THEN
    SELECT realm_id INTO NEW.realm_id FROM groups WHERE tenant_id=NEW.tenant_id AND id=NEW.group_id;
  END IF;
  IF NEW.realm_id IS NULL THEN RAISE EXCEPTION 'group not found in tenant' USING ERRCODE='23503'; END IF;
  RETURN NEW;
END; $$;
