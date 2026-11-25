-- Transient brokered users (KC-TRANSIENT-USERS).
-- When an OIDC or SAML identity provider sets configuration.transient_users = true,
-- upstream authentication issues a session-only identity on user_sessions without
-- inserting any row into users or external_identity_links. Ending the session deletes
-- all transient OAuth codes, tokens, consents, and broker session bindings.

ALTER TABLE user_sessions
  ALTER COLUMN user_id DROP NOT NULL,
  ADD COLUMN transient_subject uuid,
  ADD COLUMN transient_claims jsonb,
  ADD CONSTRAINT user_sessions_realm_tenant_fk
    FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE,
  ADD CONSTRAINT user_sessions_identity_xor CHECK (
    (user_id IS NULL) = (transient_subject IS NOT NULL)
    AND (transient_subject IS NOT NULL) = (transient_claims IS NOT NULL)
  ),
  ADD CONSTRAINT user_sessions_transient_claims_shape CHECK (
    transient_claims IS NULL
    OR (jsonb_typeof(transient_claims) = 'object' AND octet_length(transient_claims::text) <= 8192)
  );

CREATE INDEX user_sessions_transient_subject_idx
  ON user_sessions(tenant_id, realm_id, transient_subject)
  WHERE transient_subject IS NOT NULL;

CREATE OR REPLACE FUNCTION attach_user_realm() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.realm_id IS NULL AND NEW.user_id IS NOT NULL THEN
    SELECT u.realm_id INTO NEW.realm_id FROM users u
    WHERE u.tenant_id = NEW.tenant_id AND u.id = NEW.user_id;
  END IF;
  IF NEW.realm_id IS NULL THEN
    RAISE EXCEPTION 'identity realm is required' USING ERRCODE = '23502';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION record_monthly_active_user() RETURNS trigger AS $$
BEGIN
  IF NEW.user_id IS NOT NULL THEN
    INSERT INTO tenant_monthly_active_users(tenant_id, user_id, month_start)
    VALUES (
      NEW.tenant_id,
      NEW.user_id,
      date_trunc('month', NEW.created_at AT TIME ZONE 'UTC')::date
    )
    ON CONFLICT (tenant_id, user_id, month_start) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

ALTER TABLE oauth_codes
  ALTER COLUMN user_id DROP NOT NULL,
  ADD COLUMN transient_subject uuid,
  ADD CONSTRAINT oauth_codes_identity_xor CHECK (
    (user_id IS NULL) = (transient_subject IS NOT NULL)
  ),
  ADD CONSTRAINT oauth_codes_transient_session_check CHECK (
    transient_subject IS NULL OR session_hash IS NOT NULL
  );

ALTER TABLE oauth_tokens
  ADD COLUMN transient_subject uuid,
  ADD CONSTRAINT oauth_tokens_transient_xor CHECK (
    NOT (user_id IS NOT NULL AND transient_subject IS NOT NULL)
  ),
  ADD CONSTRAINT oauth_tokens_transient_session_check CHECK (
    transient_subject IS NULL OR session_hash IS NOT NULL
  );

CREATE TABLE transient_session_consents (
  session_hash bytea NOT NULL REFERENCES user_sessions(token_hash) ON DELETE CASCADE,
  realm_id uuid NOT NULL,
  client_pk uuid NOT NULL,
  scope text NOT NULL CHECK (length(btrim(scope)) BETWEEN 1 AND 256),
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_hash, client_pk, scope),
  FOREIGN KEY (realm_id, client_pk) REFERENCES oauth_clients(realm_id, id) ON DELETE CASCADE
);

ALTER TABLE federation_oidc_sessions
  ALTER COLUMN user_id DROP NOT NULL,
  ADD COLUMN transient_subject uuid,
  ADD CONSTRAINT federation_oidc_sessions_identity_xor CHECK (
    (user_id IS NULL) = (transient_subject IS NOT NULL)
  );

ALTER TABLE federation_saml_sessions
  ALTER COLUMN user_id DROP NOT NULL,
  ADD COLUMN transient_subject uuid,
  ADD CONSTRAINT federation_saml_sessions_identity_xor CHECK (
    (user_id IS NULL) = (transient_subject IS NOT NULL)
  );

ALTER TABLE federation_saml_logout_transactions
  ALTER COLUMN user_id DROP NOT NULL,
  ADD COLUMN transient_subject uuid,
  ADD CONSTRAINT federation_saml_logout_tx_identity_xor CHECK (
    (user_id IS NULL) = (transient_subject IS NOT NULL)
  );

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
  IF v_session_hash IS NULL OR v_user IS NULL THEN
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
            AND COALESCE(t.user_id, t.transient_subject) = v_user
            AND t.session_hash = v_session_hash
            AND t.revoked_at IS NULL
        )
        OR EXISTS (
          SELECT 1 FROM oauth_codes a
          WHERE a.realm_id = v_realm
            AND a.client_pk = c.id
            AND a.tenant_id = v_tenant
            AND COALESCE(a.user_id, a.transient_subject) = v_user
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

CREATE OR REPLACE FUNCTION identity_session_revocation() RETURNS trigger AS $$
DECLARE
  v_initiator text;
  v_subject uuid;
BEGIN
  v_initiator := COALESCE(NULLIF(current_setting('identity.bcl_initiator', true), ''), 'session_revoke');
  v_subject := COALESCE(OLD.user_id, OLD.transient_subject);
  IF v_initiator <> 'step_up' AND v_subject IS NOT NULL THEN
    PERFORM enqueue_backchannel_logout_for_session(
      OLD.tenant_id,
      OLD.realm_id,
      v_subject,
      OLD.token_hash,
      v_initiator
    );
  END IF;
  IF OLD.transient_subject IS NOT NULL THEN
    INSERT INTO audit_events(tenant_id, actor_kind, actor_id, action, resource_id, details)
    VALUES (
      OLD.tenant_id,
      'user',
      OLD.transient_subject,
      'broker.transient_logout',
      OLD.realm_id,
      jsonb_build_object(
        'realm_id', OLD.realm_id,
        'provider_id', OLD.transient_claims->>'provider_id',
        'provider_alias', OLD.transient_claims->>'provider_alias',
        'protocol', OLD.transient_claims->>'protocol',
        'initiator', v_initiator
      )
    );
    DELETE FROM oauth_codes WHERE session_hash = OLD.token_hash;
    DELETE FROM oauth_tokens WHERE session_hash = OLD.token_hash;
  ELSE
    UPDATE oauth_codes SET consumed_at = now() WHERE session_hash = OLD.token_hash AND consumed_at IS NULL;
    UPDATE oauth_tokens SET revoked_at = now() WHERE session_hash = OLD.token_hash AND revoked_at IS NULL;
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
