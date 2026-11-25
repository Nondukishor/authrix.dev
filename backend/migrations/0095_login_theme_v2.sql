-- Login theme v2 layout option (KC-LOGIN-V2). Nullable so existing packages without a layout
-- property export unchanged; NULL defaults at runtime to PatternFly 5 'keycloak.v2'.
ALTER TABLE login_themes
  ADD COLUMN layout text CHECK (layout IS NULL OR layout IN ('keycloak.v2', 'split'));
