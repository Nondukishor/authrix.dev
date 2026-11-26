-- rolling-safe
-- KC-INSTAGRAM-BROKER: allow deprecated 'instagram' OAuth 2.0 social preset.
ALTER TABLE external_identity_providers DROP CONSTRAINT IF EXISTS external_identity_providers_preset_check;
ALTER TABLE external_identity_providers ADD CONSTRAINT external_identity_providers_preset_check CHECK (
  (configuration->>'preset' IS NULL AND protocol <> 'oauth2')
  OR (configuration->>'preset' IN ('google','microsoft','apple','linkedin') AND protocol = 'oidc')
  OR (configuration->>'preset' IN ('github','facebook','instagram') AND protocol = 'oauth2')
);
