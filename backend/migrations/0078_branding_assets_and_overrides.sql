-- Migration 0078: Branding assets (favicon, per-scope logos) and style overrides

ALTER TABLE login_branding_assets
  ADD COLUMN IF NOT EXISTS content_type varchar(64) NOT NULL DEFAULT 'image/png',
  ADD COLUMN IF NOT EXISTS asset_type varchar(32) NOT NULL DEFAULT 'logo';

ALTER TABLE realm_login_branding
  ADD COLUMN IF NOT EXISTS favicon_asset_id uuid REFERENCES login_branding_assets(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS background_color varchar(7) CHECK (background_color IS NULL OR background_color ~ '^#[0-9A-Fa-f]{6}$'),
  ADD COLUMN IF NOT EXISTS custom_css text CHECK (custom_css IS NULL OR length(custom_css) <= 8192);

ALTER TABLE application_login_branding
  ADD COLUMN IF NOT EXISTS logo_asset_id uuid REFERENCES login_branding_assets(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS favicon_asset_id uuid REFERENCES login_branding_assets(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS background_color varchar(7) CHECK (background_color IS NULL OR background_color ~ '^#[0-9A-Fa-f]{6}$'),
  ADD COLUMN IF NOT EXISTS custom_css text CHECK (custom_css IS NULL OR length(custom_css) <= 8192);

ALTER TABLE organization_login_branding
  ADD COLUMN IF NOT EXISTS logo_asset_id uuid REFERENCES login_branding_assets(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS favicon_asset_id uuid REFERENCES login_branding_assets(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS background_color varchar(7) CHECK (background_color IS NULL OR background_color ~ '^#[0-9A-Fa-f]{6}$'),
  ADD COLUMN IF NOT EXISTS custom_css text CHECK (custom_css IS NULL OR length(custom_css) <= 8192);
