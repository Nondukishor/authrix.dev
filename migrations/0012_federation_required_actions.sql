-- Keycloak-style provider configuration and required actions. This migration does not implement federation.
CREATE TABLE external_identity_providers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  realm_id uuid NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
  alias varchar(100) NOT NULL,
  protocol varchar(16) NOT NULL CHECK(protocol IN ('oidc','saml','ldap')),
  display_name varchar(200) NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  configuration jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(realm_id,alias),
  CHECK(jsonb_typeof(configuration)='object'),
  CHECK(length(alias)>=2)
);
CREATE INDEX external_identity_providers_realm_idx ON external_identity_providers(realm_id);

CREATE TABLE user_required_actions (
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  action varchar(48) NOT NULL CHECK(action IN
    ('VERIFY_EMAIL','UPDATE_PASSWORD','CONFIGURE_TOTP','UPDATE_PROFILE','TERMS_AND_CONDITIONS')),
  added_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  PRIMARY KEY(tenant_id,user_id,action),
  FOREIGN KEY(tenant_id,user_id) REFERENCES users(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX user_required_actions_pending_idx ON user_required_actions(tenant_id,user_id) WHERE completed_at IS NULL;
