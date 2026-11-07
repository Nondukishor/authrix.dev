-- AUTHZ-01: hierarchical groups, group role assignments, composite roles and one effective-access engine.
-- Members of a group inherit the org-scoped role assignments of that group and all ancestor groups.
-- Composite roles grant the permissions of their child roles transitively. Cycles are rejected.

CREATE TABLE groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  parent_id uuid,
  name text NOT NULL CHECK (length(trim(name)) > 0 AND length(name) <= 200),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, parent_id) REFERENCES groups(tenant_id, id) DEFERRABLE
);
CREATE INDEX groups_parent_idx ON groups(tenant_id, parent_id);
CREATE UNIQUE INDEX groups_sibling_name_idx
  ON groups(tenant_id, COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), name);

CREATE TABLE group_members (
  tenant_id uuid NOT NULL,
  group_id uuid NOT NULL,
  user_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, group_id, user_id),
  FOREIGN KEY (tenant_id, group_id) REFERENCES groups(tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id)
);
CREATE INDEX group_members_user_idx ON group_members(tenant_id, user_id);

CREATE TABLE group_role_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  group_id uuid NOT NULL,
  role_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  scope text NOT NULL CHECK (scope IN ('local', 'subtree')),
  FOREIGN KEY (tenant_id, group_id) REFERENCES groups(tenant_id, id),
  FOREIGN KEY (tenant_id, role_id) REFERENCES roles(tenant_id, id),
  FOREIGN KEY (tenant_id, organization_id) REFERENCES organizations(tenant_id, id),
  UNIQUE (tenant_id, group_id, role_id, organization_id, scope)
);

CREATE TABLE role_composites (
  tenant_id uuid NOT NULL,
  role_id uuid NOT NULL,
  child_role_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, role_id, child_role_id),
  CHECK (role_id <> child_role_id),
  FOREIGN KEY (tenant_id, role_id) REFERENCES roles(tenant_id, id),
  FOREIGN KEY (tenant_id, child_role_id) REFERENCES roles(tenant_id, id)
);

-- Group hierarchy guard: same contract as organizations (no cycles, parent in same tenant).
CREATE OR REPLACE FUNCTION verify_group_hierarchy() RETURNS trigger AS $$
DECLARE has_cycle boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.tenant_id::text, 174));
  IF NEW.parent_id IS NULL THEN RETURN NEW; END IF;
  IF NEW.parent_id = NEW.id THEN RAISE EXCEPTION 'group cycle' USING ERRCODE = '23514'; END IF;
  IF NOT EXISTS (SELECT 1 FROM groups WHERE id = NEW.parent_id AND tenant_id = NEW.tenant_id)
  THEN RAISE EXCEPTION 'invalid parent or tenant' USING ERRCODE = '23514'; END IF;
  WITH RECURSIVE ancestors(id, parent_id, path) AS (
    SELECT g.id, g.parent_id, ARRAY[g.id] FROM groups g WHERE g.id = NEW.parent_id AND g.tenant_id = NEW.tenant_id
    UNION ALL
    SELECT p.id, p.parent_id, a.path || p.id FROM groups p JOIN ancestors a ON p.id = a.parent_id
    WHERE NOT p.id = ANY(a.path)
  ) SELECT EXISTS (SELECT 1 FROM ancestors WHERE id = NEW.id) INTO has_cycle;
  IF has_cycle THEN RAISE EXCEPTION 'group cycle' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
CREATE TRIGGER group_hierarchy_guard BEFORE INSERT OR UPDATE OF parent_id, tenant_id
ON groups FOR EACH ROW EXECUTE FUNCTION verify_group_hierarchy();

CREATE OR REPLACE FUNCTION deny_group_tenant_change() RETURNS trigger AS $$
BEGIN
  IF OLD.tenant_id <> NEW.tenant_id THEN RAISE EXCEPTION 'tenant cannot change' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
CREATE TRIGGER group_tenant_immutable BEFORE UPDATE OF tenant_id ON groups
FOR EACH ROW EXECUTE FUNCTION deny_group_tenant_change();

-- Composite guard: adding role -> child must not let child already reach role.
CREATE OR REPLACE FUNCTION verify_role_composite() RETURNS trigger AS $$
DECLARE has_cycle boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.tenant_id::text, 175));
  WITH RECURSIVE reach(id, path) AS (
    SELECT c.child_role_id, ARRAY[NEW.child_role_id, c.child_role_id]
    FROM role_composites c WHERE c.tenant_id = NEW.tenant_id AND c.role_id = NEW.child_role_id
    UNION ALL
    SELECT c.child_role_id, r.path || c.child_role_id
    FROM role_composites c JOIN reach r ON c.role_id = r.id AND c.tenant_id = NEW.tenant_id
    WHERE NOT c.child_role_id = ANY(r.path)
  ) SELECT EXISTS (SELECT 1 FROM reach WHERE id = NEW.role_id) INTO has_cycle;
  IF has_cycle THEN RAISE EXCEPTION 'role composite cycle' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
