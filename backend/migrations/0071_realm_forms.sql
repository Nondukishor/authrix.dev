-- Hosted, declarative sign-in forms. An environment (realm) owner declares the fields; the
-- service renders and validates them. No customer code runs. `version` increases whenever the
-- fields change, so an answer always refers to the exact schema it was validated against.
CREATE TABLE realm_forms (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  realm_id uuid NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  fields jsonb NOT NULL
    CHECK (jsonb_typeof(fields) = 'array' AND octet_length(fields::text) <= 32768),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (realm_id, name),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX realm_forms_enabled_idx ON realm_forms(realm_id, created_at) WHERE enabled;

-- One current answer per user and form. Keys are the form's declared field keys only.
CREATE TABLE user_form_responses (
  tenant_id uuid NOT NULL,
  form_id uuid NOT NULL,
  user_id uuid NOT NULL,
  form_version integer NOT NULL CHECK (form_version >= 1),
  answers jsonb NOT NULL
    CHECK (jsonb_typeof(answers) = 'object' AND octet_length(answers::text) <= 32768),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (form_id, user_id),
  FOREIGN KEY (tenant_id, form_id) REFERENCES realm_forms(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX user_form_responses_user_idx ON user_form_responses(tenant_id, user_id);
