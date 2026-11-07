-- OAuth public clients only. Tokens and codes stored as SHA-256 digests.
CREATE TABLE oauth_codes (
 code_hash bytea PRIMARY KEY CHECK (octet_length(code_hash)=32),
 realm_id uuid NOT NULL REFERENCES realms(id),
 client_pk uuid NOT NULL REFERENCES oauth_clients(id),
 user_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 redirect_uri text NOT NULL,
 code_challenge text NOT NULL,
 scope text NOT NULL,
 expires_at timestamptz NOT NULL DEFAULT (now()+interval '5 minutes'),
 consumed_at timestamptz,
 FOREIGN KEY(tenant_id,user_id) REFERENCES users(tenant_id,id)
);
CREATE TABLE oauth_tokens (
 token_hash bytea PRIMARY KEY CHECK(octet_length(token_hash)=32),
 family_id uuid NOT NULL,
 realm_id uuid NOT NULL REFERENCES realms(id),
 client_pk uuid NOT NULL REFERENCES oauth_clients(id),
 tenant_id uuid NOT NULL,
 user_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('access','refresh')),
 scope text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 revoked_at timestamptz,
 consumed_at timestamptz,
 FOREIGN KEY(tenant_id,user_id) REFERENCES users(tenant_id,id)
);
CREATE INDEX oauth_tokens_family_idx ON oauth_tokens(family_id);
CREATE INDEX oauth_tokens_expiry_idx ON oauth_tokens(expires_at);
CREATE INDEX oauth_codes_expiry_idx ON oauth_codes(expires_at);
