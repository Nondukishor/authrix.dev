ALTER TABLE oauth_clients ADD COLUMN post_logout_redirect_uris jsonb NOT NULL DEFAULT '[]'::jsonb;
CREATE TABLE oauth_logout_forms (
 token_hash bytea PRIMARY KEY,
 session_hash bytea NOT NULL,
 realm_id uuid NOT NULL,
 client_pk uuid NOT NULL,
 redirect_uri text,
 state text,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '5 minutes',
 FOREIGN KEY(realm_id,client_pk) REFERENCES oauth_clients(realm_id,id) ON DELETE CASCADE
);