CREATE TRIGGER role_composite_guard BEFORE INSERT OR UPDATE ON role_composites
FOR EACH ROW EXECUTE FUNCTION verify_role_composite();

-- Permissions of a role including every transitively composed child role.
CREATE OR REPLACE FUNCTION role_permissions_expanded(p_tenant uuid, p_role uuid)
RETURNS TABLE(permission text) LANGUAGE sql STABLE AS $$
  WITH RECURSIVE r(role_id, path) AS (
    SELECT id, ARRAY[id] FROM roles WHERE tenant_id = p_tenant AND id = p_role
    UNION ALL
    SELECT c.child_role_id, r.path || c.child_role_id
    FROM role_composites c JOIN r ON c.role_id = r.role_id AND c.tenant_id = p_tenant
    WHERE NOT c.child_role_id = ANY(r.path)
  )
  SELECT DISTINCT rp.permission FROM r
  JOIN role_permissions rp ON rp.tenant_id = p_tenant AND rp.role_id = r.role_id
$$;

-- Effective permissions of a user at an organization.
-- Grant sources: direct assignments (require active membership at the source organization) and
-- group assignments (require membership in the group or one of its descendant groups).
-- `subtree` is true when the permission also reaches every descendant of p_org.
CREATE OR REPLACE FUNCTION effective_permissions(p_tenant uuid, p_user uuid, p_org uuid)
RETURNS TABLE(permission text, subtree boolean) LANGUAGE sql STABLE AS $$
  WITH RECURSIVE
  target(id, parent_id, depth) AS (
    SELECT o.id, o.parent_id, 0 FROM organizations o WHERE o.tenant_id = p_tenant AND o.id = p_org
    UNION ALL
    SELECT p.id, p.parent_id, t.depth + 1 FROM organizations p
    JOIN target t ON t.parent_id = p.id AND p.tenant_id = p_tenant WHERE t.depth < 10000
  ),
  eff_groups(id, parent_id, depth) AS (
    SELECT g.id, g.parent_id, 0 FROM groups g
    JOIN group_members gm ON gm.tenant_id = g.tenant_id AND gm.group_id = g.id
    WHERE g.tenant_id = p_tenant AND gm.user_id = p_user
    UNION ALL
    SELECT p.id, p.parent_id, e.depth + 1 FROM groups p
    JOIN eff_groups e ON e.parent_id = p.id AND p.tenant_id = p_tenant WHERE e.depth < 10000
  ),
  grants(role_id, organization_id, scope) AS (
    SELECT ra.role_id, ra.organization_id, ra.scope FROM role_assignments ra
    JOIN memberships m ON m.tenant_id = ra.tenant_id AND m.user_id = ra.user_id
      AND m.organization_id = ra.organization_id AND m.active
    WHERE ra.tenant_id = p_tenant AND ra.user_id = p_user
    UNION
    SELECT gra.role_id, gra.organization_id, gra.scope FROM group_role_assignments gra
    WHERE gra.tenant_id = p_tenant AND gra.group_id IN (SELECT id FROM eff_groups)
  ),
  eff_roles(role_id, organization_id, scope, path) AS (
    SELECT g.role_id, g.organization_id, g.scope, ARRAY[g.role_id] FROM grants g
    UNION ALL
    SELECT c.child_role_id, e.organization_id, e.scope, e.path || c.child_role_id
    FROM role_composites c JOIN eff_roles e ON c.role_id = e.role_id AND c.tenant_id = p_tenant
    WHERE NOT c.child_role_id = ANY(e.path)
  )
  SELECT rp.permission, bool_or(er.scope = 'subtree')
  FROM eff_roles er
  JOIN role_permissions rp ON rp.tenant_id = p_tenant AND rp.role_id = er.role_id
  JOIN target t ON t.id = er.organization_id
  WHERE EXISTS (SELECT 1 FROM users u WHERE u.tenant_id = p_tenant AND u.id = p_user AND u.enabled)
    AND (er.scope = 'subtree' OR (er.scope = 'local' AND t.depth = 0))
  GROUP BY rp.permission
$$;
