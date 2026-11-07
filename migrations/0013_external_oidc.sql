-- External OIDC broker: transient state and explicit identity links.
CREATE TABLE federation_oidc_transactions (
 state_hash bytea PRIMARY KEY CHECK(octet_length(state_hash)=32),
 realm_id uuid NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
 provider_id uuid NOT NULL REFERENCES external_identity_providers(id) ON DELETE CASCADE,
 nonce text NOT NULL, verifier text NOT NULL,
 return_to text NOT NULL,
 expires_at timestamptz NOT NULL DEFAULT now()+ interval '5 minutes',
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX federation_oidc_transactions_expiry ON federation_oidc_transactions(expires_at);
CREATE TABLE external_identity_links (
 realm_id uuid NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
 provider_id uuid NOT NULL REFERENCES external_identity_providers(id) ON DELETE CASCADE,
 issuer text NOT NULL,
 external_sub text NOT NULL,
 tenant_id uuid NOT NULL,
 user_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(provider_id,external_sub),
 FOREIGN KEY(tenant_id,user_id) REFERENCES users(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX external_identity_links_user_idx ON external_identity_links(tenant_id,user_id);
