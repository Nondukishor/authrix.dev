-- Built-in Account Console client, as Keycloak's `account-console`. Every realm gets a public
-- PKCE client that the account console SPA uses to obtain a token with the `account` scope for
-- the Account REST API (/realms/{realm}/account).
--
-- - `builtin` marks server-managed clients. They are hidden from the buyer (tenant owner)
--   application plane and from realm export, and they never ask for consent (Keycloak sets
--   consentRequired=false for account-console).
-- - A built-in client's redirect URI is a path. It is resolved against BROWSER_ORIGIN, where the
--   browser pages are served, as Keycloak resolves relative redirect URIs against the client's
--   root URL. Registered clients still need absolute HTTPS URIs.
ALTER TABLE oauth_clients
  ADD COLUMN builtin text CHECK (builtin IN ('account-console')),
  ADD CONSTRAINT oauth_clients_builtin_public CHECK (
    builtin IS NULL OR (
      client_type='public' AND NOT third_party AND NOT device_authorization_enabled
      AND NOT ciba_enabled AND NOT client_credentials_enabled
    )
  );
CREATE UNIQUE INDEX oauth_clients_builtin_idx ON oauth_clients(realm_id, builtin)
  WHERE builtin IS NOT NULL;

CREATE FUNCTION provision_account_console(p_realm uuid, p_tenant uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  v_client uuid;
BEGIN
  INSERT INTO client_scopes(realm_id, tenant_id, name)
    VALUES (p_realm, p_tenant, 'openid'), (p_realm, p_tenant, 'account')
    ON CONFLICT (realm_id, name) DO NOTHING;
  -- A realm that already registered its own `account-console` keeps it unchanged.
  INSERT INTO oauth_clients(realm_id, client_id, client_type, application_type, builtin, redirect_uris)
    VALUES (p_realm, 'account-console', 'public', 'spa', 'account-console',
            jsonb_build_array('/realms/' || p_realm || '/account/'))
    ON CONFLICT (realm_id, client_id) DO NOTHING
    RETURNING id INTO v_client;
  IF v_client IS NOT NULL THEN
    INSERT INTO client_scope_assignments(client_pk, scope_id, realm_id, tenant_id, kind)
      SELECT v_client, s.id, p_realm, p_tenant, 'default'
      FROM client_scopes s
      WHERE s.realm_id=p_realm AND s.tenant_id=p_tenant AND s.name IN ('openid', 'account');
  END IF;
END $$;

CREATE FUNCTION provision_account_console_trigger() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM provision_account_console(NEW.id, NEW.tenant_id);
  RETURN NEW;
END $$;

CREATE TRIGGER realms_account_console AFTER INSERT ON realms
  FOR EACH ROW EXECUTE FUNCTION provision_account_console_trigger();

SELECT provision_account_console(id, tenant_id) FROM realms;
