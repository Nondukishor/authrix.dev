-- Rotating browser session cookies.
--
-- user_sessions.token_hash stays the stable internal key: OAuth grants, CSRF, step-up,
-- SAML/OIDC logout and device flows all reference it, so it never changes. The browser
-- cookie is a separate secret (cookie_hash) that is replaced on every refresh.
--
-- expires_at is the short access window enforced on every request. refresh_expires_at is
-- the longest a session can be kept alive by refreshing; after it the user signs in again.
-- Logout, password change, disabling a user, and reuse of a retired cookie delete the row.
ALTER TABLE user_sessions
  ADD COLUMN cookie_hash bytea CHECK (cookie_hash IS NULL OR octet_length(cookie_hash) = 32),
  ADD COLUMN previous_cookie_hash bytea CHECK (previous_cookie_hash IS NULL OR octet_length(previous_cookie_hash) = 32),
  ADD COLUMN previous_valid_until timestamptz,
  ADD COLUMN refresh_expires_at timestamptz;

-- Existing sessions keep working with their current cookie and cannot outlive it.
UPDATE user_sessions SET cookie_hash = token_hash, refresh_expires_at = expires_at;

CREATE FUNCTION user_sessions_cookie_defaults() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- A new session's first cookie is the token it was issued with.
  IF NEW.cookie_hash IS NULL THEN
    NEW.cookie_hash := NEW.token_hash;
  END IF;
  IF NEW.refresh_expires_at IS NULL THEN
    NEW.refresh_expires_at := now() + interval '7 days';
  END IF;
  IF NEW.refresh_expires_at < NEW.expires_at THEN
    NEW.refresh_expires_at := NEW.expires_at;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER user_sessions_cookie_defaults BEFORE INSERT ON user_sessions
FOR EACH ROW EXECUTE FUNCTION user_sessions_cookie_defaults();

ALTER TABLE user_sessions
  ALTER COLUMN cookie_hash SET NOT NULL,
  ALTER COLUMN refresh_expires_at SET NOT NULL,
  ADD CONSTRAINT user_sessions_cookie_hash_key UNIQUE (cookie_hash),
  ADD CONSTRAINT user_sessions_previous_cookie_pair CHECK ((previous_cookie_hash IS NULL) = (previous_valid_until IS NULL));

CREATE INDEX user_sessions_previous_cookie_idx ON user_sessions(previous_cookie_hash)
  WHERE previous_cookie_hash IS NOT NULL;
CREATE INDEX user_sessions_refresh_expiry_idx ON user_sessions(refresh_expires_at);

-- Every cookie value that was replaced. Presenting one again means the cookie was copied:
-- the session is revoked (deleting it also revokes bound OAuth grants via existing triggers).
CREATE TABLE user_session_retired_cookies (
  cookie_hash bytea PRIMARY KEY CHECK (octet_length(cookie_hash) = 32),
  session_token_hash bytea NOT NULL REFERENCES user_sessions(token_hash) ON DELETE CASCADE,
  retired_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX user_session_retired_cookies_session_idx ON user_session_retired_cookies(session_token_hash);
