-- SAML-02: remember the IdP session behind each SAML-federated local session, so an
-- IdP-initiated LogoutRequest ends exactly the sessions with its NameID and SessionIndex.
-- Sessions created before this migration have no row and simply expire.
CREATE TABLE federation_saml_sessions (
  session_hash bytea PRIMARY KEY REFERENCES user_sessions(token_hash) ON DELETE CASCADE,
  realm_id uuid NOT NULL,
  provider_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  name_id text NOT NULL CHECK (length(name_id) BETWEEN 1 AND 512),
  name_id_format text CHECK (length(name_id_format) BETWEEN 1 AND 256),
  session_index text CHECK (length(session_index) BETWEEN 1 AND 256),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (realm_id, provider_id) REFERENCES external_identity_providers(realm_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX federation_saml_sessions_subject ON federation_saml_sessions(provider_id, name_id);

-- One-time use of IdP LogoutRequest IDs per provider.
CREATE TABLE federation_saml_logout_request_replay (
  provider_id uuid NOT NULL REFERENCES external_identity_providers(id) ON DELETE CASCADE,
  request_id text NOT NULL CHECK (length(request_id) BETWEEN 1 AND 256),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider_id, request_id)
);
