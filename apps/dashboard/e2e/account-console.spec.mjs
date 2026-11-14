// KC-ACCOUNT-V3: Account Console v3 pages use only the Account REST API with a PKCE bearer token.
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createHash } from 'node:crypto';

const realm = '11111111-2222-4333-8444-555555555555';
const base = `/realms/${realm}/account`;
const TOKEN = 'a'.repeat(96);

const profile = {
  id: 'user-1',
  username: 'jordan',
  email: 'jordan@example.test',
  emailVerified: true,
  firstName: 'Jordan',
  lastName: 'Lee',
  userProfileMetadata: {
    attributes: [
      { name: 'username', displayName: '${username}', required: true, readOnly: true },
      { name: 'email', displayName: '${email}', required: true, readOnly: false },
      { name: 'firstName', displayName: '${firstName}', required: true, readOnly: false },
      { name: 'lastName', displayName: '${lastName}', required: true, readOnly: false },
    ],
  },
};
const credentials = [
  { type: 'password', category: 'basic-authentication', displayName: 'Password', helptext: 'Sign in by entering your password.', removeable: false,
    userCredentialMetadatas: [{ credential: { id: 'pw-1', type: 'password', createdDate: 1767225600000, credentialData: '{}' } }] },
  { type: 'otp', category: 'two-factor', displayName: 'Authenticator application', helptext: 'Enter a verification code from an authenticator application.', removeable: true,
    userCredentialMetadatas: [{ credential: { id: 'otp-1', type: 'otp', createdDate: 1767225600000, credentialData: '{}' } }] },
  { type: 'webauthn-passwordless', category: 'passwordless', displayName: 'Passkey', removeable: true, userCredentialMetadatas: [] },
];
const devices = [
  { os: 'Mac OS X', osVersion: '10.15', device: 'Other', mobile: false, current: true, lastAccess: 1767225600,
    sessions: [
      { id: 'sess-current', ipAddress: '203.0.113.5', started: 1767225600, lastAccess: 1767225600, expires: 1767830400, browser: 'Chrome/120.0', current: true, clients: [{ clientId: 'account-console' }] },
      { id: 'sess-other', ipAddress: '203.0.113.9', started: 1767139200, lastAccess: 1767139200, expires: 1767744000, browser: 'Firefox/121.0', current: false, clients: [] },
    ] },
];
const linked = [
  { connected: true, social: false, providerAlias: 'partner', providerName: 'oidc', displayName: 'Partner SSO', linkedUsername: 'jordan@partner' },
  { connected: false, social: true, providerAlias: 'github', providerName: 'oidc', displayName: 'GitHub' },
];
const applications = [
  { clientId: 'account-console', userConsentRequired: false, inUse: true, offlineAccess: false },
  { clientId: 'reports', clientName: 'Reports', userConsentRequired: true, inUse: false, offlineAccess: false,
    consent: { createdDate: 1767225600000, lastUpdatedDate: 1767225600000, grantedScopes: [{ id: 's1', name: 'profile', displayText: 'profile' }] } },
];

