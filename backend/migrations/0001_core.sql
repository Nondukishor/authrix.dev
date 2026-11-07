-- Initial PostgreSQL schema proposal. NOT wired into the in-memory demo yet.
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE tenants (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug text NOT NULL UNIQUE);
CREATE TABLE realms (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), name text NOT NULL, enabled boolean NOT NULL DEFAULT true, UNIQUE(tenant_id,name));
CREATE TABLE users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), username text NOT NULL, enabled boolean NOT NULL DEFAULT true, UNIQUE(tenant_id,username), UNIQUE(tenant_id,id));
CREATE TABLE organizations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), parent_id uuid, name text NOT NULL CHECK(length(trim(name))>0), UNIQUE(tenant_id,id), FOREIGN KEY(tenant_id,parent_id) REFERENCES organizations(tenant_id,id) DEFERRABLE);
CREATE INDEX organizations_parent_idx ON organizations(tenant_id,parent_id);
CREATE TABLE memberships (tenant_id uuid NOT NULL REFERENCES tenants(id), organization_id uuid NOT NULL, user_id uuid NOT NULL, active boolean NOT NULL DEFAULT true, PRIMARY KEY(tenant_id,organization_id,user_id), FOREIGN KEY(tenant_id,organization_id) REFERENCES organizations(tenant_id,id), FOREIGN KEY(tenant_id,user_id) REFERENCES users(tenant_id,id));
CREATE TABLE roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), name text NOT NULL, UNIQUE(tenant_id,name), UNIQUE(tenant_id,id));
CREATE TABLE role_permissions (tenant_id uuid NOT NULL, role_id uuid NOT NULL, permission text NOT NULL, PRIMARY KEY(tenant_id,role_id,permission), FOREIGN KEY(tenant_id,role_id) REFERENCES roles(tenant_id,id));
CREATE TABLE role_assignments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, role_id uuid NOT NULL, user_id uuid NOT NULL, organization_id uuid NOT NULL, scope text NOT NULL CHECK (scope IN ('local','subtree')), FOREIGN KEY(tenant_id,role_id) REFERENCES roles(tenant_id,id), FOREIGN KEY(tenant_id,user_id) REFERENCES users(tenant_id,id), FOREIGN KEY(tenant_id,organization_id) REFERENCES organizations(tenant_id,id), UNIQUE(tenant_id,role_id,user_id,organization_id,scope));
CREATE TABLE oauth_clients (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), realm_id uuid NOT NULL REFERENCES realms(id), client_id text NOT NULL, enabled boolean NOT NULL DEFAULT true, redirect_uris jsonb NOT NULL DEFAULT '[]'::jsonb, UNIQUE(realm_id,client_id));
CREATE TABLE audit_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), actor_id uuid, action text NOT NULL, resource_id uuid, recorded_at timestamptz NOT NULL DEFAULT now(), details jsonb NOT NULL DEFAULT '{}'::jsonb);
CREATE INDEX audit_tenant_time_idx ON audit_events(tenant_id,recorded_at DESC);
-- WARNING: organization cycle prevention, delegated role restrictions and row-level security
-- must be enforced by application transaction logic and security policies before production.

-- Database guard against organization cycles and cross-tenant hierarchy changes.
-- Serializes hierarchy writes per tenant; advisory lock automatically released on commit.
CREATE OR REPLACE FUNCTION verify_organization_hierarchy() RETURNS trigger AS $$
DECLARE has_cycle boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.tenant_id::text, 173));
  IF NEW.parent_id IS NULL THEN RETURN NEW; END IF;
  IF NEW.parent_id=NEW.id THEN RAISE EXCEPTION 'organization cycle' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS (SELECT 1 FROM organizations WHERE id=NEW.parent_id AND tenant_id=NEW.tenant_id)
  THEN RAISE EXCEPTION 'invalid parent or tenant' USING ERRCODE='23514'; END IF;
  WITH RECURSIVE ancestors(id,parent_id,path) AS (
    SELECT o.id,o.parent_id,ARRAY[o.id] FROM organizations o WHERE o.id=NEW.parent_id AND o.tenant_id=NEW.tenant_id
    UNION ALL
    SELECT p.id,p.parent_id,a.path||p.id FROM organizations p JOIN ancestors a ON p.id=a.parent_id
    WHERE NOT p.id=ANY(a.path)
  ) SELECT EXISTS(SELECT 1 FROM ancestors WHERE id=NEW.id) INTO has_cycle;
  IF has_cycle THEN RAISE EXCEPTION 'organization cycle' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
CREATE TRIGGER organization_hierarchy_guard BEFORE INSERT OR UPDATE OF parent_id,tenant_id
ON organizations FOR EACH ROW EXECUTE FUNCTION verify_organization_hierarchy();

-- A tenant may not change the owning tenant of existing organizations.
CREATE OR REPLACE FUNCTION deny_organization_tenant_change() RETURNS trigger AS $$
BEGIN
 IF OLD.tenant_id <> NEW.tenant_id THEN RAISE EXCEPTION 'tenant cannot change' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END; $$ LANGUAGE plpgsql;
CREATE TRIGGER organization_tenant_immutable BEFORE UPDATE OF tenant_id ON organizations
FOR EACH ROW EXECUTE FUNCTION deny_organization_tenant_change();
