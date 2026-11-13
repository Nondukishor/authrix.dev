-- OIDC Back-Channel Logout 1.0 per-client configuration and delivery queue.
ALTER TABLE oauth_clients
  DROP CONSTRAINT IF EXISTS oauth_clients_m2m_no_redirects,
  ADD COLUMN backchannel_logout_uri text
    CHECK (
      backchannel_logout_uri IS NULL
      OR (
        length(backchannel_logout_uri) BETWEEN 9 AND 2048
        AND backchannel_logout_uri LIKE 'https://%'
      )
    ),
  ADD COLUMN backchannel_logout_session_required boolean NOT NULL DEFAULT true,
  ADD CONSTRAINT oauth_clients_m2m_no_redirects CHECK (
    application_type IS DISTINCT FROM 'machine_to_machine'
    OR (
      redirect_uris = '[]'::jsonb
      AND post_logout_redirect_uris = '[]'::jsonb
      AND backchannel_logout_uri IS NULL
    )
  );

CREATE TABLE backchannel_logout_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  realm_id uuid NOT NULL,
  client_pk uuid NOT NULL,
  user_id uuid NOT NULL,
  session_hash bytea NOT NULL,
  sid text NOT NULL CHECK (length(btrim(sid)) BETWEEN 16 AND 128),
  initiator text NOT NULL CHECK (
    initiator IN (
      'rp_logout',
      'idp_logout',
      'password_change',
      'session_revoke',
      'account_delete'
    )
  ),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'failed')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  max_attempts integer NOT NULL DEFAULT 4 CHECK (max_attempts BETWEEN 1 AND 10),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  leased_until timestamptz,
  last_status integer,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (realm_id, client_pk) REFERENCES oauth_clients(realm_id, id) ON DELETE CASCADE
);

CREATE INDEX backchannel_logout_deliveries_due_idx
  ON backchannel_logout_deliveries(next_attempt_at, created_at)
  WHERE status = 'pending';

CREATE INDEX backchannel_logout_deliveries_realm_created_idx
  ON backchannel_logout_deliveries(realm_id, created_at DESC);

CREATE OR REPLACE FUNCTION enqueue_backchannel_logout_for_session(
  v_tenant uuid,
  v_realm uuid,
  v_user uuid,
  v_session_hash bytea,
  v_initiator text
) RETURNS void AS $$
DECLARE
  v_sid text;
  v_norm_initiator text;
  r record;
BEGIN
  IF v_session_hash IS NULL THEN
    RETURN;
  END IF;
  v_norm_initiator := CASE
    WHEN v_initiator IN ('rp_logout', 'idp_logout', 'password_change', 'session_revoke', 'account_delete')
      THEN v_initiator
    ELSE 'session_revoke'
  END;
  v_sid := translate(
    regexp_replace(encode(sha256(v_session_hash), 'base64'), E'[\\n\\r=]+', '', 'g'),
    '+/',
    '-_'
  );
  FOR r IN
    SELECT DISTINCT c.id AS client_pk
    FROM oauth_clients c
    JOIN realms rm ON rm.id = c.realm_id AND rm.tenant_id = v_tenant AND rm.enabled
    WHERE c.realm_id = v_realm
      AND c.enabled
      AND c.buyer_deleted_at IS NULL
      AND c.backchannel_logout_uri IS NOT NULL
      AND (
        EXISTS (
          SELECT 1 FROM oauth_tokens t
          WHERE t.realm_id = v_realm
            AND t.client_pk = c.id
            AND t.tenant_id = v_tenant
            AND t.user_id = v_user
            AND t.session_hash = v_session_hash
            AND t.revoked_at IS NULL
        )
        OR EXISTS (
          SELECT 1 FROM oauth_codes a
          WHERE a.realm_id = v_realm
            AND a.client_pk = c.id
            AND a.tenant_id = v_tenant
            AND a.user_id = v_user
            AND a.session_hash = v_session_hash
            AND a.consumed_at IS NULL
        )
      )
  LOOP
    INSERT INTO backchannel_logout_deliveries(
      tenant_id,
      realm_id,
      client_pk,
      user_id,
      session_hash,
      sid,
      initiator
    )
    SELECT
      v_tenant,
      v_realm,
      r.client_pk,
      v_user,
      v_session_hash,
      v_sid,
      v_norm_initiator
    WHERE NOT EXISTS (
      SELECT 1 FROM backchannel_logout_deliveries d
      WHERE d.tenant_id = v_tenant
        AND d.realm_id = v_realm
        AND d.client_pk = r.client_pk
        AND d.user_id = v_user
        AND d.sid = v_sid
        AND (
          (d.status = 'pending' AND d.initiator = v_norm_initiator)
          OR d.created_at >= transaction_timestamp()
        )
    );
  END LOOP;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION enqueue_backchannel_logout_for_user(
  v_tenant uuid,
  v_user uuid,
  v_initiator text
) RETURNS void AS $$
DECLARE
  r record;
