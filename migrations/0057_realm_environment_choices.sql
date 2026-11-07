ALTER TABLE realms DROP CONSTRAINT realms_environment_check;

ALTER TABLE realms
  ADD CONSTRAINT realms_environment_allowed_check
  CHECK (environment IN ('development', 'testing', 'staging', 'production'));
