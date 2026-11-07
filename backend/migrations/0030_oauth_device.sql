-- RFC 8628: a client must explicitly opt in on the operator plane.
ALTER TABLE oauth_clients ADD COLUMN device_authorization_enabled boolean NOT NULL DEFAULT false;
CREATE TABLE oauth_device_requests (
 device_hash bytea PRIMARY KEY CHECK(octet_length(device_hash)=32),
 user_code_hash bytea NOT NULL UNIQUE CHECK(octet_length(user_code_hash)=32),
 realm_id uuid NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
 client_pk uuid NOT NULL,
 requested_scope text NOT NULL,
 granted_scope text,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','denied','consumed')),
 session_hash bytea,
 interval_seconds integer NOT NULL DEFAULT 5 CHECK(interval_seconds>=5),
 last_polled_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '10 minutes',
 FOREIGN KEY(realm_id,client_pk) REFERENCES oauth_clients(realm_id,id) ON DELETE CASCADE,
 CHECK(status NOT IN ('approved','consumed') OR (session_hash IS NOT NULL AND granted_scope IS NOT NULL))
);
CREATE INDEX oauth_device_requests_expiry ON oauth_device_requests(expires_at);
CREATE TABLE oauth_device_forms (
 token_hash bytea PRIMARY KEY CHECK(octet_length(token_hash)=32),
 device_hash bytea NOT NULL REFERENCES oauth_device_requests(device_hash) ON DELETE CASCADE,
 session_hash bytea NOT NULL,
 displayed_scope text NOT NULL,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '5 minutes'
);
-- Per-browser code lookup throttling is transactional and shared between API instances.
CREATE TABLE oauth_device_lookup_limits (
 realm_id uuid NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
 session_hash bytea NOT NULL,
 window_start timestamptz NOT NULL DEFAULT now(),
 attempts integer NOT NULL DEFAULT 1,
 PRIMARY KEY(realm_id,session_hash)
);
