-- Per-realm signing keys. Keep retired public keys published during token rollover.
CREATE TABLE realm_signing_keys (
 id uuid PRIMARY KEY,
 realm_id uuid NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
 kid text NOT NULL,
 encrypted_seed bytea NOT NULL,
 public_key bytea NOT NULL CHECK (octet_length(public_key)=32),
 state text NOT NULL CHECK(state IN ('active','retiring','retired')),
 created_at timestamptz NOT NULL DEFAULT now(),
 publish_until timestamptz,
 UNIQUE(realm_id,kid)
);
CREATE UNIQUE INDEX one_active_key_per_realm ON realm_signing_keys(realm_id) WHERE state='active';
CREATE INDEX realm_signing_keys_publication ON realm_signing_keys(realm_id,state,publish_until);
