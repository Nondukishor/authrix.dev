-- KC-KUBERNETES-SERVICE-ACCOUNTS: projected Kubernetes service-account JWT client authentication.
CREATE TABLE kubernetes_clusters (
  id uuid PRIMARY KEY,
  realm_id uuid NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  alias text NOT NULL CHECK (
    length(alias) BETWEEN 2 AND 63
    AND alias ~ '^[a-z0-9][a-z0-9_-]*$'
  ),
  issuer text NOT NULL CHECK (
    issuer LIKE 'https://%'
    AND length(issuer) <= 2048
  ),
  jwks jsonb NOT NULL,
  jwks_uri text CHECK (
    jwks_uri IS NULL OR (jwks_uri LIKE 'https://%' AND length(jwks_uri) <= 2048)
  ),
  jwks_fetched_at timestamptz,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT kubernetes_clusters_realm_id_unique UNIQUE (realm_id, id),
  CONSTRAINT kubernetes_clusters_realm_alias_unique UNIQUE (realm_id, alias),
  CONSTRAINT kubernetes_clusters_realm_issuer_unique UNIQUE (realm_id, issuer),
  CONSTRAINT kubernetes_clusters_jwks_uri_cached CHECK (
    jwks_uri IS NULL OR jwks_fetched_at IS NOT NULL
  )
);

ALTER TABLE oauth_clients
  ADD COLUMN k8s_cluster_id uuid,
  ADD COLUMN k8s_namespace text CHECK (
    k8s_namespace IS NULL OR (
      length(k8s_namespace) BETWEEN 1 AND 63
      AND k8s_namespace ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?$'
    )
  ),
  ADD COLUMN k8s_service_account text CHECK (
    k8s_service_account IS NULL OR (
      length(k8s_service_account) BETWEEN 1 AND 253
      AND k8s_service_account ~ '^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$'
      AND position('..' in k8s_service_account) = 0
    )
  ),
  ADD CONSTRAINT oauth_clients_k8s_cluster_fk
    FOREIGN KEY (realm_id, k8s_cluster_id) REFERENCES kubernetes_clusters(realm_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT oauth_clients_k8s_triplet CHECK (
    (k8s_cluster_id IS NULL) = (k8s_namespace IS NULL)
    AND (k8s_cluster_id IS NULL) = (k8s_service_account IS NULL)
  ),
  ADD CONSTRAINT oauth_clients_k8s_unique UNIQUE (realm_id, k8s_cluster_id, k8s_namespace, k8s_service_account),
  ADD CONSTRAINT oauth_clients_k8s_shape CHECK (
    k8s_cluster_id IS NULL OR (
      client_type = 'confidential'
      AND secret_hash IS NULL
      AND jwks IS NULL
      AND jwks_uri IS NULL
      AND secret_jwt_encrypted IS NULL
      AND rotated_secret_hash IS NULL
      AND federated_idp_id IS NULL
      AND spiffe_trust_domain_id IS NULL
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
      AND k8s_cluster_id IS NULL
    )
  );

ALTER TABLE oauth_clients DROP CONSTRAINT oauth_clients_spiffe_shape,
  ADD CONSTRAINT oauth_clients_spiffe_shape CHECK (
    spiffe_trust_domain_id IS NULL OR (
      client_type = 'confidential'
      AND secret_hash IS NULL
      AND jwks IS NULL
      AND jwks_uri IS NULL
      AND secret_jwt_encrypted IS NULL
      AND rotated_secret_hash IS NULL
      AND federated_idp_id IS NULL
      AND k8s_cluster_id IS NULL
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
      AND k8s_cluster_id IS NULL
    )
    OR (
      client_type = 'confidential'
      AND (
        secret_hash IS NOT NULL
        OR jwks IS NOT NULL
        OR federated_idp_id IS NOT NULL
        OR spiffe_trust_domain_id IS NOT NULL
        OR k8s_cluster_id IS NOT NULL
        OR buyer_deleted_at IS NOT NULL
      )
    )
  );

ALTER TABLE realm_client_policies DROP CONSTRAINT realm_client_policies_methods,
  ADD CONSTRAINT realm_client_policies_methods CHECK (
    cardinality(client_auth_methods) BETWEEN 1 AND 7
    AND client_auth_methods <@ ARRAY[
      'none',
      'client_secret',
      'client_secret_jwt',
      'private_key_jwt',
      'federated_jwt',
      'spiffe_jwt',
      'kubernetes_jwt'
    ]
  );
