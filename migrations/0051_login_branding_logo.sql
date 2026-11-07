CREATE TABLE login_branding_assets (
  id uuid PRIMARY KEY,
  realm_id uuid NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
  content bytea NOT NULL CHECK (octet_length(content) BETWEEN 45 AND 1048576),
  sha256 bytea NOT NULL CHECK (octet_length(sha256) = 32),
  width integer NOT NULL CHECK (width BETWEEN 1 AND 2048),
  height integer NOT NULL CHECK (height BETWEEN 1 AND 2048),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (realm_id, id)
);

ALTER TABLE realm_login_branding
  ADD COLUMN logo_asset_id uuid,
  ADD CONSTRAINT realm_login_branding_logo_asset_fk
    FOREIGN KEY (realm_id, logo_asset_id)
    REFERENCES login_branding_assets(realm_id, id) ON DELETE SET NULL (logo_asset_id);
