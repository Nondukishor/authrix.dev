-- SP-initiated SAML transactions; no unsigned assertion authentication is permitted.
CREATE TABLE federation_saml_transactions (
  relay_hash bytea PRIMARY KEY CHECK(octet_length(relay_hash)=32),
  realm_id uuid NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
  provider_id uuid NOT NULL REFERENCES external_identity_providers(id) ON DELETE CASCADE,
  request_id text NOT NULL UNIQUE,
  return_to text NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT now() + INTERVAL '5 minutes',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX federation_saml_tx_expiry ON federation_saml_transactions(expires_at);
