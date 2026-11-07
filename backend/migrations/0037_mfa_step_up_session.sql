-- Existing challenges cannot distinguish step-up from a fresh sign-in.
DELETE FROM mfa_pending;

ALTER TABLE mfa_pending ADD COLUMN source_session_hash bytea
    CHECK (source_session_hash IS NULL OR octet_length(source_session_hash) = 32);
