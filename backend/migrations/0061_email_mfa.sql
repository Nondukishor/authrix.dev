-- Email one-time codes as a second factor.
--
-- A user turns the factor on from the account console with a verified address. The address is
-- copied here at that moment, so later profile email changes cannot redirect codes elsewhere.
CREATE TABLE user_email_mfa (
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  address text NOT NULL CHECK (length(address) BETWEEN 3 AND 254),
  enabled_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE
);

-- At most one active code per MFA challenge. It dies with the challenge (5 minutes), is spent on
-- use, and can be resent at most 3 times, 30 seconds apart. Wrong codes use the challenge's
-- existing 5-attempt limit.
CREATE TABLE mfa_email_codes (
  challenge_hash bytea PRIMARY KEY REFERENCES mfa_pending(token_hash) ON DELETE CASCADE,
  code_hash bytea NOT NULL CHECK (octet_length(code_hash) = 32),
  expires_at timestamptz NOT NULL,
  sends integer NOT NULL DEFAULT 1 CHECK (sends BETWEEN 1 AND 3),
  last_sent_at timestamptz NOT NULL DEFAULT now()
);
