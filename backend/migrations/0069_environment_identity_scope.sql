-- Split tenant-wide end-user authorization by environment while retaining a
-- workspace-scoped permission path for the buyer/operator account.

-- Older operator-provisioned tenants may contain directory data but no realm.
-- Give that data a Development environment before selecting the backfill target.
-- Reuse the tenant's existing workspace where possible; synthesize a workspace
-- only for the legacy case where the tenant has none.
WITH tenants_needing_development AS (
  SELECT t.id, t.slug
  FROM tenants t
  WHERE NOT EXISTS (
    SELECT 1 FROM realms r WHERE r.tenant_id=t.id AND r.environment='development'
  ) AND (
    EXISTS (SELECT 1 FROM users u WHERE u.tenant_id=t.id)
    OR EXISTS (SELECT 1 FROM organizations o WHERE o.tenant_id=t.id)
    OR EXISTS (SELECT 1 FROM roles ro WHERE ro.tenant_id=t.id)
    OR EXISTS (SELECT 1 FROM groups g WHERE g.tenant_id=t.id)
  )
)
INSERT INTO buyer_workspaces(tenant_id,name)
SELECT t.id, left(t.slug, 85) || ' (legacy)'
FROM tenants_needing_development t
WHERE NOT EXISTS (
  SELECT 1 FROM buyer_workspaces w WHERE w.tenant_id=t.id
)
ON CONFLICT (tenant_id,name) DO NOTHING;

WITH tenants_needing_development AS (
  SELECT t.id AS tenant_id,
    COALESCE(
      (SELECT r.workspace_id FROM realms r WHERE r.tenant_id=t.id
       ORDER BY (lower(r.name)='primary') DESC, r.workspace_id, r.id LIMIT 1),
      (SELECT w.id FROM buyer_workspaces w WHERE w.tenant_id=t.id
       ORDER BY w.created_at, w.id LIMIT 1)
    ) AS workspace_id
  FROM tenants t
  WHERE NOT EXISTS (
    SELECT 1 FROM realms r WHERE r.tenant_id=t.id AND r.environment='development'
  ) AND (
    EXISTS (SELECT 1 FROM users u WHERE u.tenant_id=t.id)
    OR EXISTS (SELECT 1 FROM organizations o WHERE o.tenant_id=t.id)
    OR EXISTS (SELECT 1 FROM roles ro WHERE ro.tenant_id=t.id)
    OR EXISTS (SELECT 1 FROM groups g WHERE g.tenant_id=t.id)
  )
)
INSERT INTO realms(id,tenant_id,workspace_id,name,environment)
SELECT gen_random_uuid(), tenant_id, workspace_id,
  'development-' || left(gen_random_uuid()::text, 12), 'development'
FROM tenants_needing_development
WHERE workspace_id IS NOT NULL;

CREATE TEMP TABLE legacy_development_realms ON COMMIT DROP AS
SELECT DISTINCT ON (tenant_id) tenant_id, id AS realm_id
FROM realms
WHERE environment = 'development'
ORDER BY tenant_id, (lower(name) = 'primary') DESC, workspace_id, id;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM users u
    LEFT JOIN legacy_development_realms d USING (tenant_id)
    WHERE d.realm_id IS NULL
  ) OR EXISTS (
    SELECT 1 FROM organizations o
    LEFT JOIN legacy_development_realms d USING (tenant_id)
    WHERE d.realm_id IS NULL
  ) OR EXISTS (
    SELECT 1 FROM roles ro
    LEFT JOIN legacy_development_realms d USING (tenant_id)
    WHERE d.realm_id IS NULL
  ) OR EXISTS (
    SELECT 1 FROM groups g
    LEFT JOIN legacy_development_realms d USING (tenant_id)
    WHERE d.realm_id IS NULL
  ) THEN
    RAISE EXCEPTION 'cannot scope legacy identity data: tenant has no Development realm';
  END IF;
END;
$$;

ALTER TABLE users ADD COLUMN realm_id uuid;
UPDATE users u SET realm_id = d.realm_id
FROM legacy_development_realms d WHERE d.tenant_id = u.tenant_id;
ALTER TABLE users ALTER COLUMN realm_id SET NOT NULL;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_tenant_id_username_key;
ALTER TABLE users ADD CONSTRAINT users_realm_username_unique UNIQUE (tenant_id, realm_id, username);
ALTER TABLE users ADD CONSTRAINT users_tenant_realm_id_unique UNIQUE (tenant_id, realm_id, id);
ALTER TABLE users ADD CONSTRAINT users_realm_fk
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE;
-- Usernames and email addresses identify accounts within an environment. The
-- former tenant-wide indexes prevented isolated Dev and Production directories
-- from using the same login name/address.
DROP INDEX IF EXISTS users_tenant_email_idx;
CREATE UNIQUE INDEX users_environment_email_idx
  ON users(tenant_id, realm_id, lower(email)) WHERE email IS NOT NULL;
DROP INDEX IF EXISTS users_tenant_username_casefold;
CREATE UNIQUE INDEX users_environment_username_casefold
  ON users(tenant_id, realm_id, lower(username));

CREATE FUNCTION default_development_realm(p_tenant uuid) RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT id FROM realms WHERE tenant_id=p_tenant AND environment='development'
  ORDER BY (lower(name)='primary') DESC,workspace_id,id LIMIT 1
$$;
CREATE FUNCTION assign_user_realm() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.realm_id IS NULL THEN NEW.realm_id := default_development_realm(NEW.tenant_id); END IF;
  IF NEW.realm_id IS NULL THEN RAISE EXCEPTION 'Development realm is required' USING ERRCODE='23502'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER users_assign_realm BEFORE INSERT ON users
FOR EACH ROW EXECUTE FUNCTION assign_user_realm();
CREATE FUNCTION deny_identity_realm_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.tenant_id <> NEW.tenant_id OR OLD.realm_id <> NEW.realm_id THEN
    RAISE EXCEPTION 'identity tenant and environment cannot change' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER users_realm_immutable BEFORE UPDATE OF tenant_id,realm_id ON users
