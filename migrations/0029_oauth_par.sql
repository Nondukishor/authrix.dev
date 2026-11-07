-- RFC 9126 references are opaque, hashed, realm/client bound and used once.
CREATE TABLE oauth_pushed_requests (
 request_hash bytea PRIMARY KEY CHECK (octet_length(request_hash)=32),
 realm_id uuid NOT NULL REFERENCES realms(id) ON DELETE CASCADE,
 client_pk uuid NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
 parameters jsonb NOT NULL,
 session_hash bytea,
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '5 minutes',
 consumed_at timestamptz,
 FOREIGN KEY(realm_id,client_pk) REFERENCES oauth_clients(realm_id,id) ON DELETE CASCADE
);
CREATE INDEX oauth_pushed_requests_expiry ON oauth_pushed_requests(expires_at);
