-- Invitations: the invited person sets their own password through a long-lived, single-use
-- link that also proves control of the address. The account has no credential until then.
ALTER TABLE action_tokens DROP CONSTRAINT action_tokens_kind_check;
ALTER TABLE action_tokens ADD CONSTRAINT action_tokens_kind_check
  CHECK (kind IN ('reset_password', 'verify_email', 'invitation'));
-- Reset and verification links keep their 1-hour ceiling; only invitations may last 7 days.
ALTER TABLE action_tokens DROP CONSTRAINT action_tokens_check;
ALTER TABLE action_tokens ADD CONSTRAINT action_tokens_lifetime_check CHECK (
  expires_at > created_at
  AND expires_at <= created_at + CASE WHEN kind = 'invitation' THEN interval '7 days' ELSE interval '1 hour' END
);
