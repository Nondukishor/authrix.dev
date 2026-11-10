-- Preset social connections. OIDC presets (Google, Microsoft, Apple, LinkedIn) keep protocol
-- 'oidc' with validated discovery; GitHub and Facebook are plain OAuth 2.0 with pinned endpoints.
ALTER TABLE external_identity_providers DROP CONSTRAINT external_identity_providers_protocol_check;
ALTER TABLE external_identity_providers ADD CONSTRAINT external_identity_providers_protocol_check
  CHECK (protocol IN ('oidc','saml','ldap','kerberos','oauth2'));
ALTER TABLE external_identity_providers ADD CONSTRAINT external_identity_providers_preset_check CHECK (
  (configuration->>'preset' IS NULL AND protocol <> 'oauth2')
  OR (configuration->>'preset' IN ('google','microsoft','apple','linkedin') AND protocol = 'oidc')
  OR (configuration->>'preset' IN ('github','facebook') AND protocol = 'oauth2')
);

ALTER TABLE federation_first_logins DROP CONSTRAINT federation_first_logins_protocol_check;
ALTER TABLE federation_first_logins ADD CONSTRAINT federation_first_logins_protocol_check
  CHECK (protocol IN ('oidc','saml','oauth2'));
