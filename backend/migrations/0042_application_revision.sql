ALTER TABLE oauth_clients ADD COLUMN buyer_revision integer NOT NULL DEFAULT 0
  CHECK (buyer_revision >= 0);
