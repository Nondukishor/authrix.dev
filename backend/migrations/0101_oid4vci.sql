-- KC-OID4VC-VCI: OpenID for Verifiable Credential Issuance (OID4VCI) for SD-JWT VC.
CREATE TABLE oid4vci_credential_configs (
  id uuid PRIMARY KEY,
  realm_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  credential_configuration_id text NOT NULL CHECK (
    length(credential_configuration_id) BETWEEN 2 AND 64
    AND credential_configuration_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]*$'
  ),
  format text NOT NULL DEFAULT 'vc+sd-jwt' CHECK (format = 'vc+sd-jwt'),
  vct text NOT NULL CHECK (
    length(btrim(vct)) BETWEEN 3 AND 256
  ),
  claims jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (
    jsonb_typeof(claims) = 'array'
    AND octet_length(claims::text) <= 16384
  ),
  credential_ttl_seconds integer NOT NULL DEFAULT 3600 CHECK (
    credential_ttl_seconds BETWEEN 60 AND 31536000
  ),
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT oid4vci_credential_configs_realm_id_unique UNIQUE (realm_id, id),
  CONSTRAINT oid4vci_credential_configs_realm_cfg_unique UNIQUE (realm_id, credential_configuration_id)
);

CREATE TABLE oid4vci_offers (
  id uuid PRIMARY KEY,
  realm_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  config_id uuid NOT NULL,
  pre_auth_code_hash bytea NOT NULL UNIQUE CHECK (octet_length(pre_auth_code_hash) = 32),
  tx_code_hash bytea CHECK (tx_code_hash IS NULL OR octet_length(tx_code_hash) = 32),
  tx_code_input_mode text CHECK (
    tx_code_input_mode IS NULL OR tx_code_input_mode IN ('numeric', 'text')
  ),
  tx_code_length integer CHECK (
    tx_code_length IS NULL OR tx_code_length BETWEEN 4 AND 16
  ),
  tx_code_description text CHECK (
    tx_code_description IS NULL OR length(tx_code_description) <= 256
  ),
  failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (realm_id, config_id) REFERENCES oid4vci_credential_configs(realm_id, id) ON DELETE CASCADE,
  CONSTRAINT oid4vci_offers_tx_code_shape CHECK (
    (tx_code_hash IS NULL) = (tx_code_input_mode IS NULL)
    AND (tx_code_hash IS NULL) = (tx_code_length IS NULL)
    AND (tx_code_hash IS NOT NULL OR tx_code_description IS NULL)
  )
);

CREATE INDEX oid4vci_offers_realm_user_idx ON oid4vci_offers(realm_id, user_id);

CREATE TABLE oid4vci_grants (
  id uuid PRIMARY KEY,
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  realm_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  config_id uuid NOT NULL,
  offer_id uuid NOT NULL UNIQUE REFERENCES oid4vci_offers(id) ON DELETE CASCADE,
  client_id text,
  c_nonce_hash bytea NOT NULL CHECK (octet_length(c_nonce_hash) = 32),
  c_nonce_expires_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  issued_count integer NOT NULL DEFAULT 0 CHECK (issued_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (realm_id, config_id) REFERENCES oid4vci_credential_configs(realm_id, id) ON DELETE CASCADE
);

CREATE TABLE oid4vci_used_nonces (
  nonce_hash bytea PRIMARY KEY CHECK (octet_length(nonce_hash) = 32),
  realm_id uuid NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
