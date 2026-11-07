-- FED-OIDC: bind broker login state to the initiating browser, and support RP-initiated broker logout.
-- In-flight transactions (5-minute TTL) predate the binding and cannot be completed safely.
DELETE FROM federation_oidc_transactions;
ALTER TABLE federation_oidc_transactions
  ADD COLUMN browser_binding bytea NOT NULL CHECK (octet_length(browser_binding) = 32);

-- One row per local session created by an upstream OIDC login. Removed with the session.
CREATE TABLE federation_oidc_sessions (
  session_hash bytea PRIMARY KEY REFERENCES user_sessions(token_hash) ON DELETE CASCADE,
  realm_id uuid NOT NULL,
  provider_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id_token text NOT NULL CHECK (length(id_token) <= 16384),
  upstream_sid text CHECK (length(upstream_sid) <= 512),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (realm_id, provider_id) REFERENCES external_identity_providers(realm_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE federation_oidc_logout_transactions (
  state_hash bytea PRIMARY KEY CHECK (octet_length(state_hash) = 32),
  realm_id uuid NOT NULL,
  provider_id uuid NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
  FOREIGN KEY (realm_id, provider_id) REFERENCES external_identity_providers(realm_id, id) ON DELETE CASCADE
);