FOR EACH ROW EXECUTE FUNCTION deny_identity_realm_change();

-- Passwords stay with the Development account during the cutover. Existing
-- browser sessions are expired so a pre-cutover cookie cannot be replayed in
-- another environment. New sessions inherit the account's realm in the DB.
CREATE FUNCTION attach_user_realm() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.realm_id IS NULL THEN
    SELECT u.realm_id INTO NEW.realm_id FROM users u
    WHERE u.tenant_id=NEW.tenant_id AND u.id=NEW.user_id;
  END IF;
  IF NEW.realm_id IS NULL THEN
    RAISE EXCEPTION 'identity realm is required' USING ERRCODE='23502';
  END IF;
  RETURN NEW;
END; $$;

ALTER TABLE user_credentials ADD COLUMN realm_id uuid;
UPDATE user_credentials c SET realm_id=u.realm_id
FROM users u WHERE u.tenant_id=c.tenant_id AND u.id=c.user_id;
ALTER TABLE user_credentials ALTER COLUMN realm_id SET NOT NULL;
ALTER TABLE user_credentials ADD CONSTRAINT user_credentials_same_realm_fk
  FOREIGN KEY (tenant_id,realm_id,user_id) REFERENCES users(tenant_id,realm_id,id) ON DELETE CASCADE;
CREATE TRIGGER user_credentials_attach_realm BEFORE INSERT ON user_credentials
FOR EACH ROW EXECUTE FUNCTION attach_user_realm();

ALTER TABLE user_sessions ADD COLUMN realm_id uuid;
UPDATE user_sessions ss SET realm_id=u.realm_id,expires_at=LEAST(ss.expires_at,now())
FROM users u WHERE u.tenant_id=ss.tenant_id AND u.id=ss.user_id;
ALTER TABLE user_sessions ALTER COLUMN realm_id SET NOT NULL;
ALTER TABLE user_sessions ADD CONSTRAINT user_sessions_same_realm_fk
  FOREIGN KEY (tenant_id,realm_id,user_id) REFERENCES users(tenant_id,realm_id,id) ON DELETE CASCADE;
CREATE TRIGGER user_sessions_attach_realm BEFORE INSERT ON user_sessions
FOR EACH ROW EXECUTE FUNCTION attach_user_realm();

ALTER TABLE organizations ADD COLUMN realm_id uuid;
UPDATE organizations o SET realm_id = d.realm_id
FROM legacy_development_realms d WHERE d.tenant_id = o.tenant_id;
ALTER TABLE organizations ALTER COLUMN realm_id SET NOT NULL;
ALTER TABLE organizations ADD CONSTRAINT organizations_tenant_realm_id_unique UNIQUE (tenant_id, realm_id, id);
ALTER TABLE organizations ADD CONSTRAINT organizations_realm_fk
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE;
ALTER TABLE organizations DROP CONSTRAINT IF EXISTS organizations_tenant_id_parent_id_fkey;
ALTER TABLE organizations ADD CONSTRAINT organizations_parent_same_realm_fk
  FOREIGN KEY (tenant_id, realm_id, parent_id)
  REFERENCES organizations(tenant_id, realm_id, id) DEFERRABLE;
CREATE FUNCTION assign_organization_realm() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.realm_id IS NULL THEN
    IF NEW.parent_id IS NOT NULL THEN
      SELECT realm_id INTO NEW.realm_id FROM organizations
      WHERE tenant_id=NEW.tenant_id AND id=NEW.parent_id;
    ELSE
      NEW.realm_id := default_development_realm(NEW.tenant_id);
    END IF;
  END IF;
  IF NEW.realm_id IS NULL THEN RAISE EXCEPTION 'Development realm or parent organization is required' USING ERRCODE='23502'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER organizations_assign_realm BEFORE INSERT ON organizations
FOR EACH ROW EXECUTE FUNCTION assign_organization_realm();

ALTER TABLE roles ADD COLUMN realm_id uuid;
UPDATE roles ro SET realm_id = d.realm_id
FROM legacy_development_realms d WHERE d.tenant_id = ro.tenant_id;
ALTER TABLE roles ALTER COLUMN realm_id SET NOT NULL;
ALTER TABLE roles DROP CONSTRAINT IF EXISTS roles_tenant_id_name_key;
ALTER TABLE roles ADD CONSTRAINT roles_realm_name_unique UNIQUE (tenant_id, realm_id, name);
ALTER TABLE roles ADD CONSTRAINT roles_tenant_realm_id_unique UNIQUE (tenant_id, realm_id, id);
ALTER TABLE roles ADD CONSTRAINT roles_realm_fk
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE;
ALTER TABLE roles ADD COLUMN workspace_operator boolean NOT NULL DEFAULT false;
UPDATE roles SET workspace_operator=true WHERE name='Workspace owner';
CREATE TRIGGER roles_assign_realm BEFORE INSERT ON roles
FOR EACH ROW EXECUTE FUNCTION assign_user_realm();
CREATE TRIGGER roles_realm_immutable BEFORE UPDATE OF tenant_id,realm_id ON roles
FOR EACH ROW EXECUTE FUNCTION deny_identity_realm_change();

ALTER TABLE role_permissions ADD COLUMN realm_id uuid;
UPDATE role_permissions rp SET realm_id = ro.realm_id
FROM roles ro WHERE ro.tenant_id = rp.tenant_id AND ro.id = rp.role_id;
ALTER TABLE role_permissions ALTER COLUMN realm_id SET NOT NULL;
ALTER TABLE role_permissions DROP CONSTRAINT IF EXISTS role_permissions_pkey;
ALTER TABLE role_permissions ADD CONSTRAINT role_permissions_pkey PRIMARY KEY (tenant_id, realm_id, role_id, permission);
ALTER TABLE role_permissions ADD CONSTRAINT role_permissions_role_same_realm_fk
  FOREIGN KEY (tenant_id, realm_id, role_id) REFERENCES roles(tenant_id, realm_id, id) ON DELETE CASCADE;
