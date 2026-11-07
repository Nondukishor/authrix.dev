-- Persist method/assurance as a server-owned fact at session creation, then freeze in authorization code.
ALTER TABLE user_sessions ADD COLUMN amr jsonb NOT NULL DEFAULT '["pwd"]'::jsonb;
ALTER TABLE user_sessions ADD COLUMN acr text NOT NULL DEFAULT 'urn:identity:loa:1';
ALTER TABLE oauth_codes ADD COLUMN amr jsonb NOT NULL DEFAULT '["pwd"]'::jsonb;
ALTER TABLE oauth_codes ADD COLUMN acr text NOT NULL DEFAULT 'urn:identity:loa:1';
ALTER TABLE user_sessions ADD CONSTRAINT user_sessions_acr_check CHECK (acr IN ('urn:identity:loa:1','urn:identity:loa:2'));
ALTER TABLE oauth_codes ADD CONSTRAINT oauth_codes_acr_check CHECK (acr IN ('urn:identity:loa:1','urn:identity:loa:2'));
