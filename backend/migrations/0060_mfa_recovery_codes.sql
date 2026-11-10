-- One-time MFA recovery codes. Only SHA-256 hashes of 80-bit random codes are stored; the
-- plaintext is shown once when a set is generated. Generating a new set deletes the old one.
CREATE TABLE user_recovery_codes (
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  code_hash bytea NOT NULL CHECK (octet_length(code_hash) = 32),
  created_at timestamptz NOT NULL DEFAULT now(),
  used_at timestamptz,
  PRIMARY KEY (tenant_id, user_id, code_hash),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX user_recovery_codes_unused_idx ON user_recovery_codes(tenant_id, user_id) WHERE used_at IS NULL;
