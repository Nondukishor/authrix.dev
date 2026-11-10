-- Buyer application catalog: display name, application type, third-party policy, and
-- timestamps. Operator-plane and legacy clients may leave name/type unset; the buyer API
-- derives a type from client_type for them. The environment is the owning realm's.
ALTER TABLE oauth_clients
  ADD COLUMN display_name varchar(100)
    CHECK (display_name IS NULL OR length(btrim(display_name)) BETWEEN 1 AND 100),
  ADD COLUMN application_type text
    CHECK (application_type IN ('native','spa','regular_web','machine_to_machine')),
  ADD COLUMN third_party boolean NOT NULL DEFAULT false,
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  -- Browser and native applications are public PKCE clients; server-side ones hold a secret.
  ADD CONSTRAINT oauth_clients_application_type_credentials CHECK (
    application_type IS NULL
    OR (application_type IN ('native','spa') AND client_type='public')
    OR (application_type IN ('regular_web','machine_to_machine') AND client_type='confidential')
  ),
  -- Machine-to-machine applications never take part in a browser redirect.
  ADD CONSTRAINT oauth_clients_m2m_no_redirects CHECK (
    application_type IS DISTINCT FROM 'machine_to_machine'
    OR (redirect_uris='[]'::jsonb AND post_logout_redirect_uris='[]'::jsonb)
  ),
  -- Third-party applications act only for a consenting user through the redirect flow.
  ADD CONSTRAINT oauth_clients_third_party_interactive CHECK (
    NOT third_party OR (
      application_type IS DISTINCT FROM 'machine_to_machine'
      AND NOT device_authorization_enabled AND NOT ciba_enabled
    )
  );

-- Names are unique per environment among live applications, ignoring case.
UPDATE oauth_clients c SET display_name=left(c.client_id,100)
WHERE c.buyer_deleted_at IS NULL AND length(btrim(c.client_id)) > 0
  AND NOT EXISTS (
    SELECT 1 FROM oauth_clients o
    WHERE o.realm_id=c.realm_id AND o.id<>c.id AND o.buyer_deleted_at IS NULL
      AND lower(left(o.client_id,100))=lower(left(c.client_id,100))
  );
CREATE UNIQUE INDEX oauth_clients_live_display_name_idx
  ON oauth_clients(realm_id, lower(display_name))
  WHERE buyer_deleted_at IS NULL AND display_name IS NOT NULL;
CREATE INDEX oauth_clients_realm_created_idx ON oauth_clients(realm_id, created_at DESC);

CREATE OR REPLACE FUNCTION oauth_clients_touch_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
CREATE TRIGGER oauth_clients_touch_updated_at
  BEFORE UPDATE ON oauth_clients FOR EACH ROW EXECUTE FUNCTION oauth_clients_touch_updated_at();

-- Paddle reports a trial through the subscription status; the end of the current
-- billing period is the trial end while the status is `trialing`.
ALTER TABLE tenant_subscriptions ADD COLUMN trial_ends_at timestamptz;