CREATE FUNCTION assign_role_realm() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.realm_id IS NULL THEN
    SELECT realm_id INTO NEW.realm_id FROM roles WHERE tenant_id=NEW.tenant_id AND id=NEW.role_id;
  END IF;
  IF NEW.realm_id IS NULL THEN RAISE EXCEPTION 'role realm is required' USING ERRCODE='23502'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER role_permissions_assign_realm BEFORE INSERT ON role_permissions
FOR EACH ROW EXECUTE FUNCTION assign_role_realm();

ALTER TABLE role_composites ADD COLUMN realm_id uuid;
UPDATE role_composites rc SET realm_id = ro.realm_id
FROM roles ro WHERE ro.tenant_id = rc.tenant_id AND ro.id = rc.role_id;
ALTER TABLE role_composites ALTER COLUMN realm_id SET NOT NULL;
ALTER TABLE role_composites DROP CONSTRAINT IF EXISTS role_composites_pkey;
ALTER TABLE role_composites ADD CONSTRAINT role_composites_pkey PRIMARY KEY (tenant_id, realm_id, role_id, child_role_id);
ALTER TABLE role_composites ADD CONSTRAINT role_composites_role_same_realm_fk
  FOREIGN KEY (tenant_id, realm_id, role_id) REFERENCES roles(tenant_id, realm_id, id) ON DELETE CASCADE;
ALTER TABLE role_composites ADD CONSTRAINT role_composites_child_same_realm_fk
  FOREIGN KEY (tenant_id, realm_id, child_role_id) REFERENCES roles(tenant_id, realm_id, id) ON DELETE CASCADE;
CREATE TRIGGER role_composites_assign_realm BEFORE INSERT ON role_composites
FOR EACH ROW EXECUTE FUNCTION assign_role_realm();

ALTER TABLE memberships ADD COLUMN realm_id uuid;
UPDATE memberships m SET realm_id = u.realm_id
FROM users u WHERE u.tenant_id = m.tenant_id AND u.id = m.user_id;
ALTER TABLE memberships ALTER COLUMN realm_id SET NOT NULL;
ALTER TABLE memberships DROP CONSTRAINT IF EXISTS memberships_pkey;
ALTER TABLE memberships ADD CONSTRAINT memberships_pkey PRIMARY KEY (tenant_id, realm_id, organization_id, user_id);
ALTER TABLE memberships ADD CONSTRAINT memberships_user_same_realm_fk
  FOREIGN KEY (tenant_id, realm_id, user_id) REFERENCES users(tenant_id, realm_id, id) ON DELETE CASCADE;
ALTER TABLE memberships ADD CONSTRAINT memberships_org_same_realm_fk
  FOREIGN KEY (tenant_id, realm_id, organization_id) REFERENCES organizations(tenant_id, realm_id, id) ON DELETE CASCADE;
CREATE FUNCTION assign_user_reference_realm() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.realm_id IS NULL THEN
    SELECT realm_id INTO NEW.realm_id FROM users WHERE tenant_id=NEW.tenant_id AND id=NEW.user_id;
  END IF;
  IF NEW.realm_id IS NULL THEN RAISE EXCEPTION 'user realm is required' USING ERRCODE='23502'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER memberships_assign_realm BEFORE INSERT ON memberships
FOR EACH ROW EXECUTE FUNCTION assign_user_reference_realm();

ALTER TABLE role_assignments ADD COLUMN realm_id uuid;
UPDATE role_assignments ra SET realm_id = m.realm_id
FROM memberships m
WHERE m.tenant_id = ra.tenant_id AND m.organization_id = ra.organization_id AND m.user_id = ra.user_id;
ALTER TABLE role_assignments ALTER COLUMN realm_id SET NOT NULL;
ALTER TABLE role_assignments DROP CONSTRAINT IF EXISTS role_assignments_tenant_id_role_id_user_id_organization_id_scope_key;
ALTER TABLE role_assignments ADD CONSTRAINT role_assignments_realm_unique
  UNIQUE (tenant_id, realm_id, role_id, user_id, organization_id, scope);
ALTER TABLE role_assignments ADD CONSTRAINT role_assignments_user_same_realm_fk
  FOREIGN KEY (tenant_id, realm_id, user_id) REFERENCES users(tenant_id, realm_id, id) ON DELETE CASCADE;
ALTER TABLE role_assignments ADD CONSTRAINT role_assignments_org_same_realm_fk
  FOREIGN KEY (tenant_id, realm_id, organization_id) REFERENCES organizations(tenant_id, realm_id, id) ON DELETE CASCADE;
ALTER TABLE role_assignments ADD CONSTRAINT role_assignments_membership_same_realm_fk
  FOREIGN KEY (tenant_id, realm_id, organization_id, user_id)
  REFERENCES memberships(tenant_id, realm_id, organization_id, user_id) ON DELETE CASCADE;
ALTER TABLE role_assignments ADD CONSTRAINT role_assignments_role_same_realm_fk
  FOREIGN KEY (tenant_id, realm_id, role_id) REFERENCES roles(tenant_id, realm_id, id) ON DELETE CASCADE;
CREATE TRIGGER role_assignments_assign_realm BEFORE INSERT ON role_assignments
FOR EACH ROW EXECUTE FUNCTION assign_user_reference_realm();

ALTER TABLE groups ADD COLUMN realm_id uuid;
UPDATE groups g SET realm_id = d.realm_id
FROM legacy_development_realms d WHERE d.tenant_id = g.tenant_id;
ALTER TABLE groups ALTER COLUMN realm_id SET NOT NULL;
ALTER TABLE groups ADD CONSTRAINT groups_tenant_realm_id_unique UNIQUE (tenant_id, realm_id, id);
ALTER TABLE groups ADD CONSTRAINT groups_realm_fk
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE;
CREATE TRIGGER groups_assign_realm BEFORE INSERT ON groups
FOR EACH ROW EXECUTE FUNCTION assign_user_realm();
ALTER TABLE groups DROP CONSTRAINT IF EXISTS groups_tenant_id_parent_id_fkey;
ALTER TABLE groups ADD CONSTRAINT groups_parent_same_realm_fk
  FOREIGN KEY (tenant_id, realm_id, parent_id) REFERENCES groups(tenant_id, realm_id, id) DEFERRABLE;