/** Mocks the authorization server and the Account REST API, and records every API call. */
async function mockServer(page, { state: forceState, profileStatus } = {}) {
  const calls = [];
  const oidc = {};
  await page.route('**/realms/*/protocol/openid-connect/auth?*', (route) => {
    const url = new URL(route.request().url());
    oidc.authorize = Object.fromEntries(url.searchParams);
    const target = new URL(oidc.authorize.redirect_uri);
    target.searchParams.set('code', 'one-time-code');
    target.searchParams.set('state', forceState ?? oidc.authorize.state);
    return route.fulfill({ status: 302, headers: { Location: target.toString() } });
  });
  await page.route('**/api-backend/realms/*/protocol/openid-connect/token', (route) => {
    oidc.token = Object.fromEntries(new URLSearchParams(route.request().postData() ?? ''));
    return route.fulfill({ json: { access_token: TOKEN, token_type: 'Bearer', expires_in: 900, scope: 'account openid' } });
  });
  await page.route('**/api-backend/realms/*/account**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.slice(`/api-backend${base}`.length) || '/';
    const headers = await request.allHeaders();
    calls.push({ method: request.method(), path: path + url.search, auth: headers.authorization, cookie: headers.cookie, body: request.postData() });
    if (headers.authorization !== `Bearer ${TOKEN}`) return route.fulfill({ status: 401, json: { error: 'HTTP 401 Unauthorized' } });
    const key = `${request.method()} ${path}${url.search}`;
    if (key === 'GET /') return route.fulfill(profileStatus ? { status: profileStatus, json: {} } : { json: profile });
    if (key === 'POST /') {
      const body = JSON.parse(request.postData());
      if (body.email === 'not-an-email') {
        return route.fulfill({ status: 400, json: { field: 'email', errorMessage: 'error-invalid-email', params: [], errors: [{ field: 'email', errorMessage: 'error-invalid-email', params: [] }] } });
      }
      return route.fulfill({ status: 204 });
    }
    const json = {
      'GET /credentials': credentials,
      'GET /sessions/devices': devices,
      'GET /linked-accounts': linked,
      'GET /applications': applications,
    }[key];
    if (json) return route.fulfill({ json });
    if (request.method() === 'DELETE') return route.fulfill({ status: 204 });
    return route.fulfill({ status: 404, json: { error: 'not found' } });
  });
  // Nothing may fall back to the cookie-based console API.
  await page.route('**/account-api**', (route) => {
    calls.push({ method: route.request().method(), path: 'FORBIDDEN ' + route.request().url() });
    return route.fulfill({ status: 500 });
  });
  return { calls, oidc };
}

async function axe(page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

test('signs in with PKCE for account-console and loads personal info from the Account REST API', async ({ page }) => {
  const { calls, oidc } = await mockServer(page);
  await page.goto(`${base}/personal-info`);
  await expect(page.getByRole('heading', { level: 1, name: 'Personal info' })).toBeVisible();
  await expect(page.getByLabel('Email')).toHaveValue(profile.email);
  await expect(page.getByLabel('Username')).toBeDisabled();
  await expect(page).toHaveURL(new RegExp(`${base}/personal-info$`));

  const origin = new URL(page.url()).origin;
  expect(oidc.authorize).toMatchObject({
    client_id: 'account-console',
    response_type: 'code',
    scope: 'openid account',
    code_challenge_method: 'S256',
    redirect_uri: `${origin}${base}/`,
  });
  expect(oidc.token).toMatchObject({ grant_type: 'authorization_code', client_id: 'account-console', code: 'one-time-code', redirect_uri: `${origin}${base}/` });
  const challenge = createHash('sha256').update(oidc.token.code_verifier).digest('base64url');
  expect(challenge).toBe(oidc.authorize.code_challenge);
  // The one-time code never stays in the address bar, and the PKCE secret is gone.
  expect(page.url()).not.toContain('code=');
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
  await axe(page);

  await page.getByLabel('First name').fill('Jo');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('main').getByRole('status')).toHaveText('Your account has been updated.');
  const update = calls.find((c) => c.method === 'POST');
  expect(JSON.parse(update.body)).toMatchObject({ username: 'jordan', email: profile.email, firstName: 'Jo', lastName: 'Lee' });

  await page.getByLabel('Email').fill('not-an-email');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('error-invalid-email').first()).toBeVisible();
  await expect(page.getByLabel('Email')).toHaveAttribute('aria-invalid', 'true');

  expect(calls.every((c) => c.auth === `Bearer ${TOKEN}` && !c.cookie), JSON.stringify(calls)).toBe(true);
});

