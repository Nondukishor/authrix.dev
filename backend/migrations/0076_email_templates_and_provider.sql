-- Per-tenant email provider (SMTP with mandatory TLS or HTTPS API) and customizable email
-- templates (verify_email, reset_password, welcome, invite, mfa) with an allowlisted variable set.

CREATE TABLE tenant_email_providers (
    tenant_id UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('smtp', 'api')),
    enabled BOOLEAN NOT NULL DEFAULT true,
    from_address TEXT NOT NULL CHECK (char_length(from_address) BETWEEN 3 AND 254),
    from_name TEXT CHECK (from_name IS NULL OR char_length(from_name) BETWEEN 1 AND 80),
    smtp_url TEXT CHECK (
        (kind = 'smtp' AND smtp_url IS NOT NULL AND char_length(smtp_url) BETWEEN 8 AND 1024 AND api_url IS NULL)
        OR (kind = 'api' AND smtp_url IS NULL)
    ),
    api_url TEXT CHECK (
        (kind = 'api' AND api_url IS NOT NULL AND char_length(api_url) BETWEEN 8 AND 1024 AND smtp_url IS NULL)
        OR (kind = 'smtp' AND api_url IS NULL)
    ),
    encrypted_credential BYTEA NOT NULL CHECK (octet_length(encrypted_credential) BETWEEN 30 AND 4200),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE tenant_email_templates (
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    template_kind TEXT NOT NULL CHECK (
        template_kind IN ('verify_email', 'reset_password', 'welcome', 'invite', 'mfa')
    ),
    enabled BOOLEAN NOT NULL DEFAULT true,
    subject TEXT NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 200),
    intro TEXT NOT NULL CHECK (char_length(intro) BETWEEN 1 AND 2000),
    button_label TEXT NOT NULL CHECK (
        (template_kind = 'mfa' AND char_length(button_label) <= 80)
        OR (template_kind <> 'mfa' AND char_length(button_label) BETWEEN 1 AND 80)
    ),
    closing TEXT NOT NULL CHECK (char_length(closing) BETWEEN 1 AND 1000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, template_kind)
);