DROP INDEX IF EXISTS group_sibling_name_idx;
CREATE UNIQUE INDEX groups_sibling_name_realm_idx
  ON groups(tenant_id, realm_id, COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), name);

CREATE OR REPLACE FUNCTION verify_group_hierarchy() RETURNS trigger AS $$
DECLARE has_cycle boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.tenant_id::text || ':' || NEW.realm_id::text, 174));
  IF NEW.parent_id IS NULL THEN RETURN NEW; END IF;
  IF NEW.parent_id=NEW.id THEN RAISE EXCEPTION 'group cycle' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS (SELECT 1 FROM groups WHERE id=NEW.parent_id AND tenant_id=NEW.tenant_id AND realm_id=NEW.realm_id)
  THEN RAISE EXCEPTION 'invalid parent, tenant, or environment' USING ERRCODE='23514'; END IF;
  WITH RECURSIVE ancestors(id,parent_id,path) AS (
    SELECT g.id,g.parent_id,ARRAY[g.id] FROM groups g
    WHERE g.id=NEW.parent_id AND g.tenant_id=NEW.tenant_id AND g.realm_id=NEW.realm_id
    UNION ALL
    SELECT p.id,p.parent_id,a.path||p.id FROM groups p JOIN ancestors a ON p.id=a.parent_id
    WHERE p.tenant_id=NEW.tenant_id AND p.realm_id=NEW.realm_id AND NOT p.id=ANY(a.path)
  ) SELECT EXISTS(SELECT 1 FROM ancestors WHERE id=NEW.id) INTO has_cycle;
  IF has_cycle THEN RAISE EXCEPTION 'group cycle' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION deny_group_tenant_change() RETURNS trigger AS $$
BEGIN
  IF OLD.tenant_id <> NEW.tenant_id OR OLD.realm_id <> NEW.realm_id THEN
    RAISE EXCEPTION 'group tenant and environment cannot change' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS group_realm_immutable ON groups;
CREATE TRIGGER group_realm_immutable BEFORE UPDATE OF realm_id ON groups
FOR EACH ROW EXECUTE FUNCTION deny_group_tenant_change();

ALTER TABLE group_members ADD COLUMN realm_id uuid;
UPDATE group_members gm SET realm_id = u.realm_id
FROM users u WHERE u.tenant_id = gm.tenant_id AND u.id = gm.user_id;
ALTER TABLE group_members ALTER COLUMN realm_id SET NOT NULL;
ALTER TABLE group_members DROP CONSTRAINT IF EXISTS group_members_pkey;
ALTER TABLE group_members ADD CONSTRAINT group_members_pkey PRIMARY KEY (tenant_id, realm_id, group_id, user_id);
ALTER TABLE group_members ADD CONSTRAINT group_members_user_same_realm_fk
  FOREIGN KEY (tenant_id, realm_id, user_id) REFERENCES users(tenant_id, realm_id, id) ON DELETE CASCADE;
ALTER TABLE group_members ADD CONSTRAINT group_members_group_same_realm_fk
  FOREIGN KEY (tenant_id, realm_id, group_id) REFERENCES groups(tenant_id, realm_id, id) ON DELETE CASCADE;
CREATE TRIGGER group_members_assign_realm BEFORE INSERT ON group_members
FOR EACH ROW EXECUTE FUNCTION assign_user_reference_realm();

ALTER TABLE group_role_assignments ADD COLUMN realm_id uuid;
UPDATE group_role_assignments gra SET realm_id = o.realm_id
FROM organizations o WHERE o.tenant_id = gra.tenant_id AND o.id = gra.organization_id;
ALTER TABLE group_role_assignments ALTER COLUMN realm_id SET NOT NULL;
ALTER TABLE group_role_assignments DROP CONSTRAINT IF EXISTS group_role_assignments_tenant_id_group_id_role_id_organization_id_scope_key;
ALTER TABLE group_role_assignments ADD CONSTRAINT group_role_assignments_realm_unique
  UNIQUE (tenant_id, realm_id, group_id, role_id, organization_id, scope);
ALTER TABLE group_role_assignments ADD CONSTRAINT group_role_assignments_org_same_realm_fk
  FOREIGN KEY (tenant_id, realm_id, organization_id) REFERENCES organizations(tenant_id, realm_id, id) ON DELETE CASCADE;
ALTER TABLE group_role_assignments ADD CONSTRAINT group_role_assignments_group_member_same_realm_fk
  FOREIGN KEY (tenant_id, realm_id, group_id) REFERENCES groups(tenant_id, realm_id, id) ON DELETE CASCADE;
ALTER TABLE group_role_assignments ADD CONSTRAINT group_role_assignments_role_same_realm_fk
  FOREIGN KEY (tenant_id, realm_id, role_id) REFERENCES roles(tenant_id, realm_id, id) ON DELETE CASCADE;
CREATE FUNCTION assign_group_realm() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.realm_id IS NULL THEN
    SELECT realm_id INTO NEW.realm_id FROM groups WHERE tenant_id=NEW.tenant_id AND id=NEW.group_id;
  END IF;
  IF NEW.realm_id IS NULL THEN RAISE EXCEPTION 'group realm is required' USING ERRCODE='23502'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER group_role_assignments_assign_realm BEFORE INSERT ON group_role_assignments
FOR EACH ROW EXECUTE FUNCTION assign_group_realm();

-- Every environment needs a root for its own directory. Existing identity data is
-- retained only in the selected Development realm; other roots start empty.
INSERT INTO organizations(tenant_id, realm_id, parent_id, name)
SELECT r.tenant_id, r.id, NULL, 'Workspace root'
FROM realms r
WHERE NOT EXISTS (
  SELECT 1 FROM organizations o WHERE o.tenant_id = r.tenant_id AND o.realm_id = r.id AND o.parent_id IS NULL
);

