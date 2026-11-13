ALTER TABLE users
    ADD COLUMN IF NOT EXISTS pending_email TEXT NULL;

ALTER TABLE action_tokens
    DROP CONSTRAINT IF EXISTS action_tokens_kind_check,
    ADD CONSTRAINT action_tokens_kind_check
        CHECK (kind::text = ANY (ARRAY['reset_password'::character varying, 'verify_email'::character varying, 'verify_pending'::character varying, 'invitation'::character varying]::text[]));
