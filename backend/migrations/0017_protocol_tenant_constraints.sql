-- Bind protocol objects to their realm, client/provider and tenant together.
-- Deliberately fail on inconsistent legacy data; never silently reassign identities.
ALTER TABLE realms ADD CONSTRAINT realms_tenant_id_id_unique UNIQUE (tenant_id,id);
ALTER TABLE oauth_clients ADD CONSTRAINT oauth_clients_realm_id_id_unique UNIQUE (realm_id,id);
ALTER TABLE external_identity_providers ADD CONSTRAINT providers_realm_id_id_unique UNIQUE (realm_id,id);

ALTER TABLE oauth_codes
 ADD CONSTRAINT oauth_codes_realm_tenant_fk FOREIGN KEY (tenant_id,realm_id) REFERENCES realms(tenant_id,id),
 ADD CONSTRAINT oauth_codes_client_realm_fk FOREIGN KEY (realm_id,client_pk) REFERENCES oauth_clients(realm_id,id);
ALTER TABLE oauth_tokens
 ADD CONSTRAINT oauth_tokens_realm_tenant_fk FOREIGN KEY (tenant_id,realm_id) REFERENCES realms(tenant_id,id),
 ADD CONSTRAINT oauth_tokens_client_realm_fk FOREIGN KEY (realm_id,client_pk) REFERENCES oauth_clients(realm_id,id);
ALTER TABLE oauth_consents
 ADD CONSTRAINT oauth_consents_realm_tenant_fk FOREIGN KEY (tenant_id,realm_id) REFERENCES realms(tenant_id,id) ON DELETE CASCADE,
 ADD CONSTRAINT oauth_consents_client_realm_fk FOREIGN KEY (realm_id,client_pk) REFERENCES oauth_clients(realm_id,id) ON DELETE CASCADE;
ALTER TABLE browser_csrf ADD CONSTRAINT browser_csrf_client_realm_fk
 FOREIGN KEY (realm_id,client_pk) REFERENCES oauth_clients(realm_id,id) ON DELETE CASCADE;
ALTER TABLE external_identity_links
 ADD CONSTRAINT external_links_realm_tenant_fk FOREIGN KEY (tenant_id,realm_id) REFERENCES realms(tenant_id,id) ON DELETE CASCADE,
 ADD CONSTRAINT external_links_provider_realm_fk FOREIGN KEY (realm_id,provider_id) REFERENCES external_identity_providers(realm_id,id) ON DELETE CASCADE;
ALTER TABLE federation_oidc_transactions ADD CONSTRAINT oidc_transactions_provider_realm_fk
 FOREIGN KEY (realm_id,provider_id) REFERENCES external_identity_providers(realm_id,id) ON DELETE CASCADE;
ALTER TABLE federation_saml_transactions ADD CONSTRAINT saml_transactions_provider_realm_fk
 FOREIGN KEY (realm_id,provider_id) REFERENCES external_identity_providers(realm_id,id) ON DELETE CASCADE;
ALTER TABLE federation_saml_logout_transactions ADD COLUMN tenant_id uuid;
UPDATE federation_saml_logout_transactions t SET tenant_id=r.tenant_id FROM realms r WHERE r.id=t.realm_id;
ALTER TABLE federation_saml_logout_transactions
 ALTER COLUMN tenant_id SET NOT NULL,
 ADD CONSTRAINT saml_logout_realm_tenant_fk FOREIGN KEY (tenant_id,realm_id) REFERENCES realms(tenant_id,id) ON DELETE CASCADE,
 ADD CONSTRAINT saml_logout_user_tenant_fk FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id) ON DELETE CASCADE,
 ADD CONSTRAINT saml_logout_provider_realm_fk FOREIGN KEY (realm_id,provider_id) REFERENCES external_identity_providers(realm_id,id) ON DELETE CASCADE;
ALTER TABLE webauthn_challenges
 ADD CONSTRAINT webauthn_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
 ADD CONSTRAINT webauthn_user_tenant_fk FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id) ON DELETE CASCADE,
 ADD CONSTRAINT webauthn_challenge_hash_length CHECK (octet_length(challenge_hash)=32);
ALTER TABLE login_throttle ADD CONSTRAINT login_throttle_tenant_fk
 FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;
