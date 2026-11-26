-- KC-LOGIN-V1: allow deprecated legacy 'keycloak.v1' login theme layout alongside 'keycloak.v2' and 'split'.
ALTER TABLE login_themes DROP CONSTRAINT IF EXISTS login_themes_layout_check;
ALTER TABLE login_themes
  ADD CONSTRAINT login_themes_layout_check
  CHECK (layout IS NULL OR layout IN ('keycloak.v1', 'keycloak.v2', 'split'));
