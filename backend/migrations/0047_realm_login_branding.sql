CREATE TABLE realm_login_branding (
  realm_id uuid PRIMARY KEY REFERENCES realms(id) ON DELETE CASCADE,
  brand_name varchar(80) NOT NULL DEFAULT 'Identity'
    CHECK (length(btrim(brand_name)) BETWEEN 1 AND 80),
  welcome_message varchar(180) NOT NULL DEFAULT 'Use your account credentials or a passkey to continue to your organization.'
    CHECK (length(btrim(welcome_message)) BETWEEN 1 AND 180),
  primary_color varchar(7) NOT NULL DEFAULT '#174B70'
    CHECK (primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO role_permissions(tenant_id, role_id, permission)
SELECT tenant_id, id, 'admin:branding:manage'
FROM roles WHERE name = 'Workspace owner'
ON CONFLICT (tenant_id, role_id, permission) DO NOTHING;
