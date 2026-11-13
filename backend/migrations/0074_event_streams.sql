-- GAP-LOGSTREAM: Tenant and environment-scoped HTTPS event streams and user lifecycle streams.
--
-- Each stream exports selected event categories (`authentication`, `user_lifecycle`, `security`,
-- `management`) to an SSRF-guarded HTTPS webhook sink. Payloads are scrubbed of secrets, tokens,
-- credentials, codes, and hashes both before persistence in `stream_deliveries` and before signing.
-- Deliveries use HMAC-SHA256 (`Identity-Signature: t=...,v1=...`), a stable `Identity-Delivery-Id`,
-- `SKIP LOCKED` worker leases, bounded exponential backoff, dead-lettering after six attempts, and
-- automatic stream pause on dead-letter failure.

CREATE TABLE realm_event_streams (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  realm_id uuid NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  url text NOT NULL CHECK (length(url) BETWEEN 9 AND 2048 AND url LIKE 'https://%'),
  encrypted_secret bytea NOT NULL CHECK (octet_length(encrypted_secret) BETWEEN 30 AND 512),
  categories text[] NOT NULL CHECK (
    cardinality(categories) BETWEEN 1 AND 4
    AND categories <@ ARRAY['authentication', 'user_lifecycle', 'security', 'management']::text[]
  ),
  timeout_ms integer NOT NULL DEFAULT 2000 CHECK (timeout_ms BETWEEN 100 AND 5000),
  enabled boolean NOT NULL DEFAULT true,
  paused_at timestamptz,
  paused_reason text CHECK (paused_reason IN ('manual', 'failures')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT realm_event_streams_pause_shape CHECK ((paused_at IS NULL) = (paused_reason IS NULL)),
  UNIQUE (realm_id, name),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, realm_id) REFERENCES realms(tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX realm_event_streams_tenant_enabled_idx
  ON realm_event_streams(tenant_id, realm_id) WHERE enabled;

CREATE TABLE stream_deliveries (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  stream_id uuid NOT NULL,
  category text NOT NULL CHECK (category IN ('authentication', 'user_lifecycle', 'security', 'management')),
  event_type text NOT NULL CHECK (length(event_type) BETWEEN 1 AND 100),
  -- Redacted event payload. Cleared once delivered; retained on dead letters for manual retry.
  payload jsonb CHECK (payload IS NULL OR octet_length(payload::text) <= 16384),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'dead')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 6),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  last_outcome text CHECK (last_outcome IS NULL OR length(last_outcome) <= 64),
  last_http_status integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz,
  CHECK ((status = 'delivered') = (delivered_at IS NOT NULL)),
  CHECK (status <> 'delivered' OR payload IS NULL),
  CHECK (status = 'delivered' OR payload IS NOT NULL),
  FOREIGN KEY (tenant_id, stream_id) REFERENCES realm_event_streams(tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX stream_deliveries_due_idx ON stream_deliveries(next_attempt_at) WHERE status = 'pending';
CREATE INDEX stream_deliveries_stream_idx ON stream_deliveries(stream_id, created_at DESC);

CREATE OR REPLACE FUNCTION redact_stream_jsonb(data jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  k text;
  v jsonb;
  s text;
  result jsonb;
BEGIN
  IF data IS NULL THEN
    RETURN NULL;
  END IF;
  CASE jsonb_typeof(data)
    WHEN 'object' THEN
      result := '{}'::jsonb;
      FOR k, v IN SELECT key, value FROM jsonb_each(data) LOOP
        IF lower(k) IN (
          'code', 'recovery_code', 'recovery_codes', 'user_code', 'device_code',
          'authorization_code', 'otp_code', 'mfa_code', 'verification_code'
        ) OR lower(k) ~ '(password|passwd|secret|token|authorization|cookie|otp|totp|passkey|private_key|key_material|credential|hash|verifier|challenge|assertion|saml_response|seed)' THEN
          result := result || jsonb_build_object(k, '[REDACTED]');
        ELSE
          result := result || jsonb_build_object(k, redact_stream_jsonb(v));
        END IF;
      END LOOP;
      RETURN result;
    WHEN 'array' THEN
      SELECT COALESCE(jsonb_agg(redact_stream_jsonb(elem)), '[]'::jsonb)
        INTO result
        FROM jsonb_array_elements(data) AS elem;
      RETURN result;
    WHEN 'string' THEN
      s := data #>> '{}';
      IF s LIKE 'whsec_%'
         OR s LIKE 'stsec_%'
         OR s ~ '^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$'
         OR s ~* '^(bearer|basic|dpop)[[:space:]]+'
         OR s LIKE '$argon2%'
         OR s LIKE '$2a$%'
         OR s LIKE '$2b$%'
         OR s LIKE '$scrypt%'
         OR s LIKE '%-----BEGIN %' THEN
        RETURN '"[REDACTED]"'::jsonb;
      END IF;
      RETURN data;
    ELSE
      RETURN data;
  END CASE;
END;
$$;

CREATE OR REPLACE FUNCTION enqueue_user_lifecycle_stream_event() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_tenant uuid;
  v_realm uuid;
  v_event_type text;
  v_payload jsonb;
  v_stream record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_tenant := OLD.tenant_id;
    v_realm := OLD.realm_id;
  ELSE
    v_tenant := NEW.tenant_id;
    v_realm := NEW.realm_id;
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM realm_event_streams s
      JOIN realms r ON r.id = s.realm_id AND r.tenant_id = s.tenant_id AND r.enabled
     WHERE s.tenant_id = v_tenant
       AND s.realm_id = v_realm
       AND s.enabled
       AND 'user_lifecycle' = ANY(s.categories)
  ) THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'INSERT' THEN
    v_event_type := 'user.created';
    v_payload := jsonb_build_object(
      'user', jsonb_build_object(
        'id', NEW.id,
        'username', NEW.username,
        'email', NEW.email,
        'email_verified', NEW.email_verified,
        'first_name', NEW.first_name,
        'last_name', NEW.last_name,
        'enabled', NEW.enabled
      )
    );
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.scim_deleted_at IS NULL AND NEW.scim_deleted_at IS NOT NULL THEN
      v_event_type := 'user.deleted';
      v_payload := jsonb_build_object(
        'user', jsonb_build_object(
          'id', NEW.id,
          'username', OLD.username,
          'deleted', true
        )
      );
    ELSIF OLD.scim_deleted_at IS NOT NULL THEN
      RETURN NEW;
    ELSIF OLD.username IS DISTINCT FROM NEW.username
       OR OLD.email IS DISTINCT FROM NEW.email
       OR OLD.email_verified IS DISTINCT FROM NEW.email_verified
       OR OLD.enabled IS DISTINCT FROM NEW.enabled
       OR OLD.first_name IS DISTINCT FROM NEW.first_name
       OR OLD.last_name IS DISTINCT FROM NEW.last_name
       OR OLD.external_id IS DISTINCT FROM NEW.external_id THEN
      v_event_type := 'user.updated';
      v_payload := jsonb_build_object(
        'user', jsonb_build_object(
          'id', NEW.id,
          'username', NEW.username,
          'email', NEW.email,
          'email_verified', NEW.email_verified,
          'first_name', NEW.first_name,
          'last_name', NEW.last_name,
          'enabled', NEW.enabled
        )
      );
    ELSE
      RETURN NEW;
    END IF;
  ELSE
    v_event_type := 'user.deleted';
    v_payload := jsonb_build_object(
      'user', jsonb_build_object(
        'id', OLD.id,
        'username', OLD.username,
        'deleted', true
      )
    );
  END IF;

  FOR v_stream IN
    SELECT s.id
      FROM realm_event_streams s
      JOIN realms r ON r.id = s.realm_id AND r.tenant_id = s.tenant_id AND r.enabled
     WHERE s.tenant_id = v_tenant
       AND s.realm_id = v_realm
       AND s.enabled
       AND 'user_lifecycle' = ANY(s.categories)
  LOOP
    INSERT INTO stream_deliveries(id, tenant_id, stream_id, category, event_type, payload)
    VALUES (gen_random_uuid(), v_tenant, v_stream.id, 'user_lifecycle', v_event_type, v_payload);
  END LOOP;

  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE TRIGGER users_event_stream_trigger
  AFTER INSERT OR UPDATE OR DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION enqueue_user_lifecycle_stream_event();

CREATE OR REPLACE FUNCTION enqueue_audit_stream_event() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_category text;
  v_realm uuid;
  v_payload jsonb;
  v_stream record;
BEGIN
  IF NEW.action LIKE 'stream.%'
     OR NEW.action = 'hook.delivered'
     OR NEW.action = 'action.executed'
     OR NEW.action IN ('user.created', 'user.updated', 'user.deleted') THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM realm_event_streams s WHERE s.tenant_id = NEW.tenant_id AND s.enabled
  ) THEN
    RETURN NEW;
  END IF;

  IF NEW.action LIKE 'user.%'
     OR NEW.action LIKE 'credential.%'
     OR NEW.action LIKE 'invitation.%' THEN
    v_category := 'user_lifecycle';
  ELSIF NEW.action LIKE 'session.%'
     OR NEW.action LIKE 'mfa.%'
     OR NEW.action LIKE 'oauth.%'
     OR NEW.action LIKE 'passwordless.%'
     OR NEW.action LIKE 'kerberos.%'
     OR NEW.action LIKE 'broker.%'
     OR NEW.action LIKE 'saml.%'
     OR NEW.action LIKE 'login.%'
     OR NEW.action LIKE 'first_broker_login.%'
     OR NEW.action LIKE 'required_action.%'
     OR NEW.action LIKE 'recovery.%'
     OR NEW.action LIKE 'passkey.%' THEN
    v_category := 'authentication';
  ELSIF NEW.action LIKE 'security%'
     OR NEW.action LIKE 'password.%'
     OR NEW.action LIKE 'lockout.%'
     OR NEW.action LIKE 'signing_key.%'
     OR NEW.action = 'hook.paused' THEN
    v_category := 'security';
  ELSE
    v_category := 'management';
  END IF;

  IF NEW.details ? 'realm_id'
     AND (NEW.details->>'realm_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_realm := (NEW.details->>'realm_id')::uuid;
  END IF;
  IF v_realm IS NULL AND NEW.actor_id IS NOT NULL THEN
    SELECT u.realm_id INTO v_realm FROM users u WHERE u.tenant_id = NEW.tenant_id AND u.id = NEW.actor_id;
  END IF;
  IF v_realm IS NULL AND NEW.resource_id IS NOT NULL THEN
    SELECT COALESCE(
      (SELECT u.realm_id FROM users u WHERE u.tenant_id = NEW.tenant_id AND u.id = NEW.resource_id),
      (SELECT r.id FROM realms r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.resource_id)
    ) INTO v_realm;
  END IF;

  v_payload := jsonb_build_object(
    'audit_id', NEW.id,
    'action', NEW.action,
    'actor_kind', NEW.actor_kind,
    'actor_id', NEW.actor_id,
    'resource_id', NEW.resource_id,
    'recorded_at', to_char(NEW.recorded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'details', redact_stream_jsonb(NEW.details)
  );
  IF octet_length(v_payload::text) > 16384 THEN
    v_payload := jsonb_set(v_payload, '{details}', '{"truncated": true}'::jsonb);
  END IF;

  FOR v_stream IN
    SELECT s.id
      FROM realm_event_streams s
      JOIN realms r ON r.id = s.realm_id AND r.tenant_id = s.tenant_id AND r.enabled
     WHERE s.tenant_id = NEW.tenant_id
       AND (v_realm IS NULL OR s.realm_id = v_realm)
       AND s.enabled
       AND v_category = ANY(s.categories)
  LOOP
    INSERT INTO stream_deliveries(id, tenant_id, stream_id, category, event_type, payload)
    VALUES (gen_random_uuid(), NEW.tenant_id, v_stream.id, v_category, left(NEW.action, 100), v_payload);
  END LOOP;

  RETURN NEW;
END;
$$;

CREATE TRIGGER audit_events_stream_trigger
  AFTER INSERT ON audit_events
  FOR EACH ROW EXECUTE FUNCTION enqueue_audit_stream_event();
