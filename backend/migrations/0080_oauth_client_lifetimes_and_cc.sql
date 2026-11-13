ALTER TABLE oauth_clients
    ADD COLUMN IF NOT EXISTS access_token_lifetime_seconds INTEGER NULL
        CHECK (access_token_lifetime_seconds IS NULL OR (access_token_lifetime_seconds >= 60 AND access_token_lifetime_seconds <= 86400)),
    ADD COLUMN IF NOT EXISTS refresh_token_idle_seconds INTEGER NULL
        CHECK (refresh_token_idle_seconds IS NULL OR (refresh_token_idle_seconds >= 60 AND refresh_token_idle_seconds <= 2592000)),
    ADD COLUMN IF NOT EXISTS refresh_token_absolute_seconds INTEGER NULL
        CHECK (refresh_token_absolute_seconds IS NULL OR (refresh_token_absolute_seconds >= 60 AND refresh_token_absolute_seconds <= 31536000)),
    ADD COLUMN IF NOT EXISTS refresh_token_leeway_seconds INTEGER NOT NULL DEFAULT 0
        CHECK (refresh_token_leeway_seconds >= 0 AND refresh_token_leeway_seconds <= 300),
    ADD COLUMN IF NOT EXISTS id_token_lifetime_seconds INTEGER NULL
        CHECK (id_token_lifetime_seconds IS NULL OR (id_token_lifetime_seconds >= 60 AND id_token_lifetime_seconds <= 86400)),
    ADD COLUMN IF NOT EXISTS client_credentials_enabled BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE oauth_tokens
    ALTER COLUMN user_id DROP NOT NULL,
    ADD COLUMN IF NOT EXISTS absolute_expires_at TIMESTAMPTZ NULL;