test('every console page reads and changes the account only through the Account REST API', async ({ page }) => {
  const { calls } = await mockServer(page);
  await page.goto(`${base}/`);
  await expect(page.getByLabel('Email')).toHaveValue(profile.email);
  const nav = page.getByRole('navigation', { name: 'Account Console' });

  await nav.getByRole('link', { name: 'Signing in' }).click();
  await expect(page).toHaveURL(new RegExp(`${base}/account-security/signing-in$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Signing in' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Signing in' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Two-factor authentication' })).toBeVisible();
  // The password cannot be removed; the authenticator can.
  await expect(page.getByRole('button', { name: 'Remove Password' })).toHaveCount(0);
  await axe(page);
  await page.getByRole('button', { name: 'Remove Authenticator application' }).click();
  await expect(page.getByRole('main').getByRole('status')).toHaveText('The credential has been removed.');

  await nav.getByRole('link', { name: 'Device activity' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Device activity' })).toBeVisible();
  await expect(page.getByText('Current session')).toBeVisible();
  await axe(page);
  await page.getByRole('button', { name: 'Sign out Mac OS X Firefox/121.0' }).click();
  await expect(page.getByRole('main').getByRole('status')).toHaveText('The session has been signed out.');
  await page.getByRole('button', { name: 'Sign out all other sessions' }).click();
  await expect(page.getByRole('main').getByRole('status')).toHaveText('Signed out of all other sessions.');

  await nav.getByRole('link', { name: 'Linked accounts' }).click();
  await expect(page.getByRole('region', { name: 'Linked login providers', exact: true })).toBeVisible();
  await expect(page.getByText('jordan@partner')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Unlinked login providers' })).toContainText('GitHub');
  await axe(page);
  await page.getByRole('button', { name: 'Unlink account Partner SSO' }).click();
  await expect(page.getByRole('main').getByRole('status')).toHaveText('The account has been unlinked.');

  await nav.getByRole('link', { name: 'Applications' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Applications' })).toBeVisible();
  await expect(page.getByText('account-console (this console)')).toBeVisible();
  // Only applications with a consent can lose access; the console itself has none.
  await expect(page.getByRole('button', { name: /Remove access/ })).toHaveCount(1);
  await axe(page);
  await page.getByRole('button', { name: 'Remove access Reports' }).click();
  await expect(page.getByRole('main').getByRole('status')).toHaveText('Access has been removed.');

  // Back and forward keep working without another sign-in.
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Linked accounts' })).toBeVisible();

  const writes = calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`);
  expect(writes).toEqual([
    'DELETE /credentials/otp-1',
    'DELETE /sessions/sess-other',
    'DELETE /sessions?current=false',
    'DELETE /linked-accounts/partner',
    'DELETE /applications/reports/consent',
  ]);
  expect(calls.every((c) => c.auth === `Bearer ${TOKEN}` && !c.cookie), JSON.stringify(calls)).toBe(true);
});

test('a sign-in response with the wrong state is refused before any token request', async ({ page }) => {
  const { calls, oidc } = await mockServer(page, { state: 'forged' });
  await page.goto(`${base}/applications`);
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('The sign-in response did not match this browser. Try again.');
  expect(oidc.token).toBeUndefined();
  expect(calls).toEqual([]);
});

test('a callback without a pending sign-in is refused', async ({ page }) => {
  const { oidc } = await mockServer(page);
  await page.goto(`${base}/?code=stolen&state=whatever`);
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('The sign-in response did not match this browser. Try again.');
  expect(oidc.token).toBeUndefined();
  expect(page.url()).not.toContain('stolen');
});

test('account console stays usable at a narrow viewport', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await mockServer(page);
  await page.goto(`${base}/account-security/device-activity`);
  await expect(page.getByRole('heading', { level: 1, name: 'Device activity' })).toBeVisible();
  await expect(page.getByText('Current session')).toBeVisible();
  const [scroll, client] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  expect(scroll).toBeLessThanOrEqual(client);
  await axe(page);
});
