-- SCIM 2.0 user provisioning (SCIM-01). Deprovisioning is a tombstone plus session revocation.
-- Email and externalId are released so they can be issued again. Nothing is linked by email.

ALTER TABLE users
  ADD COLUMN external_id text,
  ADD COLUMN scim_deleted_at timestamptz,
  ADD COLUMN scim_created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN scim_updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE users ADD CONSTRAINT users_external_id_shape
  CHECK (external_id IS NULL OR (length(external_id) BETWEEN 1 AND 256 AND external_id !~ '[[:cntrl:]]'));

CREATE UNIQUE INDEX users_tenant_external_id
  ON users (tenant_id, external_id)
  WHERE external_id IS NOT NULL AND scim_deleted_at IS NULL;
