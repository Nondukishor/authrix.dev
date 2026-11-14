-- Tenant-defined application permissions, user profile administration support.
--
-- An application permission is a name a workspace defines for its own applications (for example
-- `orders:read`). It can be granted through roles like any other permission but never carries
-- console power: the `admin:` namespace is reserved for the built-in catalog and is rejected
-- here, so a tenant cannot mint an administrative permission. Disabling one takes it out of
-- effect everywhere without removing it from the roles that list it.
CREATE TABLE app_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  realm_id uuid NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
  name text NOT NULL
    CHECK (name ~ '^[a-z0-9][a-z0-9._:-]{0,99}$' AND name !~ '^admin(:|$)'),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, realm_id, name)
);

-- Last sign-in per user for the console's user list.
CREATE INDEX audit_session_started_idx ON audit_events(tenant_id, actor_id, recorded_at DESC)
  WHERE action = 'session.started';

-- Both permission functions are restated from 0069 with one added predicate: a role permission
-- that names a disabled application permission is not in effect. The predicate can only remove
-- rows, and only for names in `app_permissions`, which cannot be `admin:` permissions.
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
      AND NOT EXISTS (SELECT 1 FROM app_permissions ap WHERE ap.tenant_id=rp.tenant_id AND ap.realm_id=rp.realm_id AND ap.name=rp.permission AND NOT ap.enabled)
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
      AND NOT EXISTS (SELECT 1 FROM app_permissions ap WHERE ap.tenant_id=rp.tenant_id AND ap.realm_id=rp.realm_id AND ap.name=rp.permission AND NOT ap.enabled)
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
