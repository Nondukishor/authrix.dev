-- CLIENTS-01. Client scopes, protocol mappers, role mappings and scope policies.
-- A client with no assignments still accepts only the openid scope. Assigned scopes are
-- granted only when requested (optional) or always included (default), and only after consent.

CREATE TABLE client_scopes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  realm_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  name text NOT NULL CHECK (name ~ '^[a-z][a-z0-9_.:-]{0,63}$'),
  UNIQUE (realm_id, name),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE client_scope_mappers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  name text NOT NULL CHECK (name ~ '^[a-z][a-z0-9_-]{0,63}$'),
  mapper_type text NOT NULL CHECK (mapper_type IN ('user_property', 'realm_roles')),
  config jsonb NOT NULL,
  UNIQUE (scope_id, name),
  FOREIGN KEY (tenant_id, scope_id) REFERENCES client_scopes (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE client_scope_assignments (
  client_pk uuid NOT NULL,
  scope_id uuid NOT NULL,
  realm_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('default', 'optional')),
  PRIMARY KEY (client_pk, scope_id),
  FOREIGN KEY (realm_id, client_pk) REFERENCES oauth_clients (realm_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, scope_id) REFERENCES client_scopes (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE client_role_mappings (
  client_pk uuid NOT NULL,
  role_id uuid NOT NULL,
  realm_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  PRIMARY KEY (client_pk, role_id),
  FOREIGN KEY (realm_id, client_pk) REFERENCES oauth_clients (realm_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, role_id) REFERENCES roles (tenant_id, id) ON DELETE CASCADE
);

-- Every listed role is required. The openid scope cannot carry a policy.
CREATE TABLE client_scope_policies (
  scope_id uuid NOT NULL,
  role_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  PRIMARY KEY (scope_id, role_id),
  FOREIGN KEY (tenant_id, scope_id) REFERENCES client_scopes (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, role_id) REFERENCES roles (tenant_id, id) ON DELETE CASCADE
);
