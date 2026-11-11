// ADMIN-01 end-to-end: account and admin consoles in a real browser against a disposable API.
import { test, expect } from '@playwright/test';
import { createHmac } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';

const { acme, globex } = JSON.parse(readFileSync('target/console-fixture.json', 'utf8'));
const ORIGIN = process.env.CONSOLE_ORIGIN ?? 'http://localhost:8080';
const SHOTS = 'evidence/ADMIN-01/screenshots';
mkdirSync(SHOTS, { recursive: true });
test.describe.configure({ mode: 'serial' });

const consoleUrl = (realm, kind) => `/realms/${realm}/console/${kind}`;
const adminApi = (realm = acme.realm) => `/realms/${realm}/admin-api`;
const userPath = (org, user) => `${adminApi()}/orgs/${acme.orgs[org]}/users/${acme.users[user].id}`;

async function signIn(browser, realm, kind, username, password) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(consoleUrl(realm, kind));
  await expect(page).toHaveURL(/\/browser\/login\?return_to=/);
  await page.fill('input[name=username]', username);
  await page.fill('input[name=password]', password);
  await page.click('form[action="/browser/login"] button[type=submit]');
  return { context, page };
}
async function openConsole(browser, kind, username, { tenant = acme, realm = tenant.realm } = {}) {
  const s = await signIn(browser, realm, kind, username, tenant.users[username].password);
  await expect(s.page).toHaveURL(new RegExp(`${consoleUrl(realm, kind)}$`));
  return s;
}
// JSON call carrying the browser context's session cookie; Origin is explicit.
async function api(context, method, path, body, origin = ORIGIN) {
  const headers = origin ? { Origin: origin } : {};
  const res = await context.request.fetch(path, { method, headers, data: body, maxRedirects: 0 });
  return { status: res.status(), text: await res.text() };
}
async function bearer(tenant, username) {
  const res = await fetch(`${ORIGIN}/v1/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tenant_id: tenant.id, username, password: tenant.users[username].password }),
  });
  expect(res.status).toBe(200);
  return (await res.json()).access_token;
}
async function bearerWorks(token) {
  return (await fetch(`${ORIGIN}/v1/me`, { headers: { Authorization: `Bearer ${token}` } })).status === 200;
}
function totp(secretBase32, offset = 0) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of secretBase32) bits += alphabet.indexOf(c).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + offset));
  const mac = createHmac('sha1', key).update(counter).digest();
  const o = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
async function pick(page, username) {
  await page.evaluate(() => document.getElementById('user-detail')?.remove());
  await page.locator(`#users button[data-user=${username}]`).click();
  await expect(page.locator('#user-detail')).toHaveAttribute('aria-label', `User ${username}`);
}
async function sessionCookie(context) {
  return (await context.cookies()).find((c) => c.name === 'identity_session')?.value;
}

test('the bootstrap admin token opens no tenant view', async ({ request }) => {
  const token = { Authorization: `Bearer ${process.env.ADMIN_API_TOKEN}` };
  for (const path of [
    `${adminApi()}/scopes`,
    `${adminApi()}/orgs/${acme.orgs.Acme}/users`,
    `/realms/${acme.realm}/account-api`,
  ]) {
    const res = await request.get(path, { headers: token });
    expect(res.status(), path).toBe(401);
    expect(await res.text()).toBe('console APIs accept only browser sessions');
  }
  const write = await request.put(`${userPath('Platform', 'fred')}/enabled`,
    { headers: { ...token, Origin: ORIGIN }, data: { enabled: false } });
  expect(write.status()).toBe(401);
  const page = await request.get(consoleUrl(acme.realm, 'admin'), { headers: token, maxRedirects: 0 });
  expect(page.status()).toBe(303);
  expect(page.headers().location).toContain('/browser/login?return_to=');
  expect((await request.get(`${adminApi()}/scopes`)).status()).toBe(401);
});

test('console pages and APIs send strict security headers', async ({ browser }) => {
  const { context, page } = await openConsole(browser, 'account', 'fred');
  const res = await page.request.get(consoleUrl(acme.realm, 'account'));
  const csp = res.headers()['content-security-policy'];
  expect(csp).toContain("script-src 'self'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(res.headers()['x-frame-options']).toBe('DENY');
  expect(res.headers()['cache-control']).toBe('no-store');
  const json = await page.request.get(`/realms/${acme.realm}/account-api`);
  expect(json.headers()['cache-control']).toBe('no-store');
  expect(json.headers()['x-content-type-options']).toBe('nosniff');
  await context.close();
});

test('login bootstrap config is limited to enabled realms and safe return paths', async ({ request }) => {
  const url = `/browser/login-config?${new URLSearchParams({
    return_to: consoleUrl(acme.realm, 'account'),
  })}`;
  const response = await request.get(url);
  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toBe('no-store');
  const config = await response.json();
  expect(config.tenant_id).toBe(acme.id);
  expect(typeof config.signup_enabled).toBe('boolean');
  expect(typeof config.password_reset_allowed).toBe('boolean');

  const invalid = await request.get(`/browser/login-config?${new URLSearchParams({
    return_to: 'https://attacker.example/',
  })}`);
  expect(invalid.status()).toBe(400);
});

test('account console: profile, password and sessions', async ({ browser }) => {
  const { context, page } = await openConsole(browser, 'account', 'carol');
  await expect(page.getByRole('heading', { name: 'Profile' })).toBeVisible();
  await expect(page.locator('input[name=username]')).toHaveValue('carol');
  await page.fill('input[name=first_name]', 'Carol');
  await page.fill('input[name=last_name]', 'Nguyen <script>');
  await page.fill('input[name=email]', 'carol@example.test');
  await page.click('#profile button[type=submit]');
  await expect(page.getByRole('status')).toHaveText('Profile saved');
  await expect(page.locator('#profile .tag')).toHaveText('Not verified');
  await expect(page.locator('input[name=last_name]')).toHaveValue('Nguyen <script>');
  await page.screenshot({ path: `${SHOTS}/account-console.png`, fullPage: true });

  // A second session appears in the list and can be signed out from here.
  const other = await bearer(acme, 'carol');
  await page.reload();
  await expect(page.locator('#sessions tbody tr')).toHaveCount(2);
  await page.locator('#sessions tbody tr', { hasNot: page.locator('.tag') }).getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('status')).toHaveText('Session signed out');
  expect(await bearerWorks(other)).toBe(false);

  // Wrong current password is refused without signing the user out.
  await page.fill('input[name=current]', 'not-the-password');
  await page.fill('input[name=new]', 'a-brand-new-passphrase');
  await page.fill('input[name=confirm]', 'a-brand-new-passphrase');
  await page.click('#password button[type=submit]');
  await expect(page.getByRole('alert')).toHaveText('current password is incorrect');
  const third = await bearer(acme, 'carol');
  await page.fill('input[name=current]', acme.users.carol.password);
  await page.fill('input[name=new]', 'a-brand-new-passphrase');
  await page.fill('input[name=confirm]', 'a-brand-new-passphrase');
  await page.click('#password button[type=submit]');
  await expect(page.getByRole('status')).toHaveText('Password changed. Your other sessions were signed out.');
  expect(await bearerWorks(third)).toBe(false);
  acme.users.carol.password = 'a-brand-new-passphrase';
  expect((await api(context, 'GET', `/realms/${acme.realm}/account-api`)).status).toBe(200);
  await context.close();
});

test('org admin manages users across the whole N-level subtree', async ({ browser }) => {
  const { context, page } = await openConsole(browser, 'admin', 'alice');
  const tree = page.locator('#org-tree button');
  await expect(tree).toHaveText(['Acme', 'Engineering', 'Platform', 'Identity team', 'Sales']);
  const depths = await tree.evaluateAll((els) => els.map((e) => e.style.getPropertyValue('--depth')));
  expect(depths).toEqual(['0', '1', '2', '3', '1']);
  await expect(page.locator('#users button[data-user]')).toHaveText(['alice', 'carol', 'dave', 'erin', 'fred', 'ivy', 'sam', 'tom']);
  await page.screenshot({ path: `${SHOTS}/admin-console-org-admin.png`, fullPage: true });

  await page.getByRole('button', { name: 'Identity team' }).click();
  await expect(page.locator('#users button[data-user]')).toHaveText(['ivy']);
  await page.getByRole('button', { name: 'Acme' }).click();

  // Disable dave: his existing sessions end at once; enabling restores sign-in.
  const daveToken = await bearer(acme, 'dave');
  await pick(page, 'dave');
  await page.click('#toggle-enabled');
  await expect(page.getByRole('status')).toHaveText('dave is disabled and signed out');
  await expect(page.locator('#users tr.selected .tag.off')).toHaveText('Disabled');
  expect(await bearerWorks(daveToken)).toBe(false);
  await page.click('#toggle-enabled');
  await expect(page.getByRole('status')).toHaveText('dave is enabled');
  expect(await bearerWorks(await bearer(acme, 'dave'))).toBe(true);

  // Sign out everywhere.
  const ivyToken = await bearer(acme, 'ivy');
  await pick(page, 'ivy');
  await page.click('#end-sessions');
  await expect(page.getByRole('status')).toHaveText('ivy is signed out everywhere');
  await expect(page.locator('#session-count')).toHaveText('0');
  expect(await bearerWorks(ivyToken)).toBe(false);

  // Grant and revoke a role through the delegated-assignment rules.
  await pick(page, 'fred');
  await page.screenshot({ path: `${SHOTS}/admin-console-user-detail.png`, fullPage: true });
  await page.selectOption('#grant-role select[name=role]', { label: 'viewer' });
  await page.selectOption('#grant-role select[name=scope]', 'subtree');
  await page.click('#grant-role button[type=submit]');
  await expect(page.getByRole('status')).toHaveText('Role granted');
  await expect(page.locator('#assignments tr')).toHaveCount(1);
  await expect(page.locator('#assignments td').first()).toHaveText('viewer');
  await page.locator('#assignments').getByRole('button', { name: 'Revoke' }).click();
  await expect(page.getByRole('status')).toHaveText('Role revoked');
  await expect(page.locator('#assignments')).toHaveCount(0);

  // Cannot manage yourself from the admin console.
  const self = await api(context, 'PUT', `${userPath('Acme', 'alice')}/enabled`, { enabled: false });
  expect(self.status).toBe(403);
  await context.close();
});

test('a local delegated admin is confined to their own organization', async ({ browser }) => {
  const { context, page } = await openConsole(browser, 'admin', 'tom');
  await expect(page.locator('#org-tree button')).toHaveText(['Platform']);
  await expect(page.locator('#users button[data-user]')).toHaveText(['carol', 'erin', 'fred', 'tom']);
  await page.screenshot({ path: `${SHOTS}/admin-console-local-admin.png`, fullPage: true });

  // Read access stops at the organization: no parent, no sibling, no child (local grant).
  for (const org of ['Acme', 'Engineering', 'Sales', 'Identity team']) {
    const r = await api(context, 'GET', `${adminApi()}/orgs/${acme.orgs[org]}/users`);
    expect(r.status, org).toBe(403);
  }
  expect((await api(context, 'GET', userPath('Platform', 'ivy'))).status).toBe(404);
  expect((await api(context, 'GET', userPath('Platform', 'dave'))).status).toBe(404);

  // Management needs the target entirely inside reach and outranked.
  const carol = await api(context, 'PUT', `${userPath('Platform', 'carol')}/enabled`, { enabled: false });
  expect(carol).toEqual({ status: 403, text: 'this user holds permissions you do not' });
  const erin = await api(context, 'PUT', `${userPath('Platform', 'erin')}/enabled`, { enabled: false });
  expect(erin).toEqual({ status: 403, text: 'this user belongs to or holds roles in organizations outside your reach' });
  // No admin:sessions:manage, so no session termination either.
  expect((await api(context, 'DELETE', `${userPath('Platform', 'fred')}/sessions`)).status).toBe(403);

  // Fred is fully inside reach and holds nothing tom lacks.
  await pick(page, 'fred');
  await expect(page.locator('#end-sessions')).toHaveCount(0);
  await page.click('#toggle-enabled');
  await expect(page.getByRole('status')).toHaveText('fred is disabled and signed out');
  await page.click('#toggle-enabled');
  await expect(page.getByRole('status')).toHaveText('fred is enabled');

  // Only roles whose every permission tom holds are offered, and only locally.
  const roles = JSON.parse((await api(context, 'GET', `${adminApi()}/orgs/${acme.orgs.Platform}/roles`)).text);
  expect(roles.map((r) => [r.name, r.subtree_allowed])).toEqual([['helper', false], ['team-admin', false]]);
  const grant = (role, scope) => api(context, 'POST', `${adminApi()}/role-assignments`, {
    user_id: acme.users.fred.id, role_id: acme.roles[role], organization_id: acme.orgs.Platform, scope,
  });
  expect((await grant('org-admin', 'local')).status).toBe(403);
  expect((await grant('helper', 'subtree')).status).toBe(403);
  const ok = await grant('helper', 'local');
  expect(ok.status).toBe(201);
  // Revoking alice's root grant is outside tom's power.
  const detail = JSON.parse((await api(context, 'GET', userPath('Platform', 'fred'))).text);
  expect(detail.assignments.map((a) => a.role)).toEqual(['helper']);
  expect((await api(context, 'DELETE', `${adminApi()}/role-assignments/${detail.assignments[0].id}`)).status).toBe(204);

  // Required action set by an admin is enforced on fred's next console visit.
  await pick(page, 'fred');
  await page.selectOption('#require-action select[name=action]', 'TERMS_AND_CONDITIONS');
  await page.click('#require-action button[type=submit]');
  await expect(page.getByRole('status')).toHaveText('fred must accept terms at next sign-in');
  await expect(page.locator('#pending-actions .tag')).toHaveText('Accept terms');
  await context.close();

  const fred = await signIn(browser, acme.realm, 'account', 'fred', acme.users.fred.password);
  await expect(fred.page).toHaveURL(/\/browser\/required-actions\?return_to=/);
  const blocked = await api(fred.context, 'GET', `/realms/${acme.realm}/account-api`);
  expect(blocked).toEqual({ status: 403, text: 'interaction_required' });
  await fred.page.getByRole('button', { name: 'Accept' }).click();
  await expect(fred.page).toHaveURL(new RegExp(`${consoleUrl(acme.realm, 'account')}$`));
  await expect(fred.page.getByRole('heading', { name: 'Profile' })).toBeVisible();
  await fred.context.close();
});

test('a user without an admin role sees nothing to administer', async ({ browser }) => {
  const { context, page } = await openConsole(browser, 'admin', 'carol');
  await expect(page.locator('#no-scope h2')).toHaveText('Nothing to administer');
  expect(JSON.parse((await api(context, 'GET', `${adminApi()}/scopes`)).text)).toEqual([]);
  expect((await api(context, 'GET', `${adminApi()}/orgs/${acme.orgs.Platform}/users`)).status).toBe(403);
  expect((await api(context, 'PUT', `${userPath('Platform', 'fred')}/enabled`, { enabled: false })).status).toBe(403);
  await context.close();
});

test('tenants are isolated: another tenant admin gets nothing', async ({ browser }) => {
  const { context, page } = await openConsole(browser, 'admin', 'bob', { tenant: globex });
  await expect(page.locator('#org-tree button')).toHaveText(['Globex']);
  await expect(page.locator('#users button[data-user]')).toHaveText(['bob']);
  // Bob's session against Acme's realm, and Acme's organizations through Bob's realm.
  expect((await api(context, 'GET', `${adminApi()}/scopes`)).status).toBe(403);
  expect((await api(context, 'GET', `${adminApi(globex.realm)}/orgs/${acme.orgs.Acme}/users`)).status).toBe(403);
  expect((await api(context, 'GET', `${adminApi(globex.realm)}/orgs/${acme.orgs.Acme}/organizations`)).status).toBe(403);
  const cross = await api(context, 'PUT', `${adminApi(globex.realm)}/orgs/${globex.orgs.Globex}/users/${acme.users.fred.id}/enabled`, { enabled: false });
  expect(cross.status).toBe(404);
  const assign = await api(context, 'POST', `${adminApi(globex.realm)}/role-assignments`, {
    user_id: acme.users.fred.id, role_id: globex.roles['org-admin'], organization_id: globex.orgs.Globex, scope: 'local',
  });
  expect(assign.status).toBe(403);
  // Visiting Acme's console asks for a fresh sign-in to that realm.
  await page.goto(consoleUrl(acme.realm, 'admin'));
  await expect(page).toHaveURL(/\/browser\/login\?return_to=/);
  await context.close();
});

test('state-changing console calls require the console origin', async ({ browser }) => {
  const { context } = await openConsole(browser, 'admin', 'alice');
  const target = `${userPath('Acme', 'fred')}/enabled`;
  expect((await api(context, 'PUT', target, { enabled: false }, null)).status).toBe(403);
  expect((await api(context, 'PUT', target, { enabled: false }, 'http://evil.test')).status).toBe(403);
  expect((await api(context, 'PUT', `/realms/${acme.realm}/account-api/profile`, { first_name: 'x' }, 'http://evil.test')).status).toBe(403);
  // Logout without the origin is refused as well.
  expect((await api(context, 'POST', '/browser/logout', undefined, 'http://evil.test')).status).toBe(403);
  const detail = JSON.parse((await api(context, 'GET', userPath('Acme', 'fred'))).text);
  expect(detail.enabled).toBe(true);
  await context.close();
});

test('sign out returns to the console login', async ({ browser }) => {
  const { context, page } = await openConsole(browser, 'account', 'dave');
  const before = await sessionCookie(context);
  await page.getByRole('button', { name: 'Sign out' }).first().click();
  await expect(page).toHaveURL(/\/browser\/login\?return_to=%2Frealms%2F/);
  const reuse = await context.request.get(`/realms/${acme.realm}/account-api`, {
    headers: { Cookie: `identity_session=${before}` },
  });
  expect(reuse.status()).toBe(401);
  await context.close();
});

test('self-service authenticator setup, then step-up retires the old session', async ({ browser }) => {
  // The strict realm requires an authenticator; stella (an account of that realm) has none yet.
  const { context, page } = await signIn(browser, acme.strictRealm, 'account', 'stella', acme.users.stella.password);
  await expect(page).toHaveURL(/\/browser\/required-actions\?return_to=/);
  const lower = await sessionCookie(context);
  const secret = (await page.locator('code').first().textContent()).trim();
  await page.fill('input[name=code]', totp(secret));
  await page.click('button[type=submit]');
  // Enrollment alone does not raise assurance: the realm asks for a step-up.
  await expect(page).toHaveURL(/\/browser\/mfa$/);
  await page.fill('input[name=code]', totp(secret, 1));
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page).toHaveURL(new RegExp(`${consoleUrl(acme.strictRealm, 'account')}$`));
  await expect(page.locator('#two-factor .tag.ok')).toHaveText('On');
  const upgraded = await sessionCookie(context);
  expect(upgraded).not.toBe(lower);
  const stale = await context.request.get(`/realms/${acme.strictRealm}/account-api`, {
    headers: { Cookie: `identity_session=${lower}` },
  });
  expect(stale.status()).toBe(401);
  await context.close();
});
