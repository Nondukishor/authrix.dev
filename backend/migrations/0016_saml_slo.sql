-- Correlate initiated SLO requests to a specific federation identity and local session.
-- Session is revoked before the browser is redirected to the IdP.
CREATE TABLE federation_saml_logout_transactions (
  relay_hash bytea PRIMARY KEY CHECK (octet_length(relay_hash)=32),
  realm_id uuid NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
  provider_id uuid NOT NULL REFERENCES external_identity_providers(id) ON DELETE CASCADE,
  request_id text NOT NULL UNIQUE,
  user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '5 minutes'
);
CREATE TABLE federation_saml_logout_replay (
  provider_id uuid NOT NULL REFERENCES external_identity_providers(id) ON DELETE CASCADE,
  response_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(provider_id,response_id)
);
