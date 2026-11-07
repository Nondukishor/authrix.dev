ALTER TABLE oauth_codes ADD COLUMN dpop_jkt text;
ALTER TABLE oauth_tokens ADD COLUMN dpop_jkt text;
CREATE TABLE oauth_dpop_replays (
 realm_id uuid NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
 jkt text NOT NULL,
 jti_hash bytea NOT NULL,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '2 minutes',
 PRIMARY KEY(realm_id,jkt,jti_hash)
);