BEGIN
  PERFORM set_config('identity.bcl_initiator', v_initiator, true);
  FOR r IN
    SELECT DISTINCT s.realm_id, s.session_hash
    FROM (
      SELECT ss.realm_id, ss.token_hash AS session_hash
      FROM user_sessions ss
      WHERE ss.tenant_id = v_tenant AND ss.user_id = v_user
      UNION
      SELECT t.realm_id, t.session_hash
      FROM oauth_tokens t
      WHERE t.tenant_id = v_tenant
        AND t.user_id = v_user
        AND t.revoked_at IS NULL
        AND t.session_hash IS NOT NULL
    ) s
  LOOP
    PERFORM enqueue_backchannel_logout_for_session(
      v_tenant,
      r.realm_id,
      v_user,
      r.session_hash,
      v_initiator
    );
    UPDATE oauth_codes
       SET consumed_at = now()
     WHERE tenant_id = v_tenant
       AND user_id = v_user
       AND session_hash = r.session_hash
       AND consumed_at IS NULL;
    UPDATE oauth_tokens
       SET revoked_at = now()
     WHERE tenant_id = v_tenant
       AND user_id = v_user
       AND session_hash = r.session_hash
       AND revoked_at IS NULL;
  END LOOP;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION identity_session_revocation() RETURNS trigger AS $$
DECLARE
  v_initiator text;
BEGIN
  v_initiator := COALESCE(NULLIF(current_setting('identity.bcl_initiator', true), ''), 'session_revoke');
  IF v_initiator <> 'step_up' THEN
    PERFORM enqueue_backchannel_logout_for_session(
      OLD.tenant_id,
      OLD.realm_id,
      OLD.user_id,
      OLD.token_hash,
      v_initiator
    );
  END IF;
  UPDATE oauth_codes SET consumed_at = now() WHERE session_hash = OLD.token_hash AND consumed_at IS NULL;
  UPDATE oauth_tokens SET revoked_at = now() WHERE session_hash = OLD.token_hash AND revoked_at IS NULL;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION user_credentials_backchannel_logout_enqueue() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.password_hash IS DISTINCT FROM OLD.password_hash THEN
    PERFORM enqueue_backchannel_logout_for_user(NEW.tenant_id, NEW.user_id, 'password_change');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS user_credentials_backchannel_logout_trigger ON user_credentials;
CREATE TRIGGER user_credentials_backchannel_logout_trigger
  AFTER INSERT OR UPDATE OF password_hash ON user_credentials
  FOR EACH ROW EXECUTE FUNCTION user_credentials_backchannel_logout_enqueue();

CREATE OR REPLACE FUNCTION users_backchannel_logout_enqueue() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM enqueue_backchannel_logout_for_user(OLD.tenant_id, OLD.id, 'account_delete');
    DELETE FROM user_sessions WHERE tenant_id = OLD.tenant_id AND user_id = OLD.id;
    DELETE FROM oauth_tokens WHERE tenant_id = OLD.tenant_id AND user_id = OLD.id;
    DELETE FROM oauth_codes WHERE tenant_id = OLD.tenant_id AND user_id = OLD.id;
    DELETE FROM oauth_consents WHERE tenant_id = OLD.tenant_id AND user_id = OLD.id;
    DELETE FROM user_credentials WHERE tenant_id = OLD.tenant_id AND user_id = OLD.id;
    DELETE FROM memberships WHERE tenant_id = OLD.tenant_id AND user_id = OLD.id;
    RETURN OLD;
  END IF;
  IF (OLD.enabled AND NOT NEW.enabled)
     OR (OLD.scim_deleted_at IS NULL AND NEW.scim_deleted_at IS NOT NULL) THEN
    PERFORM enqueue_backchannel_logout_for_user(NEW.tenant_id, NEW.id, 'account_delete');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS users_backchannel_logout_delete_trigger ON users;
CREATE TRIGGER users_backchannel_logout_delete_trigger
  BEFORE DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION users_backchannel_logout_enqueue();

DROP TRIGGER IF EXISTS users_backchannel_logout_update_trigger ON users;
CREATE TRIGGER users_backchannel_logout_update_trigger
  AFTER UPDATE OF enabled, scim_deleted_at ON users
  FOR EACH ROW EXECUTE FUNCTION users_backchannel_logout_enqueue();
