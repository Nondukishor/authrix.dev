-- Browser consent and confidential OAuth clients.
ALTER TABLE oauth_clients
  ADD COLUMN client_type text NOT NULL DEFAULT 'public' CHECK (client_type IN ('public','confidential')),
  ADD COLUMN secret_hash text,
  ADD CONSTRAINT oauth_client_secret_required CHECK ((client_type='public' AND secret_hash IS NULL) OR (client_type='confidential' AND secret_hash IS NOT NULL));

CREATE TABLE oauth_consents (
  realm_id uuid NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
  client_pk uuid NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  scope text NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (realm_id,client_pk,tenant_id,user_id,scope),
  FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id) ON DELETE CASCADE
);

CREATE TABLE browser_csrf (
  token_hash bytea PRIMARY KEY CHECK (octet_length(token_hash)=32),
  session_hash bytea NOT NULL CHECK(octet_length(session_hash)=32),
  realm_id uuid NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
  client_pk uuid NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
  request_uri text NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT now()+interval '10 minutes'
);
CREATE INDEX browser_csrf_expiry ON browser_csrf(expires_at);
