CREATE TABLE buyer_workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 100),
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name),
  UNIQUE (tenant_id, id)
);

ALTER TABLE realms ADD COLUMN workspace_id uuid;

INSERT INTO buyer_workspaces(tenant_id, name)
SELECT tenant_id, name FROM realms ORDER BY tenant_id, name;

UPDATE realms r
SET workspace_id = w.id
FROM buyer_workspaces w
WHERE w.tenant_id = r.tenant_id AND w.name = r.name;

ALTER TABLE realms ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE realms
  ADD CONSTRAINT realms_workspace_fk
  FOREIGN KEY (tenant_id, workspace_id)
  REFERENCES buyer_workspaces(tenant_id, id) ON DELETE CASCADE;
ALTER TABLE realms
  ADD CONSTRAINT realms_workspace_environment_unique
  UNIQUE (tenant_id, workspace_id, environment);

ALTER TABLE realms DROP CONSTRAINT IF EXISTS realms_environment_allowed_check;
UPDATE realms SET environment = 'uat' WHERE environment = 'testing';
ALTER TABLE realms DROP CONSTRAINT IF EXISTS realms_environment_check;
ALTER TABLE realms
  ADD CONSTRAINT realms_environment_allowed_check
  CHECK (environment IN ('development', 'staging', 'uat', 'production'));

ALTER TABLE realms DROP COLUMN IF EXISTS environment_revision;

-- Keep older operator/provisioning inserts compatible while they are migrated to
-- explicitly create a buyer workspace. Customer-facing workspace APIs always set
-- workspace_id directly when adding another environment to an existing workspace.
CREATE FUNCTION attach_legacy_realm_workspace() RETURNS trigger AS $$
BEGIN
  IF NEW.workspace_id IS NULL THEN
    INSERT INTO buyer_workspaces(tenant_id, name)
    VALUES (NEW.tenant_id, NEW.name)
    ON CONFLICT (tenant_id, name) DO UPDATE SET name = EXCLUDED.name
    RETURNING id INTO NEW.workspace_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER realms_attach_legacy_workspace
BEFORE INSERT ON realms
FOR EACH ROW EXECUTE FUNCTION attach_legacy_realm_workspace();