CREATE OR REPLACE FUNCTION verify_organization_hierarchy() RETURNS trigger AS $$
DECLARE has_cycle boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.tenant_id::text || ':' || NEW.realm_id::text, 173));
  IF NEW.parent_id IS NULL THEN RETURN NEW; END IF;
  IF NEW.parent_id=NEW.id THEN RAISE EXCEPTION 'organization cycle' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM organizations WHERE id=NEW.parent_id AND tenant_id=NEW.tenant_id AND realm_id=NEW.realm_id
  ) THEN RAISE EXCEPTION 'invalid parent, tenant, or environment' USING ERRCODE='23514'; END IF;
  WITH RECURSIVE ancestors(id,parent_id,path) AS (
    SELECT o.id,o.parent_id,ARRAY[o.id] FROM organizations o
    WHERE o.id=NEW.parent_id AND o.tenant_id=NEW.tenant_id AND o.realm_id=NEW.realm_id
    UNION ALL
    SELECT p.id,p.parent_id,a.path||p.id FROM organizations p JOIN ancestors a ON p.id=a.parent_id
    WHERE p.tenant_id=NEW.tenant_id AND p.realm_id=NEW.realm_id AND NOT p.id=ANY(a.path)
  ) SELECT EXISTS(SELECT 1 FROM ancestors WHERE id=NEW.id) INTO has_cycle;
  IF has_cycle THEN RAISE EXCEPTION 'organization cycle' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
CREATE OR REPLACE FUNCTION deny_organization_tenant_change() RETURNS trigger AS $$
BEGIN
  IF OLD.tenant_id <> NEW.tenant_id OR OLD.realm_id <> NEW.realm_id THEN
    RAISE EXCEPTION 'organization tenant and environment cannot change' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS organization_realm_immutable ON organizations;
CREATE TRIGGER organization_realm_immutable BEFORE UPDATE OF realm_id ON organizations
FOR EACH ROW EXECUTE FUNCTION deny_organization_tenant_change();

CREATE OR REPLACE FUNCTION organization_reach(p_tenant uuid, p_org uuid, p_subtree boolean)
RETURNS TABLE(id uuid, depth integer) LANGUAGE sql STABLE AS $$
  WITH RECURSIVE reach(id, depth, realm_id) AS (
    SELECT o.id, 0, o.realm_id FROM organizations o WHERE o.tenant_id = p_tenant AND o.id = p_org
    UNION ALL
    SELECT c.id, r.depth + 1, r.realm_id FROM organizations c
    JOIN reach r ON c.parent_id = r.id AND c.tenant_id = p_tenant AND c.realm_id = r.realm_id
    WHERE p_subtree AND r.depth < 10000
  )
  SELECT id, depth FROM reach
$$;

CREATE OR REPLACE FUNCTION workspace_operator_permissions(p_tenant uuid, p_user uuid, p_workspace uuid)
RETURNS TABLE(permission text, subtree boolean) LANGUAGE sql STABLE AS $$
  SELECT rp.permission, bool_or(ra.scope='subtree')
  FROM role_assignments ra
  JOIN memberships m ON m.tenant_id=ra.tenant_id AND m.realm_id=ra.realm_id
    AND m.organization_id=ra.organization_id AND m.user_id=ra.user_id AND m.active
  JOIN roles ro ON ro.tenant_id=ra.tenant_id AND ro.realm_id=ra.realm_id AND ro.id=ra.role_id
  JOIN role_permissions rp ON rp.tenant_id=ro.tenant_id AND rp.realm_id=ro.realm_id AND rp.role_id=ro.id
  JOIN organizations o ON o.tenant_id=ra.tenant_id AND o.realm_id=ra.realm_id AND o.id=ra.organization_id
  JOIN realms source_realm ON source_realm.tenant_id=o.tenant_id AND source_realm.id=o.realm_id
  WHERE ra.tenant_id=p_tenant AND ra.user_id=p_user AND o.parent_id IS NULL
    AND source_realm.workspace_id=p_workspace
    AND ro.workspace_operator
    AND EXISTS (
      SELECT 1 FROM role_permissions owner_permission
      WHERE owner_permission.tenant_id=ro.tenant_id AND owner_permission.realm_id=ro.realm_id
        AND owner_permission.role_id=ro.id AND owner_permission.permission='admin:subscription:read'
    )
  GROUP BY rp.permission
$$;

CREATE OR REPLACE FUNCTION user_grant_organizations(p_tenant uuid, p_user uuid)
RETURNS TABLE(organization_id uuid) LANGUAGE sql STABLE AS $$
  WITH RECURSIVE user_realm AS (
    SELECT realm_id FROM users WHERE tenant_id=p_tenant AND id=p_user
  ), eff_groups(id, parent_id, depth, realm_id) AS (
    SELECT g.id, g.parent_id, 0, gm.realm_id FROM groups g
    JOIN group_members gm ON gm.tenant_id=g.tenant_id AND gm.group_id=g.id
    JOIN user_realm ur ON ur.realm_id=gm.realm_id
    WHERE g.tenant_id=p_tenant AND gm.user_id=p_user
    UNION ALL
    SELECT p.id,p.parent_id,e.depth+1,e.realm_id FROM groups p JOIN eff_groups e
      ON e.parent_id=p.id AND p.tenant_id=p_tenant AND p.realm_id=e.realm_id WHERE e.depth<10000
  )
  SELECT ra.organization_id FROM role_assignments ra
  JOIN user_realm ur ON ur.realm_id=ra.realm_id
  WHERE ra.tenant_id=p_tenant AND ra.user_id=p_user
  UNION
  SELECT gra.organization_id FROM group_role_assignments gra
  JOIN user_realm ur ON ur.realm_id=gra.realm_id
  WHERE gra.tenant_id=p_tenant AND gra.group_id IN (SELECT id FROM eff_groups)
  UNION
  SELECT o.id FROM realms r
  JOIN organizations o ON o.tenant_id=r.tenant_id AND o.realm_id=r.id AND o.parent_id IS NULL
  WHERE r.tenant_id=p_tenant
    AND EXISTS (SELECT 1 FROM workspace_operator_permissions(p_tenant,p_user,r.workspace_id))
