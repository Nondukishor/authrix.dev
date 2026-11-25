-- KC-SPIFFE: SPIFFE trust domain bundles and JWT-SVID OAuth client authentication.
CREATE TABLE spiffe_trust_domains (
  id uuid PRIMARY KEY,
  realm_id uuid NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  trust_domain text NOT NULL CHECK (
    length(trust_domain) BETWEEN 1 AND 255
    AND trust_domain ~ '^[a-z0-9]([a-z0-9._-]*[a-z0-9])?$'
    AND position('..' in trust_domain) = 0
  ),
  bundle jsonb NOT NULL,
  bundle_endpoint text CHECK (
    bundle_endpoint IS NULL OR (bundle_endpoint LIKE 'https://%' AND length(bundle_endpoint) <= 2048)
  ),
  bundle_fetched_at timestamptz,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT spiffe_trust_domains_realm_id_unique UNIQUE (realm_id, id),
  CONSTRAINT spiffe_trust_domains_realm_domain_unique UNIQUE (realm_id, trust_domain),
  CONSTRAINT spiffe_trust_domains_endpoint_cached CHECK (
    bundle_endpoint IS NULL OR bundle_fetched_at IS NOT NULL
  )
);

ALTER TABLE oauth_clients
  ADD COLUMN spiffe_trust_domain_id uuid,
  ADD COLUMN spiffe_id text CHECK (
    spiffe_id IS NULL OR (spiffe_id LIKE 'spiffe://%/%' AND length(spiffe_id) <= 512)
  ),
  ADD CONSTRAINT oauth_clients_spiffe_td_fk
    FOREIGN KEY (realm_id, spiffe_trust_domain_id) REFERENCES spiffe_trust_domains(realm_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT oauth_clients_spiffe_pair CHECK (
    (spiffe_trust_domain_id IS NULL) = (spiffe_id IS NULL)
  ),
  ADD CONSTRAINT oauth_clients_spiffe_unique UNIQUE (realm_id, spiffe_id),
  ADD CONSTRAINT oauth_clients_spiffe_shape CHECK (
    spiffe_trust_domain_id IS NULL OR (
      client_type = 'confidential'
      AND secret_hash IS NULL
      AND jwks IS NULL
      AND jwks_uri IS NULL
      AND secret_jwt_encrypted IS NULL
      AND rotated_secret_hash IS NULL
      AND federated_idp_id IS NULL
    )
  );

ALTER TABLE oauth_clients DROP CONSTRAINT oauth_clients_federated_shape,
  ADD CONSTRAINT oauth_clients_federated_shape CHECK (
    federated_idp_id IS NULL OR (
      client_type = 'confidential'
      AND secret_hash IS NULL
      AND jwks IS NULL
      AND jwks_uri IS NULL
      AND secret_jwt_encrypted IS NULL
      AND rotated_secret_hash IS NULL
      AND spiffe_trust_domain_id IS NULL
    )
  );

ALTER TABLE oauth_clients DROP CONSTRAINT oauth_client_secret_required,
  ADD CONSTRAINT oauth_client_secret_required CHECK (
    (
      client_type = 'public'
      AND secret_hash IS NULL
      AND jwks IS NULL
      AND federated_idp_id IS NULL
      AND spiffe_trust_domain_id IS NULL
    )
    OR (
      client_type = 'confidential'
      AND (
        secret_hash IS NOT NULL
        OR jwks IS NOT NULL
        OR federated_idp_id IS NOT NULL
        OR spiffe_trust_domain_id IS NOT NULL
        OR buyer_deleted_at IS NOT NULL
      )
    )
  );

ALTER TABLE realm_client_policies DROP CONSTRAINT realm_client_policies_methods,
  ADD CONSTRAINT realm_client_policies_methods CHECK (
    cardinality(client_auth_methods) BETWEEN 1 AND 6
    AND client_auth_methods <@ ARRAY[
      'none',
      'client_secret',
      'client_secret_jwt',
      'private_key_jwt',
      'federated_jwt',
      'spiffe_jwt'
    ]
  );
