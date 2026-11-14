// KC-ACCOUNT-V3 live check: the Account Console v3 in a real browser, through this dashboard,
// against a disposable identity API. Run by `scripts/runtime_regression.py --account-console`,
// which starts the database and API and sets the variables below. Passwords are random per run
// and never printed.
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { randomBytes } from 'node:crypto';

test.skip(!process.env.ACCOUNT_CONSOLE_LIVE, 'needs scripts/runtime_regression.py --account-console');
test.describe.configure({ mode: 'serial' });

const API = process.env.API_URL;
const ORIGIN = process.env.CONSOLE_ORIGIN;
const fixture = {};

async function admin(method, path, body, expected) {
  const res = await fetch(API + path, {
    method,
    headers: { Authorization: `Bearer ${process.env.ADMIN_API_TOKEN}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  expect(res.status, `${method} ${path}`).toBe(expected);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

test.beforeAll(async () => {
  const tenant = await admin('POST', '/v1/tenants', { slug: `acct-v3-${randomBytes(6).toString('hex')}` }, 201);
  const realm = await admin('POST', '/v1/realms', { tenant_id: tenant.id, name: 'main' }, 201);
  const user = await admin('POST', '/v1/users', { tenant_id: tenant.id, username: 'riley' }, 201);
  const password = randomBytes(18).toString('base64url');
  await admin('POST', '/v1/credentials/password', { tenant_id: tenant.id, user_id: user.id, password }, 204);
  await admin('PUT', `/v1/tenants/${tenant.id}/users/${user.id}/profile`, { email: 'riley@example.test', first_name: 'Riley', last_name: 'Stone' }, 204);
  Object.assign(fixture, { tenant: tenant.id, realm: realm.id, user: user.id, password });
});

const base = () => `/realms/${fixture.realm}/account`;

async function signIn(page, path) {
  const visited = [];
  page.on('framenavigated', (frame) => frame === page.mainFrame() && visited.push(frame.url()));
  await page.goto(path);
  await expect(page).toHaveURL(/\/login\?return_to=/);
  await page.fill('input[name=username]', 'riley');
  await page.fill('input[name=password]', fixture.password);
  await page.locator('form[action="/browser/login"] button[type=submit]').click();
  return visited;
}

test('a new realm gets the built-in account-console client and the console signs in without consent', async ({ page }) => {
  const visited = await signIn(page, `${base()}/personal-info`);
  await expect(page.getByLabel('Email')).toHaveValue('riley@example.test');
  await expect(page).toHaveURL(`${ORIGIN}${base()}/personal-info`);
  // Keycloak's account-console does not ask for consent; neither does this one.
  expect(visited.some((url) => url.includes('/browser/consent'))).toBe(false);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);

  await page.getByLabel('First name').fill('Rylee');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('main').getByRole('status')).toHaveText('Your account has been updated.');
  // A reload signs in again silently with the browser session and reads the saved value.
  await page.reload();
  await expect(page.getByLabel('First name')).toHaveValue('Rylee');

  const nav = page.getByRole('navigation', { name: 'Account Console' });
  await nav.getByRole('link', { name: 'Signing in' }).click();
  await expect(page.getByRole('heading', { name: 'Basic authentication' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Remove/ })).toHaveCount(0);

  await nav.getByRole('link', { name: 'Device activity' }).click();
  await expect(page.getByText('Current session')).toBeVisible();

  await nav.getByRole('link', { name: 'Linked accounts' }).click();
  await expect(page.getByRole('region', { name: 'Linked login providers', exact: true })).toContainText('None.');

  await nav.getByRole('link', { name: 'Applications' }).click();
  await expect(page.getByText('account-console (this console)')).toBeVisible();
  await expect(page.getByText(/In use · Internal application/)).toBeVisible();
});

test('the account-console client accepts only its own redirect URI on the browser origin', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, `${base()}/`);
  await expect(page.getByLabel('Email')).toBeVisible();
  const authorize = (redirect) =>
    context.request.get(`/realms/${fixture.realm}/protocol/openid-connect/auth?${new URLSearchParams({
      client_id: 'account-console', redirect_uri: redirect, response_type: 'code', scope: 'openid account',
      state: 'state-0123456789abcdef', nonce: 'n', code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', code_challenge_method: 'S256',
    })}`, { maxRedirects: 0 });
  const good = await authorize(`${ORIGIN}${base()}/`);
  expect(good.status(), await good.text()).toBe(303);
  expect(good.headers().location).toMatch(new RegExp(`^${ORIGIN}${base()}/\\?code=`));
  for (const evil of [`https://evil.example${base()}/`, `${base()}/`, `${ORIGIN}${base()}/x`, `${ORIGIN}/realms/${fixture.realm}/account`]) {
    const res = await authorize(evil);
    expect(res.status(), evil).toBe(400);
    expect(res.headers().location, evil).toBeUndefined();
  }
  await context.close();
});

test('the Account REST API still answers non-browser calls on the same path', async ({ request }) => {
  const res = await request.get(`${base()}/`, { headers: { Accept: 'application/json' } });
  expect(res.status()).toBe(401);
  expect(res.headers()['www-authenticate']).toMatch(/^Bearer/);
  const html = await request.get(`${base()}/`, { headers: { Accept: 'text/html', Authorization: 'Bearer x' } });
  expect(html.status()).toBe(401);
});
