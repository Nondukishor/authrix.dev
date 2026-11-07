-- SAML-01: bind SP-initiated SAML transactions to the initiating browser (login-CSRF protection).
-- In-flight transactions (5-minute TTL) predate the binding and cannot be completed safely.
DELETE FROM federation_saml_transactions;
ALTER TABLE federation_saml_transactions
  ADD COLUMN browser_binding bytea NOT NULL CHECK (octet_length(browser_binding) = 32);