$$;

CREATE OR REPLACE FUNCTION effective_permissions(p_tenant uuid, p_user uuid, p_org uuid)
RETURNS TABLE(permission text, subtree boolean) LANGUAGE sql STABLE AS $$
  WITH RECURSIVE
  target(id, parent_id, depth, realm_id) AS (
    SELECT o.id, o.parent_id, 0, o.realm_id FROM organizations o WHERE o.tenant_id = p_tenant AND o.id = p_org
    UNION ALL
    SELECT p.id, p.parent_id, t.depth + 1, t.realm_id FROM organizations p
    JOIN target t ON t.parent_id = p.id AND p.tenant_id = p_tenant AND p.realm_id=t.realm_id
    WHERE t.depth < 10000
  ),
  user_realm AS (
    SELECT realm_id FROM users WHERE tenant_id=p_tenant AND id=p_user AND enabled
  ),
  eff_groups(id, parent_id, depth, realm_id) AS (
    SELECT g.id, g.parent_id, 0, gm.realm_id FROM groups g
    JOIN group_members gm ON gm.tenant_id = g.tenant_id AND gm.group_id = g.id
    JOIN user_realm ur ON ur.realm_id=gm.realm_id
    WHERE g.tenant_id = p_tenant AND gm.user_id = p_user
    UNION ALL
    SELECT p.id, p.parent_id, e.depth + 1, e.realm_id FROM groups p
    JOIN eff_groups e ON e.parent_id = p.id AND p.tenant_id = p_tenant AND p.realm_id=e.realm_id WHERE e.depth < 10000
  ),
  grants(role_id, organization_id, scope, realm_id) AS (
    SELECT ra.role_id, ra.organization_id, ra.scope, ra.realm_id FROM role_assignments ra
    JOIN memberships m ON m.tenant_id = ra.tenant_id AND m.realm_id=ra.realm_id
      AND m.user_id = ra.user_id AND m.organization_id = ra.organization_id AND m.active
    JOIN user_realm ur ON ur.realm_id=ra.realm_id
    WHERE ra.tenant_id = p_tenant AND ra.user_id = p_user
    UNION
    SELECT gra.role_id, gra.organization_id, gra.scope, gra.realm_id FROM group_role_assignments gra
    JOIN user_realm ur ON ur.realm_id=gra.realm_id
    WHERE gra.tenant_id = p_tenant AND gra.group_id IN (SELECT id FROM eff_groups)
  ),
  eff_roles(role_id, organization_id, scope, realm_id, path) AS (
    SELECT g.role_id, g.organization_id, g.scope, g.realm_id, ARRAY[g.role_id] FROM grants g
    UNION ALL
    SELECT c.child_role_id, e.organization_id, e.scope, e.realm_id, e.path || c.child_role_id
    FROM role_composites c JOIN eff_roles e ON c.role_id = e.role_id AND c.tenant_id = p_tenant AND c.realm_id=e.realm_id
    WHERE NOT c.child_role_id = ANY(e.path)
  ),
  directory_permissions(permission, subtree) AS (
    SELECT rp.permission, bool_or(er.scope = 'subtree')
    FROM eff_roles er
    JOIN role_permissions rp ON rp.tenant_id = p_tenant AND rp.realm_id=er.realm_id AND rp.role_id = er.role_id
    JOIN target t ON t.id = er.organization_id AND t.realm_id=er.realm_id
    WHERE EXISTS (SELECT 1 FROM user_realm)
      AND EXISTS (SELECT 1 FROM user_realm ur WHERE ur.realm_id=er.realm_id)
      AND (er.scope = 'subtree' OR (er.scope = 'local' AND t.depth = 0))
    GROUP BY rp.permission
  ),
  workspace_permissions(permission, subtree) AS (
    SELECT wp.permission, bool_or(wp.subtree)
    FROM target t
    JOIN realms r ON r.tenant_id=p_tenant AND r.id=t.realm_id
    CROSS JOIN LATERAL workspace_operator_permissions(p_tenant,p_user,r.workspace_id) wp
    GROUP BY wp.permission
  )
  SELECT permission, bool_or(subtree) FROM (
    SELECT permission, subtree FROM directory_permissions
    UNION ALL
    SELECT permission, subtree FROM workspace_permissions
  ) permissions
  GROUP BY permission
$$;

