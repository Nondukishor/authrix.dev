-- KC-TOKEN-EXCHANGE: opt-in impersonation flag on per-client token exchange permissions (deny by default).
ALTER TABLE oauth_exchange_permissions
  ADD COLUMN IF NOT EXISTS allow_impersonation boolean NOT NULL DEFAULT false;
