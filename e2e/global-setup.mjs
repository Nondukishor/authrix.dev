// Builds a synthetic two-tenant fixture through the platform (bootstrap-token) API. Passwords
// are random per run and written only to target/, never printed.
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';

const API = process.env.API_URL ?? 'http://127.0.0.1:8080';
export const FIXTURE = 'target/console-fixture.json';

async function call(method, path, body, expected) {
  const res = await fetch(API + path, {
    method,
    headers: { Authorization: `Bearer ${process.env.ADMIN_API_TOKEN}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status !== expected) throw new Error(`${method} ${path}: expected ${expected}, got ${res.status}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function tenant(label) {
  const t = await call('POST', '/v1/tenants', { slug: `${label}-${randomBytes(6).toString('hex')}` }, 201);
  const realm = await call('POST', '/v1/realms', { tenant_id: t.id, name: 'main' }, 201);
  const out = { id: t.id, realm: realm.id, orgs: {}, roles: {}, users: {} };
  out.org = async (name, parent) => {
    out.orgs[name] = (await call('POST', '/v1/organizations', { tenant_id: t.id, parent_id: parent ? out.orgs[parent] : null, name }, 201)).id;
  };
  out.role = async (name, permissions) => {
    out.roles[name] = (await call('POST', '/v1/roles', { tenant_id: t.id, name, permissions }, 201)).id;
  };
  // Users are realm-bound (ENV-ISO-01); `realm` defaults to the tenant's first environment.
  out.user = async (username, orgs, grants = [], realm = undefined) => {
    const id = (await call('POST', '/v1/users', { tenant_id: t.id, username, realm_id: realm }, 201)).id;
    const password = randomBytes(18).toString('base64url');
    await call('POST', '/v1/credentials/password', { tenant_id: t.id, user_id: id, password }, 204);
    for (const org of orgs) {
      await call('POST', '/v1/memberships', { tenant_id: t.id, user_id: id, organization_id: out.orgs[org] }, 201);
    }
    for (const [role, org, scope] of grants) {
      await call('POST', '/v1/role-assignments', {
        tenant_id: t.id, user_id: id, role_id: out.roles[role], organization_id: out.orgs[org], scope,
      }, 201);
    }
    out.users[username] = { id, password };
  };
  return out;
}

export default async function globalSetup() {
  if (!process.env.ADMIN_API_TOKEN) throw new Error('ADMIN_API_TOKEN is required; run `npm test`');
  const acme = await tenant('acme');
  // Four levels: Acme > Engineering > Platform > Identity team, plus Sales beside Engineering.
  await acme.org('Acme');
  await acme.org('Engineering', 'Acme');
  await acme.org('Platform', 'Engineering');
  await acme.org('Identity team', 'Platform');
  await acme.org('Sales', 'Acme');
  await acme.role('org-admin', ['admin:users:read', 'admin:users:manage', 'admin:sessions:manage', 'admin:roles:assign', 'docs:read', 'docs:write']);
  await acme.role('team-admin', ['admin:users:read', 'admin:users:manage', 'admin:roles:assign']);
  await acme.role('viewer', ['docs:read']);
  await acme.role('helper', ['admin:users:read']);
  await acme.user('alice', ['Acme'], [['org-admin', 'Acme', 'subtree']]);
  await acme.user('tom', ['Platform'], [['team-admin', 'Platform', 'local']]);
  await acme.user('carol', ['Platform'], [['viewer', 'Platform', 'local']]);
  await acme.user('fred', ['Platform']);
  await acme.user('erin', ['Platform', 'Sales']);
  await acme.user('ivy', ['Identity team']);
  await acme.user('dave', ['Sales']);
  await acme.user('sam', ['Sales']);
  // A second realm of the same tenant that requires an authenticator for everyone. Its account
  // holder must live in that realm: accounts do not cross environments.
  const strict = await call('POST', '/v1/realms', { tenant_id: acme.id, name: 'strict' }, 201);
  await call('PUT', `/v1/realms/${strict.id}/authentication-policy`, { otp: 'required' }, 204);
  acme.strictRealm = strict.id;
  await acme.user('stella', [], [], strict.id);

  const globex = await tenant('globex');
  await globex.org('Globex');
  await globex.role('org-admin', ['admin:users:read', 'admin:users:manage', 'admin:sessions:manage', 'admin:roles:assign']);
  await globex.user('bob', ['Globex'], [['org-admin', 'Globex', 'subtree']]);

  mkdirSync('target', { recursive: true });
  writeFileSync(FIXTURE, JSON.stringify({ acme, globex }), { mode: 0o600 });
}
