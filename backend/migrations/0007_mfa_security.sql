-- TOTP seeds are encrypted at rest by the application using a configured key.
CREATE TABLE user_totp (
 tenant_id uuid NOT NULL, user_id uuid NOT NULL, seed_encrypted bytea NOT NULL,
 enabled boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(),
 last_counter bigint NOT NULL DEFAULT -1,
 PRIMARY KEY (tenant_id,user_id),
 FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id) ON DELETE CASCADE
);
CREATE TABLE mfa_pending (
 token_hash bytea PRIMARY KEY CHECK(octet_length(token_hash)=32),
 tenant_id uuid NOT NULL,user_id uuid NOT NULL,return_to text,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '5 minutes',
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts >= 0),
 FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id) ON DELETE CASCADE
);
CREATE TABLE login_throttle (
 tenant_id uuid NOT NULL, account_hash bytea NOT NULL, failures integer NOT NULL DEFAULT 0,
 blocked_until timestamptz, updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,account_hash)
);
-- WebAuthn ceremony state and registration metadata; ceremonies are NOT active in this iteration.
CREATE TABLE passkey_credentials (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,user_id uuid NOT NULL,
 credential_id bytea NOT NULL UNIQUE, public_key_cose bytea NOT NULL,
 sign_count bigint NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(),
 last_used_at timestamptz, transports jsonb NOT NULL DEFAULT '[]'::jsonb,
 FOREIGN KEY(tenant_id,user_id) REFERENCES users(tenant_id,id) ON DELETE CASCADE
);
CREATE TABLE webauthn_challenges (
 challenge_hash bytea PRIMARY KEY, tenant_id uuid NOT NULL,user_id uuid,
 ceremony text NOT NULL CHECK(ceremony IN ('registration','authentication')),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '5 minutes'
);
CREATE INDEX mfa_pending_expiry ON mfa_pending(expires_at);
CREATE INDEX webauthn_challenges_expiry ON webauthn_challenges(expires_at);
