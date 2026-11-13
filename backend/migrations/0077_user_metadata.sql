-- GAP-USER-META. Custom profile attributes.
-- user_metadata: the user may edit it from the account console; administrators may too.
-- app_metadata: administrators only (operator API, delegated organization administrators).
-- Both are JSON objects. The service enforces depth, key and size limits before writing;
-- these constraints are the last line of defence for any other writer (jsonb text adds
-- separator whitespace, so the stored bound is twice the 16 KiB compact service limit).

ALTER TABLE users
  ADD COLUMN user_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN app_metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE users
  ADD CONSTRAINT users_user_metadata_object
    CHECK (jsonb_typeof(user_metadata) = 'object' AND octet_length(user_metadata::text) <= 32768),
  ADD CONSTRAINT users_app_metadata_object
    CHECK (jsonb_typeof(app_metadata) = 'object' AND octet_length(app_metadata::text) <= 32768);

-- Protocol mappers may copy one metadata attribute (or the whole object) into a claim.
ALTER TABLE client_scope_mappers DROP CONSTRAINT client_scope_mappers_mapper_type_check;
ALTER TABLE client_scope_mappers
  ADD CONSTRAINT client_scope_mappers_mapper_type_check
    CHECK (mapper_type IN ('user_property', 'realm_roles', 'user_metadata', 'app_metadata'));
