-- Buyer email-first sign-in resolves only verified workspace-owner accounts.
-- Store a keyed email fingerprint for global throttle state, never a cleartext email.
CREATE TABLE buyer_login_throttle (
  email_fingerprint bytea PRIMARY KEY CHECK (octet_length(email_fingerprint) = 32),
  failures integer NOT NULL CHECK (failures > 0),
  window_started_at timestamptz NOT NULL DEFAULT now(),
  blocked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX buyer_login_throttle_updated_idx ON buyer_login_throttle(updated_at);

CREATE INDEX users_verified_email_login_idx ON users (lower(email))
  WHERE email IS NOT NULL AND email_verified AND enabled;
