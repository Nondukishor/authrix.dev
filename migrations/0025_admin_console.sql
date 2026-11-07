-- Tenant-scoped console administration (ADMIN-01). Authorization still comes from
-- effective_permissions (0019); these helpers only describe organizational reach.

-- The organization itself and, when p_subtree, every descendant (unlimited depth).
CREATE OR REPLACE FUNCTION organization_reach(p_tenant uuid, p_org uuid, p_subtree boolean)
RETURNS TABLE(id uuid, depth integer) LANGUAGE sql STABLE AS $$
  WITH RECURSIVE reach(id, depth) AS (
    SELECT o.id, 0 FROM organizations o WHERE o.tenant_id = p_tenant AND o.id = p_org
    UNION ALL
    SELECT c.id, r.depth + 1 FROM organizations c
    JOIN reach r ON c.parent_id = r.id AND c.tenant_id = p_tenant
    WHERE p_subtree AND r.depth < 10000
  )
  SELECT id, depth FROM reach
$$;

-- Organizations at which a user holds any role grant, directly or through a group
-- (including inherited parent-group grants). Used to keep delegated administrators from
-- managing someone whose privileges extend beyond their reach.
CREATE OR REPLACE FUNCTION user_grant_organizations(p_tenant uuid, p_user uuid)
RETURNS TABLE(organization_id uuid) LANGUAGE sql STABLE AS $$
  WITH RECURSIVE eff_groups(id, parent_id, depth) AS (
    SELECT g.id, g.parent_id, 0 FROM groups g
    JOIN group_members gm ON gm.tenant_id = g.tenant_id AND gm.group_id = g.id
    WHERE g.tenant_id = p_tenant AND gm.user_id = p_user
    UNION ALL
    SELECT p.id, p.parent_id, e.depth + 1 FROM groups p
    JOIN eff_groups e ON e.parent_id = p.id AND p.tenant_id = p_tenant WHERE e.depth < 10000
  )
  SELECT ra.organization_id FROM role_assignments ra
  WHERE ra.tenant_id = p_tenant AND ra.user_id = p_user
  UNION
  SELECT gra.organization_id FROM group_role_assignments gra
  WHERE gra.tenant_id = p_tenant AND gra.group_id IN (SELECT id FROM eff_groups)
$$;

-- Same computation as effective_permissions without the "user is enabled" filter: what the
-- user's grants carry even while the account is disabled. Never use it to authorize the user
-- themselves; it only answers whether another administrator outranks them.
CREATE OR REPLACE FUNCTION held_permissions(p_tenant uuid, p_user uuid, p_org uuid)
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
  WHERE er.scope = 'subtree' OR (er.scope = 'local' AND t.depth = 0)
  GROUP BY rp.permission
$$;

CREATE INDEX IF NOT EXISTS memberships_user_idx ON memberships(tenant_id, user_id);
CREATE INDEX IF NOT EXISTS role_assignments_user_idx ON role_assignments(tenant_id, user_id);
