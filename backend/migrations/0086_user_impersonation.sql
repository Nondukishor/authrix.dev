-- Administrator impersonation (Keycloak IMPERSONATION). A session started by impersonation
-- records who started it. Deleting the administrator ends the impersonated session.
ALTER TABLE user_sessions ADD COLUMN impersonator_id uuid,
  ADD CONSTRAINT user_sessions_impersonator_fk FOREIGN KEY (tenant_id, impersonator_id)
    REFERENCES users(tenant_id, id) ON DELETE CASCADE,
  ADD CONSTRAINT user_sessions_impersonator_not_self CHECK (impersonator_id IS NULL OR impersonator_id <> user_id);
CREATE INDEX user_sessions_impersonator_idx ON user_sessions(tenant_id, impersonator_id)
  WHERE impersonator_id IS NOT NULL;
