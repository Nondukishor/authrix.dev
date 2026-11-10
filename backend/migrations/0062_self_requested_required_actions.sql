-- A required action the user started themselves (self-service enrollment) may be cancelled by
-- that user. Actions assigned by an administrator or derived from realm policy stay mandatory.
ALTER TABLE user_required_actions
  ADD COLUMN user_requested boolean NOT NULL DEFAULT false;
