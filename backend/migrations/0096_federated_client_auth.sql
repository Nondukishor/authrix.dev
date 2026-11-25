-- KC-CLIENT-AUTH-FEDERATED: confidential OAuth clients that authenticate with JWTs
-- issued by a trusted external OIDC identity provider in the same realm.
ALTER TABLE oauth_clients
  ADD COLUMN federated_idp_id uuid,
  ADD COLUMN federated_subject text CHECK (
    federated_subject IS NULL OR (btrim(federated_subject) <> '' AND length(federated_subject) <= 512)
  ),
  ADD CONSTRAINT oauth_clients_federated_idp_fk
    FOREIGN KEY (realm_id, federated_idp_id) REFERENCES external_identity_providers(realm_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT oauth_clients_federated_pair CHECK (
    (federated_idp_id IS NULL) = (federated_subject IS NULL)
  ),
  ADD CONSTRAINT oauth_clients_federated_shape CHECK (
    federated_idp_id IS NULL OR (
      client_type = 'confidential'
      AND secret_hash IS NULL
      AND jwks IS NULL
      AND jwks_uri IS NULL
      AND secret_jwt_encrypted IS NULL
      AND rotated_secret_hash IS NULL
    )
  ),
  ADD CONSTRAINT oauth_clients_federated_unique UNIQUE (realm_id, federated_idp_id, federated_subject);

ALTER TABLE oauth_clients DROP CONSTRAINT oauth_client_secret_required,
  ADD CONSTRAINT oauth_client_secret_required CHECK (
    (client_type = 'public' AND secret_hash IS NULL AND jwks IS NULL AND federated_idp_id IS NULL)
    OR (
      client_type = 'confidential'
      AND (
        secret_hash IS NOT NULL
        OR jwks IS NOT NULL
        OR federated_idp_id IS NOT NULL
        OR buyer_deleted_at IS NOT NULL
      )
    )
  );

ALTER TABLE realm_client_policies DROP CONSTRAINT realm_client_policies_methods,
  ADD CONSTRAINT realm_client_policies_methods CHECK (
    cardinality(client_auth_methods) BETWEEN 1 AND 5
    AND client_auth_methods <@ ARRAY[
      'none',
      'client_secret',
      'client_secret_jwt',
      'private_key_jwt',
      'federated_jwt'
    ]
  );
