ALTER TABLE external_identity_providers
  ADD COLUMN buyer_managed boolean NOT NULL DEFAULT false,
  ADD COLUMN discovery_validated_at timestamptz;

CREATE TABLE external_identity_provider_secrets (
  provider_id uuid PRIMARY KEY REFERENCES external_identity_providers(id) ON DELETE CASCADE,
  encrypted_client_secret bytea NOT NULL CHECK (octet_length(encrypted_client_secret) BETWEEN 30 AND 4125),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE external_identity_provider_clients (
  tenant_id uuid NOT NULL,
  realm_id uuid NOT NULL,
  provider_id uuid NOT NULL,
  client_pk uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider_id, client_pk),
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (realm_id, provider_id) REFERENCES external_identity_providers(realm_id, id) ON DELETE CASCADE,
  FOREIGN KEY (realm_id, client_pk) REFERENCES oauth_clients(realm_id, id) ON DELETE CASCADE
);
CREATE INDEX external_identity_provider_clients_realm_idx
  ON external_identity_provider_clients(tenant_id, realm_id, client_pk);
