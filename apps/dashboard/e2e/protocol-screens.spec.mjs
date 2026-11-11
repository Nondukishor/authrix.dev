import { test, expect } from '@playwright/test';

// Interactive protocol screens are described by the identity API and drawn by Next.js with the
// shared Material UI theme. These tests mock the API data; the Python protocol suites and the
// live HTTPS consent test exercise the real endpoints.
const realm = '11111111-2222-4333-8444-555555555555';
const csrf = 'c'.repeat(64);

function screenRoute(page, path, body, { status = 200, onRequest } = {}) {
  let calls = 0;
  page.route(url => url.pathname === `/api-backend${path}`, route => {
    calls++;
    onRequest?.(route.request());
    return route.fulfill({
      status,
      contentType: typeof body === 'string' ? 'text/plain' : 'application/json',
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  });
  return () => calls;
}

test('consent screen renders API data with MUI controls and posts the CSRF decision natively', async ({ page }) => {
  let accept = '';
  const calls = screenRoute(page, '/browser/consent', {
    title: 'Authorize demo-app',
    blocks: [
      { kind: 'text', text: 'Requested scope: openid email' },
      {
        kind: 'form', action: '/browser/consent', method: 'post', hidden: [['csrf', csrf]], fields: [],
        buttons: [
          { label: 'Approve', name: 'decision', value: 'approve', primary: true, no_validate: false },
          { label: 'Deny', name: 'decision', value: 'deny', primary: false, no_validate: false },
        ],
      },
    ],
  }, { onRequest: request => { accept = request.headers().accept; } });
  let posted = null;
  await page.route(url => url.pathname === '/browser/consent', route => {
    if (route.request().method() !== 'POST') return route.fallback();
    posted = new URLSearchParams(route.request().postData());
    return route.fulfill({ status: 303, headers: { Location: '/browser/complete?result=signed_out' } });
  });

  await page.goto(`/browser/consent?return_to=${encodeURIComponent(`/realms/${realm}/protocol/openid-connect/auth?client_id=demo-app`)}`);
  await expect(page.getByRole('heading', { name: 'Authorize demo-app' })).toBeVisible();
  await expect(page.getByText('Requested scope: openid email')).toBeVisible();
  expect(accept).toContain('application/json');
  await expect(page.locator('input[type="hidden"][name="csrf"]')).toHaveValue(csrf);
  const approve = page.getByRole('button', { name: 'Approve' });
  await expect(approve).toHaveClass(/MuiButton-contained/);
  await expect(page.getByRole('button', { name: 'Deny' })).toHaveClass(/MuiButton-outlined/);
  await approve.click();
  await expect(page).toHaveURL(/\/browser\/complete\?result=signed_out$/);
  expect(posted?.get('csrf')).toBe(csrf);
  expect(posted?.get('decision')).toBe('approve');
  // Loading a screen issues a single-use token; it must be requested exactly once.
  expect(calls()).toBe(1);
});

test('required-action screen shows TOTP setup fields and a validation-free cancel', async ({ page }) => {
  screenRoute(page, '/browser/required-actions', {
    title: 'Set up two-factor authentication',
    blocks: [
      { kind: 'text', text: 'Your account requires an authenticator app.' },
      { kind: 'code', label: 'Key', value: 'JBSWY3DPEHPK3PXP' },
      {
        kind: 'form', action: '/browser/required-actions', method: 'post',
        hidden: [['csrf', csrf], ['action', 'CONFIGURE_TOTP']],
        fields: [{ name: 'code', label: 'Code', kind: 'text', required: true, max_length: 6, pattern: '[0-9]{6}', autocomplete: 'one-time-code', input_mode: 'numeric' }],
        buttons: [
          { label: 'Verify', primary: true, no_validate: false },
          { label: 'Cancel setup', name: 'decision', value: 'cancel', primary: false, no_validate: true },
        ],
      },
    ],
  });
  await page.goto(`/browser/required-actions?return_to=${encodeURIComponent(`/realms/${realm}/console/account`)}`);
  await expect(page.getByRole('heading', { name: 'Set up two-factor authentication' })).toBeVisible();
  await expect(page.getByText('JBSWY3DPEHPK3PXP')).toBeVisible();
  const code = page.getByLabel('Code');
  await expect(code).toHaveAttribute('pattern', '[0-9]{6}');
  await expect(code).toHaveAttribute('inputmode', 'numeric');
  await expect(code).toHaveAttribute('required', '');
  await expect(page.getByRole('button', { name: 'Cancel setup' })).toHaveAttribute('formnovalidate', '');
  await expect(page.locator('input[type="hidden"][name="action"]')).toHaveValue('CONFIGURE_TOTP');
});

test('server navigation is followed only to same-origin paths', async ({ page }) => {
  let target = '/browser/complete?result=still_signed_in';
  await page.route(url => url.pathname === '/api-backend/browser/required-actions',
    route => route.fulfill({ json: { redirect: target } }));
  await page.goto('/browser/required-actions?return_to=%2Fdashboard');
  await expect(page).toHaveURL(/\/browser\/complete\?result=still_signed_in$/);
  await expect(page.getByRole('heading', { name: 'Still signed in' })).toBeVisible();

  for (const unsafe of ['//evil.example/x', '/\\evil.example', 'https://evil.example/']) {
    target = unsafe;
    await page.goto('/browser/required-actions?return_to=%2Fdashboard');
    await expect(page.getByRole('alert').filter({ hasText: /./ })).toHaveText('The server returned an unexpected redirect.');
    expect(new URL(page.url()).pathname).toBe('/browser/required-actions');
  }
});

test('API refusals fail closed with an error and no form', async ({ page }) => {
  screenRoute(page, '/browser/first-broker-login', 'external sign-in expired; start again', { status: 401 });
  await page.goto('/browser/first-broker-login');
  await expect(page.getByRole('heading', { name: 'This request cannot continue' })).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: /./ })).toHaveText('external sign-in expired; start again');
  await expect(page.locator('form')).toHaveCount(0);
});

