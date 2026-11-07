-- OIDC Core requires RS256 support. Preserve Ed25519 public keys during transition.
ALTER TABLE realm_signing_keys ADD COLUMN algorithm text NOT NULL DEFAULT 'EdDSA'
 CHECK (algorithm IN ('EdDSA','RS256'));
ALTER TABLE realm_signing_keys DROP CONSTRAINT realm_signing_keys_public_key_check;
ALTER TABLE realm_signing_keys ADD CONSTRAINT signing_key_public_encoding CHECK
 ((algorithm='EdDSA' AND octet_length(public_key)=32) OR
  (algorithm='RS256' AND octet_length(public_key) BETWEEN 256 AND 2048));