CREATE OR REPLACE FUNCTION held_permissions(p_tenant uuid, p_user uuid, p_org uuid)
RETURNS TABLE(permission text, subtree boolean) LANGUAGE sql STABLE AS $$
  WITH RECURSIVE
  target(id,parent_id,depth,realm_id) AS (
    SELECT o.id,o.parent_id,0,o.realm_id FROM organizations o WHERE o.tenant_id=p_tenant AND o.id=p_org
    UNION ALL
    SELECT p.id,p.parent_id,t.depth+1,t.realm_id FROM organizations p JOIN target t
      ON t.parent_id=p.id AND p.tenant_id=p_tenant AND p.realm_id=t.realm_id WHERE t.depth<10000
  ),
  groups_for_user(id,parent_id,depth,realm_id) AS (
    SELECT g.id,g.parent_id,0,gm.realm_id FROM groups g JOIN group_members gm
      ON gm.tenant_id=g.tenant_id AND gm.group_id=g.id
    JOIN users u ON u.tenant_id=gm.tenant_id AND u.id=gm.user_id AND u.realm_id=gm.realm_id
    WHERE g.tenant_id=p_tenant AND gm.user_id=p_user
    UNION ALL
    SELECT p.id,p.parent_id,g.depth+1,g.realm_id FROM groups p JOIN groups_for_user g
      ON g.parent_id=p.id AND p.tenant_id=p_tenant AND p.realm_id=g.realm_id WHERE g.depth<10000
  ),
  grants(role_id,organization_id,scope,realm_id) AS (
    SELECT ra.role_id,ra.organization_id,ra.scope,ra.realm_id FROM role_assignments ra
    JOIN memberships m ON m.tenant_id=ra.tenant_id AND m.realm_id=ra.realm_id
      AND m.organization_id=ra.organization_id AND m.user_id=ra.user_id AND m.active
    JOIN users u ON u.tenant_id=ra.tenant_id AND u.id=ra.user_id AND u.realm_id=ra.realm_id
    WHERE ra.tenant_id=p_tenant AND ra.user_id=p_user
    UNION
    SELECT gra.role_id,gra.organization_id,gra.scope,gra.realm_id FROM group_role_assignments gra
    JOIN groups_for_user g ON g.id=gra.group_id AND g.realm_id=gra.realm_id
    WHERE gra.tenant_id=p_tenant
  ),
  effective_roles(role_id,organization_id,scope,realm_id,path) AS (
    SELECT g.role_id,g.organization_id,g.scope,g.realm_id,ARRAY[g.role_id] FROM grants g
    UNION ALL
    SELECT c.child_role_id,e.organization_id,e.scope,e.realm_id,e.path||c.child_role_id
    FROM role_composites c JOIN effective_roles e ON c.role_id=e.role_id AND c.tenant_id=p_tenant AND c.realm_id=e.realm_id
    WHERE NOT c.child_role_id=ANY(e.path)
  ),
  direct(permission,subtree) AS (
    SELECT rp.permission,bool_or(er.scope='subtree') FROM effective_roles er
    JOIN role_permissions rp ON rp.tenant_id=p_tenant AND rp.realm_id=er.realm_id AND rp.role_id=er.role_id
    JOIN target t ON t.id=er.organization_id AND t.realm_id=er.realm_id
    WHERE er.scope='subtree' OR (er.scope='local' AND t.depth=0)
    GROUP BY rp.permission
  ),
  workspace(permission,subtree) AS (
    SELECT wp.permission,bool_or(wp.subtree) FROM target t
    JOIN realms r ON r.tenant_id=p_tenant AND r.id=t.realm_id
    CROSS JOIN LATERAL workspace_operator_permissions(p_tenant,p_user,r.workspace_id) wp
    GROUP BY wp.permission
  )
  SELECT permission,subtree FROM direct
  UNION
  SELECT permission,subtree FROM workspace
$$;

CREATE INDEX memberships_realm_user_idx ON memberships(tenant_id,realm_id,user_id);
CREATE INDEX role_assignments_realm_user_idx ON role_assignments(tenant_id,realm_id,user_id);
CREATE INDEX organizations_realm_parent_idx ON organizations(tenant_id,realm_id,parent_id);

-- SCIM external identifiers have the same environment boundary as usernames.
DROP INDEX IF EXISTS users_tenant_external_id;
CREATE UNIQUE INDEX users_environment_external_id
  ON users (tenant_id, realm_id, external_id)
  WHERE external_id IS NOT NULL AND scim_deleted_at IS NULL;

-- Realm-bound protocol records must not outlive the user's Development-only
-- placement as usable grants. Expire all pre-cutover browser sessions above;
-- revoke their token grants, discard short-lived authorization codes, and
-- remove realm bindings whose provider realm no longer matches the user.
CREATE TEMP TABLE environment_cutover_counts ON COMMIT DROP AS
SELECT t.id AS tenant_id,
  (SELECT count(*) FROM oauth_tokens x WHERE x.tenant_id=t.id AND x.revoked_at IS NULL) AS revoked_tokens,
  (SELECT count(*) FROM oauth_codes x WHERE x.tenant_id=t.id) AS removed_codes,
  (SELECT count(*) FROM oauth_consents x WHERE x.tenant_id=t.id AND EXISTS (
    SELECT 1 FROM users u WHERE u.tenant_id=x.tenant_id AND u.id=x.user_id AND u.realm_id<>x.realm_id
  )) AS removed_consents,
  (SELECT count(*) FROM external_identity_links x WHERE x.tenant_id=t.id AND EXISTS (
    SELECT 1 FROM users u WHERE u.tenant_id=x.tenant_id AND u.id=x.user_id AND u.realm_id<>x.realm_id
  ))
  + (SELECT count(*) FROM ldap_identity_links x WHERE x.tenant_id=t.id AND EXISTS (
    SELECT 1 FROM users u WHERE u.tenant_id=x.tenant_id AND u.id=x.user_id AND u.realm_id<>x.realm_id
  ))
  + (SELECT count(*) FROM kerberos_identity_links x WHERE x.tenant_id=t.id AND EXISTS (
    SELECT 1 FROM users u WHERE u.tenant_id=x.tenant_id AND u.id=x.user_id AND u.realm_id<>x.realm_id
  )) AS removed_identity_links
FROM tenants t;

UPDATE oauth_tokens SET revoked_at=COALESCE(revoked_at,now()) WHERE revoked_at IS NULL;
DELETE FROM oauth_codes;
DELETE FROM oauth_tokens x USING users u
WHERE u.tenant_id=x.tenant_id AND u.id=x.user_id AND u.realm_id<>x.realm_id;
DELETE FROM oauth_consents x USING users u
WHERE u.tenant_id=x.tenant_id AND u.id=x.user_id AND u.realm_id<>x.realm_id;
DELETE FROM external_identity_links x USING users u
WHERE u.tenant_id=x.tenant_id AND u.id=x.user_id AND u.realm_id<>x.realm_id;
DELETE FROM ldap_identity_links x USING users u
WHERE u.tenant_id=x.tenant_id AND u.id=x.user_id AND u.realm_id<>x.realm_id;
DELETE FROM kerberos_identity_links x USING users u
WHERE u.tenant_id=x.tenant_id AND u.id=x.user_id AND u.realm_id<>x.realm_id;
DELETE FROM federation_oidc_sessions x USING users u
WHERE u.tenant_id=x.tenant_id AND u.id=x.user_id AND u.realm_id<>x.realm_id;
DELETE FROM federation_saml_sessions x USING users u
WHERE u.tenant_id=x.tenant_id AND u.id=x.user_id AND u.realm_id<>x.realm_id;
DELETE FROM action_tokens x USING users u
WHERE u.tenant_id=x.tenant_id AND u.id=x.user_id AND u.realm_id<>x.realm_id;
DELETE FROM pending_owner_signups x USING users u
WHERE u.tenant_id=x.tenant_id AND u.id=x.user_id AND u.realm_id<>x.realm_id;
DELETE FROM passwordless_logins x USING users u
WHERE x.user_id IS NOT NULL AND u.tenant_id=x.tenant_id AND u.id=x.user_id AND u.realm_id<>x.realm_id;
DELETE FROM oauth_device_requests x USING users u
WHERE x.target_user_id IS NOT NULL AND u.tenant_id=x.target_tenant_id
  AND u.id=x.target_user_id AND u.realm_id<>x.realm_id;
