-- KC-DYNAMIC-SCOPES. A client scope with a parameter pattern is dynamic: it is requested as
-- `<name>:<parameter>` and the parameter must fully match the pattern. The application validates
-- the pattern (anchored, size-limited regex) and allows dynamic scopes only as optional
-- assignments without protocol mappers. The name of a dynamic scope cannot contain ':'.
ALTER TABLE client_scopes
  ADD COLUMN parameter_pattern text,
  ADD CONSTRAINT client_scopes_dynamic_check CHECK (
    parameter_pattern IS NULL
    OR (length(parameter_pattern) BETWEEN 1 AND 200 AND position(':' IN name) = 0)
  );
