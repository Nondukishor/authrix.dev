-- The originating browser/API authentication session is an authoritative revocation boundary.
ALTER TABLE oauth_codes ADD COLUMN session_hash bytea;
ALTER TABLE oauth_tokens ADD COLUMN session_hash bytea;
CREATE INDEX oauth_codes_session_hash_idx ON oauth_codes(session_hash) WHERE consumed_at IS NULL;
CREATE INDEX oauth_tokens_session_hash_idx ON oauth_tokens(session_hash) WHERE revoked_at IS NULL;
-- Prior to adoption, legacy unbound codes may never be redeemed (checked by token handler).
-- Existing unbound OAuth tokens must be revoked: there is no trustworthy originating session.
UPDATE oauth_tokens SET revoked_at=now() WHERE session_hash IS NULL AND revoked_at IS NULL;
CREATE FUNCTION identity_session_revocation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE oauth_codes SET consumed_at=now() WHERE session_hash=OLD.token_hash AND consumed_at IS NULL;
 UPDATE oauth_tokens SET revoked_at=now() WHERE session_hash=OLD.token_hash AND revoked_at IS NULL;
 RETURN OLD;
END $$;
CREATE TRIGGER user_sessions_revoke_oauth BEFORE DELETE ON user_sessions
FOR EACH ROW EXECUTE FUNCTION identity_session_revocation();