DELETE FROM federation_saml_logout_transactions x USING users u
WHERE u.tenant_id=x.tenant_id AND u.id=x.user_id AND u.realm_id<>x.realm_id;

ALTER TABLE oauth_codes ADD CONSTRAINT oauth_codes_user_same_realm_fk
  FOREIGN KEY (tenant_id,realm_id,user_id) REFERENCES users(tenant_id,realm_id,id) ON DELETE CASCADE;
ALTER TABLE oauth_tokens ADD CONSTRAINT oauth_tokens_user_same_realm_fk
  FOREIGN KEY (tenant_id,realm_id,user_id) REFERENCES users(tenant_id,realm_id,id) ON DELETE CASCADE;
ALTER TABLE oauth_consents ADD CONSTRAINT oauth_consents_user_same_realm_fk
  FOREIGN KEY (tenant_id,realm_id,user_id) REFERENCES users(tenant_id,realm_id,id) ON DELETE CASCADE;
ALTER TABLE external_identity_links ADD CONSTRAINT external_identity_links_user_same_realm_fk
  FOREIGN KEY (tenant_id,realm_id,user_id) REFERENCES users(tenant_id,realm_id,id) ON DELETE CASCADE;
ALTER TABLE ldap_identity_links ADD CONSTRAINT ldap_identity_links_user_same_realm_fk
  FOREIGN KEY (tenant_id,realm_id,user_id) REFERENCES users(tenant_id,realm_id,id) ON DELETE CASCADE;
ALTER TABLE kerberos_identity_links ADD CONSTRAINT kerberos_identity_links_user_same_realm_fk
  FOREIGN KEY (tenant_id,realm_id,user_id) REFERENCES users(tenant_id,realm_id,id) ON DELETE CASCADE;
ALTER TABLE federation_oidc_sessions ADD CONSTRAINT federation_oidc_sessions_user_same_realm_fk
  FOREIGN KEY (tenant_id,realm_id,user_id) REFERENCES users(tenant_id,realm_id,id) ON DELETE CASCADE;
ALTER TABLE federation_saml_sessions ADD CONSTRAINT federation_saml_sessions_user_same_realm_fk
  FOREIGN KEY (tenant_id,realm_id,user_id) REFERENCES users(tenant_id,realm_id,id) ON DELETE CASCADE;
ALTER TABLE action_tokens ADD CONSTRAINT action_tokens_user_same_realm_fk
  FOREIGN KEY (tenant_id,realm_id,user_id) REFERENCES users(tenant_id,realm_id,id) ON DELETE CASCADE;
ALTER TABLE pending_owner_signups ADD CONSTRAINT pending_owner_signups_user_same_realm_fk
  FOREIGN KEY (tenant_id,realm_id,user_id) REFERENCES users(tenant_id,realm_id,id) ON DELETE CASCADE;
ALTER TABLE passwordless_logins ADD CONSTRAINT passwordless_user_same_realm_fk
  FOREIGN KEY (tenant_id,realm_id,user_id) REFERENCES users(tenant_id,realm_id,id) ON DELETE CASCADE;
ALTER TABLE oauth_device_requests ADD CONSTRAINT ciba_user_same_realm_fk
  FOREIGN KEY (target_tenant_id,realm_id,target_user_id) REFERENCES users(tenant_id,realm_id,id) ON DELETE CASCADE;
ALTER TABLE federation_saml_logout_transactions ADD CONSTRAINT saml_logout_user_same_realm_fk
  FOREIGN KEY (tenant_id,realm_id,user_id) REFERENCES users(tenant_id,realm_id,id) ON DELETE CASCADE;

-- Record the mapping without identifiers or credentials. The source audit stream
-- remains append-only and the old audit rows are untouched.
INSERT INTO audit_events(tenant_id,actor_kind,action,resource_id,details)
SELECT t.id,'operator','directory.environment_isolation_backfilled',t.id,
       jsonb_build_object(
         'development_realm_id',d.realm_id,
         'users', (SELECT count(*) FROM users u WHERE u.tenant_id=t.id AND u.realm_id=d.realm_id),
         'organizations', (SELECT count(*) FROM organizations o WHERE o.tenant_id=t.id AND o.realm_id=d.realm_id),
         'roles', (SELECT count(*) FROM roles ro WHERE ro.tenant_id=t.id AND ro.realm_id=d.realm_id),
         'groups', (SELECT count(*) FROM groups g WHERE g.tenant_id=t.id AND g.realm_id=d.realm_id),
         'revoked_oauth_tokens', (SELECT c.revoked_tokens FROM environment_cutover_counts c WHERE c.tenant_id=t.id),
         'removed_oauth_codes', (SELECT c.removed_codes FROM environment_cutover_counts c WHERE c.tenant_id=t.id),
         'removed_oauth_consents', (SELECT c.removed_consents FROM environment_cutover_counts c WHERE c.tenant_id=t.id),
         'removed_identity_links', (SELECT c.removed_identity_links FROM environment_cutover_counts c WHERE c.tenant_id=t.id)
       )
FROM tenants t JOIN legacy_development_realms d ON d.tenant_id=t.id;
