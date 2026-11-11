-- Versioned custom code actions (see docs/ACTIONS.md).
--
-- An action binds one blocking trigger in one realm (environment) to reviewed WebAssembly code.
-- Each change is a new immutable version: draft -> in_review -> approved -> published. Approval
-- and rejection must come from someone other than the version's author; the database refuses
-- otherwise. Publishing retires the previously published version; publishing a retired version
-- again is a rollback. Only `active_version_id` runs, and only while the action is enabled.
CREATE TABLE realm_actions (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  realm_id uuid NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  trigger text NOT NULL CHECK (trigger IN ('pre_registration', 'post_login', 'credentials_exchange')),
  timeout_ms integer NOT NULL DEFAULT 2000 CHECK (timeout_ms BETWEEN 100 AND 10000),
  enabled boolean NOT NULL DEFAULT true,
  active_version_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (realm_id, trigger),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE realm_action_versions (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  action_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  -- WebAssembly text the reviewers read, and the module compiled from exactly that text.
  source text NOT NULL CHECK (octet_length(source) BETWEEN 1 AND 131072),
  module bytea NOT NULL CHECK (octet_length(module) BETWEEN 8 AND 262144),
  module_sha256 bytea NOT NULL CHECK (octet_length(module_sha256) = 32),
  notes text CHECK (notes IS NULL OR length(notes) <= 1000),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'in_review', 'approved', 'rejected', 'published', 'retired')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  submitted_by uuid,
  submitted_at timestamptz,
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_note text CHECK (review_note IS NULL OR length(review_note) <= 1000),
  published_by uuid,
  published_at timestamptz,
  UNIQUE (action_id, version),
  UNIQUE (action_id, id),
  CONSTRAINT realm_action_versions_four_eyes CHECK (reviewed_by IS NULL OR reviewed_by <> created_by),
  CHECK ((status = 'draft') = (submitted_at IS NULL)),
  CHECK (status IN ('draft', 'in_review') OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)),
  CHECK (status NOT IN ('published', 'retired') OR (published_by IS NOT NULL AND published_at IS NOT NULL)),
  FOREIGN KEY (tenant_id, action_id) REFERENCES realm_actions(tenant_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX realm_action_versions_one_published
  ON realm_action_versions(action_id) WHERE status = 'published';

ALTER TABLE realm_actions ADD CONSTRAINT realm_actions_active_version_fk
  FOREIGN KEY (id, active_version_id) REFERENCES realm_action_versions(action_id, id)
  DEFERRABLE INITIALLY DEFERRED;
