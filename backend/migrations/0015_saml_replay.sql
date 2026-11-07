-- Reject replay of signed SAML assertions and response IDs.
CREATE TABLE federation_saml_replay (
 provider_id uuid NOT NULL REFERENCES external_identity_providers(id) ON DELETE CASCADE,
 assertion_id text NOT NULL,
 response_id text NOT NULL,
 first_seen timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (provider_id, assertion_id),
 UNIQUE (provider_id, response_id)
);
