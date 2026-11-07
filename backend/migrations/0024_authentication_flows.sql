-- FLOWS-01: profile/email state, realm authentication policy, required-action enforcement,
-- email recovery/verification action tokens and first-broker-login contexts.

ALTER TABLE users
  ADD COLUMN email varchar(254),
  ADD COLUMN email_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN first_name varchar(100),
  ADD COLUMN last_name varchar(100);
ALTER TABLE users ADD CONSTRAINT users_email_shape
  CHECK (email IS NULL OR email ~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+$');
ALTER TABLE users ADD CONSTRAINT users_unverified_without_email
  CHECK (email IS NOT NULL OR NOT email_verified);
CREATE UNIQUE INDEX users_tenant_email_idx ON users(tenant_id, lower(email)) WHERE email IS NOT NULL;

-- Absent row = defaults: OTP only for users who configured it, nothing else required.
CREATE TABLE realm_authentication_policies (
  realm_id uuid PRIMARY KEY REFERENCES realms(id) ON DELETE CASCADE,
  otp varchar(16) NOT NULL DEFAULT 'conditional' CHECK (otp IN ('conditional','required','role')),
  otp_roles uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(otp_roles) <= 50),
  verify_email boolean NOT NULL DEFAULT false,
  terms_required boolean NOT NULL DEFAULT false,
  reset_password_allowed boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (otp <> 'role' OR cardinality(otp_roles) > 0)
);

-- True when the user holds the role directly (active membership), through a group or an
-- ancestor group, or through a composite role that contains it.
CREATE OR REPLACE FUNCTION user_has_role(p_tenant uuid, p_user uuid, p_role uuid)
RETURNS boolean LANGUAGE sql STABLE AS $$
  WITH RECURSIVE
  eff_groups(id, parent_id, depth) AS (
    SELECT g.id, g.parent_id, 0 FROM groups g
    JOIN group_members gm ON gm.tenant_id = g.tenant_id AND gm.group_id = g.id
    WHERE g.tenant_id = p_tenant AND gm.user_id = p_user
    UNION ALL
    SELECT p.id, p.parent_id, e.depth + 1 FROM groups p
    JOIN eff_groups e ON e.parent_id = p.id AND p.tenant_id = p_tenant WHERE e.depth < 10000
  ),
  grants(role_id) AS (
    SELECT ra.role_id FROM role_assignments ra
    JOIN memberships m ON m.tenant_id = ra.tenant_id AND m.user_id = ra.user_id
      AND m.organization_id = ra.organization_id AND m.active
    WHERE ra.tenant_id = p_tenant AND ra.user_id = p_user
    UNION
    SELECT gra.role_id FROM group_role_assignments gra
    WHERE gra.tenant_id = p_tenant AND gra.group_id IN (SELECT id FROM eff_groups)
  ),
  eff_roles(role_id, path) AS (
    SELECT role_id, ARRAY[role_id] FROM grants
    UNION ALL
    SELECT c.child_role_id, e.path || c.child_role_id
    FROM role_composites c JOIN eff_roles e ON c.role_id = e.role_id AND c.tenant_id = p_tenant
    WHERE NOT c.child_role_id = ANY(e.path)
  )
  SELECT EXISTS (SELECT 1 FROM eff_roles WHERE role_id = p_role)
$$;

-- Single-use email links. Bound to the address they were sent to.
CREATE TABLE action_tokens (
  token_hash bytea PRIMARY KEY CHECK (octet_length(token_hash) = 32),
  kind varchar(16) NOT NULL CHECK (kind IN ('reset_password','verify_email')),
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  realm_id uuid NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
  email varchar(254) NOT NULL,
  return_to text CHECK (return_to IS NULL OR length(return_to) < 4096),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE,
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '1 hour')
);
CREATE INDEX action_tokens_owner_idx ON action_tokens(tenant_id, user_id, kind, created_at);
CREATE INDEX action_tokens_expiry_idx ON action_tokens(expires_at);

-- Server-side CSRF tokens for required-action forms, bound to the browser session.
CREATE TABLE required_action_forms (
  token_hash bytea PRIMARY KEY CHECK (octet_length(token_hash) = 32),
  session_hash bytea NOT NULL REFERENCES user_sessions(token_hash) ON DELETE CASCADE,
  action varchar(48) NOT NULL,
  realm_id uuid NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
  return_to text NOT NULL CHECK (length(return_to) < 4096),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '15 minutes'
);
CREATE INDEX required_action_forms_expiry_idx ON required_action_forms(expires_at);

-- A verified but unlinked external identity awaiting the user's link/create decision.
CREATE TABLE federation_first_logins (
  token_hash bytea PRIMARY KEY CHECK (octet_length(token_hash) = 32),
  realm_id uuid NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
  provider_id uuid NOT NULL REFERENCES external_identity_providers(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL,
  protocol varchar(8) NOT NULL CHECK (protocol IN ('oidc','saml')),
  issuer text NOT NULL,
  external_sub text NOT NULL CHECK (length(external_sub) BETWEEN 1 AND 512),
  username_hint varchar(200),
  email_hint varchar(254),
  first_name_hint varchar(100),
  last_name_hint varchar(100),
  session_data jsonb NOT NULL CHECK (jsonb_typeof(session_data) = 'object'),
  return_to text NOT NULL CHECK (length(return_to) < 4096),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id)
);
CREATE INDEX federation_first_logins_expiry_idx ON federation_first_logins(expires_at);
