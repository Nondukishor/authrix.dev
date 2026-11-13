-- Installable login themes (Keycloak themes, restricted to safe content). A theme is a
-- versioned package installed into a tenant's library and selected per realm. It carries CSS,
-- colors, a logo, a favicon and per-locale message overrides. Templates and scripts are never
-- accepted.
CREATE TABLE login_themes (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (name ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  version text NOT NULL CHECK (version ~ '^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,6}$'),
  css text NOT NULL DEFAULT '' CHECK (length(css) <= 65536),
  primary_color text CHECK (primary_color ~ '^#[0-9a-fA-F]{6}$'),
  background_color text CHECK (background_color ~ '^#[0-9a-fA-F]{6}$'),
  messages jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(messages) = 'object' AND octet_length(messages::text) <= 262144),
  logo bytea CHECK (logo IS NULL OR octet_length(logo) <= 1048576),
  favicon bytea CHECK (favicon IS NULL OR octet_length(favicon) <= 262144),
  favicon_content_type text CHECK (favicon_content_type IN ('image/png','image/x-icon')),
  installed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name, version),
  UNIQUE (tenant_id, id),
  CHECK ((favicon IS NULL) = (favicon_content_type IS NULL))
);

-- A realm selects at most one theme of its own tenant. A selected theme cannot be removed.
ALTER TABLE realms ADD COLUMN login_theme_id uuid,
  ADD CONSTRAINT realms_login_theme_fk FOREIGN KEY (tenant_id, login_theme_id)
    REFERENCES login_themes(tenant_id, id) ON DELETE RESTRICT;
