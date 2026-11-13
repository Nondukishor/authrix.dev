CREATE TABLE IF NOT EXISTS authz_resources (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL,
    realm_id UUID NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    uri TEXT NULL,
    resource_type TEXT NULL,
    attributes JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (realm_id, name),
    FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS authz_scopes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL,
    realm_id UUID NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    display_name TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (realm_id, name),
    FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS authz_policies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL,
    realm_id UUID NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    policy_type TEXT NOT NULL CHECK (policy_type IN ('role', 'attribute')),
    logic TEXT NOT NULL DEFAULT 'positive' CHECK (logic IN ('positive', 'negative')),
    config JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (realm_id, name),
    FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS authz_permissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL,
    realm_id UUID NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    resource_id UUID NULL REFERENCES authz_resources(id) ON DELETE CASCADE,
    scope_id UUID NULL REFERENCES authz_scopes(id) ON DELETE CASCADE,
    policy_id UUID NOT NULL REFERENCES authz_policies(id) ON DELETE CASCADE,
    decision_strategy TEXT NOT NULL DEFAULT 'unanimous' CHECK (decision_strategy IN ('unanimous', 'affirmative', 'consensus')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (realm_id, name),
    FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE
);
