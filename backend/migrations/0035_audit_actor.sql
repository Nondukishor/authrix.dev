-- Actor attribution for new audit rows, and append-only enforcement for ordinary DML.
-- Existing rows are marked historical: they were stored before actor_kind existed.
-- The database owner can still disable these triggers. This is not an external tamper-evident sink.
ALTER TABLE audit_events ADD COLUMN actor_kind text;
UPDATE audit_events SET actor_kind = CASE WHEN actor_id IS NULL THEN 'historical' ELSE 'user' END;
ALTER TABLE audit_events ALTER COLUMN actor_kind SET NOT NULL;
ALTER TABLE audit_events ADD CONSTRAINT audit_actor_kind CHECK (actor_kind IN ('operator', 'user', 'historical'));
ALTER TABLE audit_events ADD CONSTRAINT audit_actor_shape CHECK (
    (actor_kind = 'operator' AND actor_id IS NULL)
    OR (actor_kind = 'user' AND actor_id IS NOT NULL)
    OR actor_kind = 'historical'
);

CREATE OR REPLACE FUNCTION reject_historical_audit_actor() RETURNS trigger AS $$
BEGIN
    IF NEW.actor_kind = 'historical' THEN
        RAISE EXCEPTION 'audit actor must be operator or user';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_events_actor_required
    BEFORE INSERT ON audit_events
    FOR EACH ROW EXECUTE FUNCTION reject_historical_audit_actor();

CREATE OR REPLACE FUNCTION reject_audit_mutation() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'audit_events are append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_events_no_update
    BEFORE UPDATE ON audit_events
    FOR EACH ROW EXECUTE FUNCTION reject_audit_mutation();
CREATE TRIGGER audit_events_no_delete
    BEFORE DELETE ON audit_events
    FOR EACH ROW EXECUTE FUNCTION reject_audit_mutation();
CREATE TRIGGER audit_events_no_truncate
    BEFORE TRUNCATE ON audit_events
    FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_mutation();