test('device screen enters a code with GET and renders the approval for that code', async ({ page }) => {
  page.route(url => url.pathname === `/api-backend/realms/${realm}/device`, route => {
    const code = new URL(route.request().url()).searchParams.get('user_code');
    const body = code
      ? {
        title: 'Authorize tv-app',
        blocks: [
          { kind: 'text', text: 'Check that the value below matches the code on your device.' },
          { kind: 'code', label: 'Device code', value: code },
          { kind: 'form', action: `/realms/${realm}/device`, method: 'post', hidden: [['csrf', 'd'.repeat(96)]], fields: [],
            buttons: [{ label: 'Approve device', name: 'decision', value: 'approve', primary: true, no_validate: false },
              { label: 'Deny', name: 'decision', value: 'deny', primary: false, no_validate: false }] },
        ],
      }
      : {
        title: 'Connect your device',
        blocks: [
          { kind: 'text', text: 'Enter the code shown on the device you are using.' },
          { kind: 'form', action: `/realms/${realm}/device`, method: 'get', hidden: [],
            fields: [{ name: 'user_code', label: 'Device code', kind: 'text', required: true, max_length: 14, autocomplete: 'off', help: 'For example, ABCD-1234-EF56. Only enter a code from your own device.' }],
            buttons: [{ label: 'Continue', primary: true, no_validate: false }] },
        ],
      };
    return route.fulfill({ json: body });
  });
  await page.goto(`/realms/${realm}/device`);
  await expect(page.getByText('For example, ABCD-1234-EF56. Only enter a code from your own device.')).toBeVisible();
  await page.getByLabel('Device code').fill('ABCD-1234-EF56');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(new RegExp(`/realms/${realm}/device\\?user_code=ABCD-1234-EF56$`));
  await expect(page.getByRole('heading', { name: 'Authorize tv-app' })).toBeVisible();
  await expect(page.getByText('ABCD-1234-EF56', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve device' })).toBeVisible();
});

test('CIBA inbox and RP logout screens render from Next.js', async ({ page }) => {
  screenRoute(page, `/realms/${realm}/ciba`, {
    title: 'Sign-in requests',
    blocks: [
      { kind: 'text', text: 'Open a request only if you started it.' },
      { kind: 'link', label: 'tv-app: TV 1234', href: `/realms/${realm}/device?ciba_request=${realm}` },
      { kind: 'link', label: 'unsafe', href: 'https://evil.example/' },
    ],
  });
  await page.goto(`/realms/${realm}/ciba`);
  await expect(page.getByRole('link', { name: 'tv-app: TV 1234' })).toHaveAttribute('href', `/realms/${realm}/device?ciba_request=${realm}`);
  await expect(page.getByRole('link', { name: 'unsafe' })).toHaveCount(0);

  screenRoute(page, `/realms/${realm}/protocol/openid-connect/logout`, {
    title: 'Sign out?',
    blocks: [
      { kind: 'text', text: 'demo-app requests to end this browser session.' },
      { kind: 'form', action: `/realms/${realm}/protocol/openid-connect/logout`, method: 'post', hidden: [['csrf', 'e'.repeat(96)]], fields: [],
        buttons: [{ label: 'Sign out', name: 'decision', value: 'approve', primary: true, no_validate: false },
          { label: 'Stay signed in', name: 'decision', value: 'deny', primary: false, no_validate: false }] },
    ],
  });
  await page.goto(`/realms/${realm}/protocol/openid-connect/logout?client_id=demo-app`);
  await expect(page.getByRole('heading', { name: 'Sign out?' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stay signed in' })).toBeVisible();
});

test('result and passwordless pages use fixed copy and validate their inputs', async ({ page }) => {
  await page.goto('/browser/complete?result=device_approved');
  await expect(page.getByRole('heading', { name: 'Request approved' })).toBeVisible();
  await page.goto('/browser/complete?result=%3Cscript%3E');
  await expect(page.getByRole('heading', { name: 'Request complete' })).toBeVisible();
  await expect(page.getByText('<script>')).toHaveCount(0);

  await page.goto('/browser/passwordless/link?token=not-a-token');
  await expect(page.getByRole('alert').filter({ hasText: /./ })).toBeVisible();
  await expect(page.locator('form')).toHaveCount(0);
  await page.goto(`/browser/passwordless/link?token=${'a'.repeat(64)}`);
  await expect(page.locator('form[action="/browser/passwordless/link"] input[name="token"]')).toHaveValue('a'.repeat(64));

  await page.goto('/browser/passwordless/code');
  await expect(page.getByLabel('Sign-in code')).toHaveAttribute('pattern', '[0-9]{6}');

  await page.goto('/browser/passwordless?return_to=%2F%2Fevil.example');
  await expect(page.getByRole('alert').filter({ hasText: /./ })).toBeVisible();
  await page.goto(`/browser/passwordless?return_to=${encodeURIComponent(`/realms/${realm}/protocol/openid-connect/auth`)}`);
  await expect(page.locator('input[name="return_to"]')).toHaveValue(`/realms/${realm}/protocol/openid-connect/auth`);
});
