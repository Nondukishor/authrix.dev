-- Server-side WebAuthn state is consumed exactly once under a transaction.
ALTER TABLE webauthn_challenges ADD COLUMN state_json jsonb;
ALTER TABLE webauthn_challenges ADD COLUMN ceremony_id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE webauthn_challenges ADD CONSTRAINT webauthn_challenges_ceremony_id_unique UNIQUE(ceremony_id);
ALTER TABLE passkey_credentials ADD COLUMN credential_json jsonb;
CREATE INDEX webauthn_ceremony_lookup ON webauthn_challenges(ceremony_id,expires_at);
