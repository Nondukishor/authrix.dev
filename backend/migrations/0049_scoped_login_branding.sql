CREATE TABLE application_login_branding (
  application_id uuid PRIMARY KEY REFERENCES oauth_clients(id) ON DELETE CASCADE,
  brand_name varchar(80) NOT NULL CHECK (length(btrim(brand_name)) BETWEEN 1 AND 80),
  welcome_message varchar(180) NOT NULL CHECK (length(btrim(welcome_message)) BETWEEN 1 AND 180),
  primary_color varchar(7) NOT NULL CHECK (primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE organization_login_branding (
  tenant_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  brand_name varchar(80) NOT NULL CHECK (length(btrim(brand_name)) BETWEEN 1 AND 80),
  welcome_message varchar(180) NOT NULL CHECK (length(btrim(welcome_message)) BETWEEN 1 AND 180),
  primary_color varchar(7) NOT NULL CHECK (primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, organization_id),
  FOREIGN KEY (tenant_id, organization_id)
    REFERENCES organizations(tenant_id, id) ON DELETE CASCADE
);
