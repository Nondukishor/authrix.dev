-- Passwordless email sign-in (magic link or one-time code) for OAuth authorization requests.
ALTER TABLE realm_authentication_policies
  ADD COLUMN passwordless_email boolean NOT NULL DEFAULT false;

-- One pending sign-in per browser. A row exists even when no account matched the address, so
-- the flow looks the same either way; such a row can never be redeemed (user_id is NULL).
CREATE TABLE passwordless_logins (
  id uuid PRIMARY KEY,
  browser_hash bytea NOT NULL UNIQUE CHECK (octet_length(browser_hash) = 32),
  link_hash bytea NOT NULL UNIQUE CHECK (octet_length(link_hash) = 32),
  code_hash bytea NOT NULL CHECK (octet_length(code_hash) = 32),
  tenant_id uuid NOT NULL,
  realm_id uuid NOT NULL,
  user_id uuid,
  client_id text NOT NULL CHECK (length(client_id) BETWEEN 1 AND 255),
  code_challenge text NOT NULL CHECK (length(code_challenge) BETWEEN 43 AND 128),
  return_to text NOT NULL CHECK (length(return_to) < 4096),
  attempts smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX passwordless_logins_user_idx ON passwordless_logins(tenant_id, user_id)
  WHERE consumed_at IS NULL;
CREATE INDEX passwordless_logins_expires_idx ON passwordless_logins(expires_at);

-- Send counters keyed by an HMAC of the tenant-scoped email address or of the client IP.
CREATE TABLE passwordless_throttle (
  key_hash bytea PRIMARY KEY CHECK (octet_length(key_hash) = 32),
  sends integer NOT NULL CHECK (sends > 0),
  window_started_at timestamptz NOT NULL DEFAULT now()
);

-- An emailed first factor may be followed by an authenticator challenge.
ALTER TABLE mfa_pending DROP CONSTRAINT mfa_pending_first_factor_check;
ALTER TABLE mfa_pending ADD CONSTRAINT mfa_pending_first_factor_check
  CHECK (first_factor IN ('pwd', 'kerberos', 'email'));
