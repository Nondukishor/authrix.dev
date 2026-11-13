import { test, expect } from '@playwright/test';

const realm = '11111111-2222-4333-8444-555555555555';
// Marketing and pricing pages live in apps/landing (see apps/landing/e2e).
const landing = new URL(process.env.NEXT_PUBLIC_LANDING_URL || 'http://localhost:3001').origin;
const organization = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const userId = '12345678-1234-4234-8234-123456789012';

const account = {
  realm_id: realm,
  username: 'jordan',
  email: 'jordan@example.test',
  email_verified: true,
  first_name: 'Jordan',
  last_name: 'Lee',
  has_password: true,
  directory_managed: false,
  totp: true,
  passkeys: [],
  linked_accounts: [],
};

async function mockAccountApis(page) {
  await page.route('**/api-backend/realms/*/account-api', (route) =>
    route.fulfill({ json: account }),
  );
  await page.route('**/api-backend/realms/*/account-api/sessions', (route) =>
    route.fulfill({
      json: [{ id: 'session-one', created_at: '2026-11-05T10:00:00Z', expires_at: '2026-11-05T11:00:00Z', current: true }],
    }),
  );
}

test('account workspace remains usable at a narrow viewport', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await mockAccountApis(page);
  await page.goto(`/realms/${realm}/console/account`);

  await expect(page.getByRole('heading', { name: 'Your account' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Profile' })).toBeVisible();
  await expect(page.getByLabel('Email')).toHaveValue(account.email);
  await expect(page.getByRole('link', { name: 'Passkeys' })).toBeVisible();
  const overflow = await page.evaluate(() => ({
    document: [document.documentElement.scrollWidth, document.documentElement.clientWidth],
    elements: Array.from(document.querySelectorAll('body *'))
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        return rect.right > document.documentElement.clientWidth + 1;
      })
      .slice(0, 8)
      .map((element) => ({
        tag: element.tagName,
        id: element.id,
        className: typeof element.className === 'string' ? element.className : '',
        right: Math.round(element.getBoundingClientRect().right),
      })),
  }));
  expect(overflow.document[0] <= overflow.document[1], JSON.stringify(overflow)).toBe(true);
});

test('account console creates recovery codes once and confirms before replacing them', async ({ page }) => {
  const codes = Array.from({ length: 10 }, (_, i) => `AAAA-BBBB-CCCC-DD${String.fromCharCode(65 + i)}${String.fromCharCode(65 + i)}`);
  let remaining = 0;
  let posts = 0;
  await page.route('**/api-backend/realms/*/account-api', route =>
    route.fulfill({ json: { ...account, totp: true, recovery_codes_remaining: remaining } }));
  await page.route('**/api-backend/realms/*/account-api/sessions', route => route.fulfill({ json: [] }));
  await page.route('**/api-backend/realms/*/account-api/recovery-codes', async route => {
    posts += 1;
    expect(route.request().method()).toBe('POST');
    if (posts === 3) return route.fulfill({ status: 403, body: 'step_up_required' });
    remaining = 10;
    return route.fulfill({ json: { codes } });
  });
  await page.goto(`/realms/${realm}/console/account`);
  await page.getByRole('button', { name: 'Create recovery codes' }).click();
  const list = page.getByRole('list', { name: 'Recovery codes' });
  await expect(list.getByRole('listitem')).toHaveCount(10);
  await expect(page.getByText('Save these codes now. They will not be shown again.')).toBeVisible();
  await expect(page.getByText('10 unused recovery codes. Use one if you lose your authenticator app.')).toBeVisible();

  await page.getByRole('button', { name: 'Replace recovery codes' }).click();
  const dialog = page.getByRole('dialog', { name: 'Replace recovery codes?' });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  expect(posts).toBe(1);
  await page.getByRole('button', { name: 'Replace recovery codes' }).click();
  await dialog.getByRole('button', { name: 'Replace recovery codes' }).click();
  await expect(dialog).toBeHidden();
  await expect(list.getByRole('listitem')).toHaveCount(10);
  expect(posts).toBe(2);

  await page.getByRole('button', { name: 'Replace recovery codes' }).click();
  await dialog.getByRole('button', { name: 'Replace recovery codes' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Sign in again with your authenticator app, then create recovery codes.' })).toBeVisible();
});

test('MFA page emails a code and explains resend limits', async ({ page }) => {
  let sends = 0;
  await page.route('**/browser/mfa/email', route => {
    sends += 1;
    expect(route.request().method()).toBe('POST');
    return route.fulfill({ status: sends === 1 ? 204 : 429, body: '' });
  });
  await page.goto('/browser/mfa');
  await expect(page.getByLabel('Verification or recovery code')).toBeVisible();
  await page.getByRole('button', { name: 'Email me a code instead' }).click();
  await expect(page.getByRole('status')).toHaveText('We sent a code to your email. It expires in 5 minutes.');
  await page.getByRole('button', { name: 'Email me a code instead' }).click();
  await expect(page.getByRole('status')).toHaveText('Wait a moment before asking for another code.');
});

test('account console turns email codes on and off', async ({ page }) => {
  let emailMfa = false;
  const calls = [];
  await page.route('**/api-backend/realms/*/account-api', route =>
    route.fulfill({ json: { ...account, email_mfa: emailMfa, recovery_codes_remaining: 0 } }));
  await page.route('**/api-backend/realms/*/account-api/sessions', route => route.fulfill({ json: [] }));
  await page.route('**/api-backend/realms/*/account-api/email-mfa', route => {
    const method = route.request().method();
    calls.push(method);
    if (method === 'DELETE' && calls.filter(m => m === 'DELETE').length === 1) {
      return route.fulfill({ status: 403, body: 'step_up_required' });
    }
    emailMfa = method === 'POST';
    return route.fulfill({ status: 204 });
  });
  await page.goto(`/realms/${realm}/console/account`);
  await page.getByRole('button', { name: 'Turn on email codes' }).click();
  await expect(page.getByRole('button', { name: 'Turn off email codes' })).toBeVisible();
  await page.getByRole('button', { name: 'Turn off email codes' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Sign in again with your second factor, then change email codes.' })).toBeVisible();
  await page.getByRole('button', { name: 'Turn off email codes' }).click();
  await expect(page.getByRole('button', { name: 'Turn on email codes' })).toBeVisible();
  expect(calls).toEqual(['POST', 'DELETE', 'DELETE']);
});

test('email codes cannot be turned on without a verified address', async ({ page }) => {
  await page.route('**/api-backend/realms/*/account-api', route =>
    route.fulfill({ json: { ...account, email_verified: false, email_mfa: false, recovery_codes_remaining: 0 } }));
  await page.route('**/api-backend/realms/*/account-api/sessions', route => route.fulfill({ json: [] }));
  await page.goto(`/realms/${realm}/console/account`);
  await expect(page.getByText('Verify your email address to use email codes.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Turn on email codes' })).toBeDisabled();
});

test('organization console preserves scoped user actions and hierarchy', async ({ page }) => {
  await mockAccountApis(page);
  await page.route('**/api-backend/realms/*/admin-api/scopes', (route) =>
    route.fulfill({
      json: [{
        organization_id: organization,
        name: 'Acme',
        permissions: [
          { permission: 'admin:users:read', subtree: true },
          { permission: 'admin:users:manage', subtree: true },
          { permission: 'admin:sessions:manage', subtree: true },
          { permission: 'admin:roles:assign', subtree: true },
          { permission: 'admin:realms:manage', subtree: true },
          { permission: 'admin:organizations:manage', subtree: true },
        ],
      }],
    }),
  );
  await page.route('**/api-backend/realms/*/admin-api/orgs/*/organizations', (route) =>
    route.fulfill({
      json: [
        { id: organization, parent_id: null, name: 'Acme', depth: 0 },
        { id: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff', parent_id: organization, name: 'Engineering', depth: 1 },
      ],
    }),
  );
  await page.route('**/api-backend/realms/*/admin-api/orgs/*/users', (route) => {
    if (route.request().method() === 'POST') {
      return route.fulfill({ status: 201, json: { id: 'b1eac44c-62dc-496c-b99c-8bd9920e2a61' } });
    }
    return route.fulfill({
      json: [{
        id: userId,
        username: 'casey',
        email: 'casey@example.test',
        enabled: true,
        organizations: ['Engineering'],
      }],
    });
  });
  await page.route('**/api-backend/realms/*/admin-api/orgs/*/lifecycle', (route) => {
    expect(route.request().postDataJSON()).toEqual({ action: 'create', name: 'Support' });
    return route.fulfill({ status: 201, json: { id: organization } });
  });
  await page.route(`**/api-backend/realms/*/admin-api/orgs/*/users/${userId}`, (route) =>
    route.fulfill({
      json: {
        id: userId,
        username: 'casey',
        email: 'casey@example.test',
        email_verified: false,
        first_name: 'Casey',
        last_name: 'Morgan',
        enabled: true,
        totp: false,
        active_sessions: 1,
        required_actions: [],
        memberships: [{ organization_id: organization, name: 'Acme' }],
        linked_providers: [],
        assignments: [],
      },
    }),
  );
  await page.route(`**/api-backend/realms/*/admin-api/orgs/*/users/${userId}/verification`, (route) =>
    route.fulfill({ status: 204 }),
  );
  await page.route('**/api-backend/realms/*/admin-api/orgs/*/roles', (route) =>
    route.fulfill({ json: [{ id: 'role-one', name: 'Organization admin' }] }),
  );

  await page.goto(`/realms/${realm}/console/admin`);
  await expect(page.getByRole('heading', { name: 'Organization administration' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Engineering' })).toBeVisible();
  await page.getByRole('button', { name: 'casey' }).click();
  await expect(page.getByRole('heading', { name: /casey/i })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Disable user' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Resend verification' })).toBeVisible();
  await page.getByRole('button', { name: 'Resend verification' }).click();
  await expect(page.getByText('A new verification link was sent to casey.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Grant role' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Invite a user' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Create a workspace' })).toHaveCount(0);
  await page.getByLabel('Username').fill('new-user');
  await page.getByRole('textbox', { name: 'Email', exact: true }).fill('new-user@example.test');
  await page.getByLabel('Temporary password').fill('NotARealPassword-123!');
  await page.getByRole('button', { name: 'Create and send verification' }).click();
  await expect(page.getByText('User created. A verification link was sent.')).toBeVisible();
  await page.getByText('Manage organization', { exact: true }).click();
  await page.getByLabel('Child organization name').fill('Support');
  await page.getByRole('button', { name: 'Create child' }).click();
  await expect(page.getByText('Organization change saved.', { exact: true })).toBeVisible();

});

test('legacy marketing paths redirect to the landing app', async ({ request }) => {
  for (const [path, target] of [['/plans', `${landing}/pricing`], ['/', '/workspaces']]) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(307);
    expect(response.headers().location, path).toBe(target);
  }
});

test('Swagger UI is served through the dashboard proxy', async ({ page }) => {
  await page.goto('/swagger-ui/');

  await expect(page).toHaveURL(/\/swagger-ui\/$/);
  await expect(page.locator('#swagger-ui')).toBeVisible();
  await expect(page.locator('.swagger-ui .opblock-tag').first()).toBeVisible();
});

test('tenant setup separates operator provisioning from owner workspace signup', async ({ page }) => {
  await page.goto('/tenant-setup');

  await expect(page).toHaveURL(/\/tenant-setup$/);
  await expect(page.getByRole('heading', { name: 'Provision an isolated tenant' })).toBeVisible();
  await expect(page.getByText(/separate from workspace owner signup/i)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open protected provisioning API' })).toHaveAttribute(
    'href',
    '/swagger-ui/',
  );
  await expect(page.getByLabel(/operator token/i)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Need to manage users or add a workspace?' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Create a workspace' })).toHaveAttribute('href', `${landing}/pricing`);
});

test('existing buyers sign in with email and password', async ({ page }) => {
  let submitted = '';
  await page.route('**/browser/buyer-login', async route => {
    submitted = route.request().postData() ?? '';
    await route.fulfill({ status: 401, contentType: 'text/plain', body: 'invalid credentials' });
  });
  await page.goto('/buyer-login');
  await expect(page).toHaveURL('/login');
  await expect(page.getByRole('heading', { name: 'Sign in to your workspace' })).toBeVisible();
  await page.getByLabel('Work email').fill('buyer@example.test');
  await page.getByRole('textbox', { name: 'Password', exact: true }).fill('Buyer-password-fixture-123!');
  await page.getByRole('button', { name: 'Sign in and choose workspace' }).click();
  await expect(page.getByText('invalid credentials', { exact: true })).toBeVisible();
  expect(new URLSearchParams(submitted).get('email')).toBe('buyer@example.test');
  expect(new URLSearchParams(submitted).get('password')).toBe('Buyer-password-fixture-123!');
});

test('realm sign-in entry uses the unified page and retains its return target', async ({ page }) => {
  const returnTo = '/realms/11111111-2222-4333-8444-555555555555/console/account';
  await page.goto(`/browser/login?return_to=${encodeURIComponent(returnTo)}`);
  await expect(page).toHaveURL(`/login?return_to=${encodeURIComponent(returnTo)}`);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

test('buyers create project workspaces then add and enter environments', async ({ page }) => {
  const workspaceId = '99999999-2222-4333-8444-555555555555';
  const development = '11111111-2222-4333-8444-555555555555';
  const staging = 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff';
  const uat = 'cccccccc-dddd-4eee-8fff-000000000000';
  const production = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const list = { tenant: 'sample-tenant', workspaces: [{
    id: workspaceId,
    name: 'Customer Portal',
    environments: [
      { id: development, name: 'Development', environment: 'development', applications: 2 },
      { id: staging, name: 'Stage', environment: 'staging', applications: 0 },
      { id: uat, name: 'UAT', environment: 'uat', applications: 0 },
    ],
  }] };
  await page.route('**/api-backend/buyer-api/workspaces', route => route.fulfill({ json: list }));
  await page.route(`**/api-backend/realms/${development}/admin-api/scopes`, route => route.fulfill({ json: [
    { organization_id: organization, name: 'Sample organization', permissions: [
      { permission: 'admin:realms:manage', subtree: true },
      { permission: 'admin:environments:promote', subtree: true },
    ] },
  ] }));
  await page.route(`**/api-backend/realms/${development}/buyer-api/workspaces`, async route => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().postDataJSON()).toEqual({ name: 'QA Project' });
    await route.fulfill({ status: 201, json: { id: 'dddddddd-eeee-4fff-8000-111111111111', name: 'QA Project', environments: [{ id: production, name: 'Development', environment: 'development', applications: 0 }] } });
  });
  await page.route(`**/api-backend/realms/${development}/buyer-api/workspaces/${workspaceId}/environments`, async route => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().postDataJSON()).toEqual({ environment: 'production' });
    await route.fulfill({ status: 201, json: { id: production, name: 'Production', environment: 'production', applications: 0 } });
  });
  await page.goto('/workspaces');
  await expect(page.getByRole('heading', { name: 'Choose a workspace' })).toBeVisible();
  await expect(page.getByText('sample-tenant', { exact: false })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open workspace Customer Portal' })).toHaveAttribute('href', `/workspaces/${workspaceId}`);
  await page.getByRole('button', { name: 'Create another workspace' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Environment' })).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Workspace name' }).fill('QA Project');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByRole('status')).toContainText('Workspace QA Project is ready with Development.');
  await page.getByRole('button', { name: 'Done' }).click();

  await page.goto(`/workspaces/${workspaceId}`);
  await expect(page.getByRole('heading', { name: 'Customer Portal' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open UAT environment' })).toHaveAttribute('href', `/dashboard?realm=${uat}`);
  await page.getByRole('button', { name: 'Add an environment' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('combobox', { name: 'Environment' }).click();
  await page.getByRole('option', { name: 'Production' }).click();
  await page.getByRole('button', { name: 'Add environment' }).click();
  await expect(page.getByRole('status')).toContainText('Production environment added to Customer Portal.');
  await page.getByRole('button', { name: 'Done' }).click();

  await page.getByRole('link', { name: 'Open UAT environment' }).click();
  await expect(page).toHaveURL(`/dashboard?realm=${uat}`);
});

test('an expired access window is refreshed once, then the request is retried', async ({ page }) => {
  let workspaceCalls = 0;
  let refreshes = 0;
  await page.route('**/api-backend/buyer-api/workspaces', route => {
    workspaceCalls += 1;
    return workspaceCalls === 1
      ? route.fulfill({ status: 401, body: 'session expired' })
      : route.fulfill({ json: { tenant: 'sample-tenant', workspaces: [] } });
  });
  await page.route('**/api-backend/browser/session/refresh', route => {
    refreshes += 1;
    expect(route.request().method()).toBe('POST');
    return route.fulfill({ status: 204 });
  });
  await page.goto('/workspaces');
  await expect(page.getByRole('alert').filter({ hasText: 'No workspaces are available' })).toBeVisible();
  expect(refreshes).toBe(1);
  // Dev-mode Strict Mode mounts the loader twice; at least one call must be the retry.
  expect(workspaceCalls).toBeGreaterThanOrEqual(2);
});

test('a refused session refresh leaves the user signed out', async ({ page }) => {
  let refreshes = 0;
  await page.route('**/api-backend/buyer-api/workspaces', route => route.fulfill({ status: 401, body: 'Sign in required.' }));
  await page.route('**/api-backend/browser/session/refresh', route => {
    refreshes += 1;
    return route.fulfill({ status: 401, body: 'session ended; sign in again' });
  });
  await page.goto('/workspaces');
  await expect(page.getByRole('alert').filter({ hasText: 'Sign in required.' })).toBeVisible();
  await expect(page.getByRole('alert').getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
  expect(refreshes).toBe(1);
});

test('workspace chooser offers creation when the signed-in buyer has no workspaces', async ({ page }) => {
  await page.route('**/api-backend/buyer-api/workspaces', route => route.fulfill({ json: {
    tenant: 'sample-workspace',
    workspaces: [],
  } }));
  await page.goto('/workspaces');
  await expect(page.getByRole('alert').filter({ hasText: 'No workspaces are available' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Create workspace' })).toHaveAttribute('href', `${landing}/pricing`);
});

test('owner signup creates a workspace through the onboarding API and requires email verification', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // The landing pricing page links here; see apps/landing/e2e.
  await page.goto('/signup/owner?plan=essentials');
  await expect(page.getByRole('heading', { name: 'Create your workspace' })).toBeVisible();
  await expect(page.getByRole('note')).toContainText('Verify your email after signup');

  let requests = 0;
  let submitted;
  const realm = '9c77f48e-10c6-4d58-a49e-e0668c887f74';
  await page.route('**/api-backend/v1/public/onboarding', async (route) => {
    requests += 1;
    submitted = route.request().postDataJSON();
    await route.fulfill({
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({ realm_id: realm }),
    });
  });

  await page.getByLabel('Your name').fill('Demo Owner');
  await page.getByLabel('Work email').fill('demo-owner@example.test');
  await page.getByLabel('Workspace name').fill('Example Workspace');
  await page.getByLabel('Create a password').fill('NotARealPassword-123!');
  await page.getByLabel('Confirm password').fill('DoesNotMatch-123!');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByText('Passwords do not match. Check both fields and try again.', { exact: true })).toBeVisible();
  expect(requests).toBe(0);
  await expect(page).toHaveURL(/\/signup\/owner\?plan=essentials$/);
  await page.getByLabel('Confirm password').fill('NotARealPassword-123!');
  await page.getByRole('button', { name: 'Create workspace' }).click();

  await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible();
  expect(requests).toBe(1);
  expect(submitted).toMatchObject({
    plan: 'essentials',
    workspace_name: 'Example Workspace',
    owner_name: 'Demo Owner',
    email: 'demo-owner@example.test',
    password: 'NotARealPassword-123!',
    password_confirm: 'NotARealPassword-123!',
  });
  await expect(page).not.toHaveURL(/Demo%20Owner|demo-owner|Example%20Workspace|NotARealPassword/);
  await expect(page.getByRole('link', { name: 'Continue to sign in' })).toHaveAttribute(
    'href',
    new RegExp(`/login\\?return_to=.*${realm}`),
  );
});

test('email verification completion gives workspace owners an explicit sign-in action', async ({ page }) => {
  await page.goto('/email-verified?mode=buyer');

  await expect(page.getByRole('heading', { name: 'Email verified' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('Your email address is verified');
  await expect(page.getByRole('link', { name: 'Log in to your workspace' })).toHaveAttribute('href', '/login');
});

test('email verification completion keeps a validated application sign-in return target', async ({ page }) => {
  const returnTo = '/realms/00000000-0000-4000-8000-000000000001/protocol/openid-connect/auth?client_id=app&response_type=code';
  await page.goto(`/email-verified?mode=browser&return_to=${encodeURIComponent(returnTo)}`);

  await expect(page.getByRole('heading', { name: 'Email verified' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Continue to sign in' })).toHaveAttribute(
    'href',
    `/login?return_to=${encodeURIComponent(returnTo)}`,
  );
});

test('owner dashboard reads scoped organization and user data from the identity APIs', async ({ page }) => {
  test.setTimeout(90_000);
  const realm = '9c77f48e-10c6-4d58-a49e-e0668c887f74';
  const second = 'c7fc21ab-8514-4bcf-b899-e7b0097cf4a7';
  let mau = 7;
  const root = 'b7dbfdd2-7944-44d5-8f18-a3e2ef22d7d9';
  await page.route(`**/api-backend/realms/*/admin-api/scopes`, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify([{
      organization_id: root,
      name: 'Example Workspace',
      permissions: [{ permission: 'admin:users:read', subtree: true }],
    }]),
  }));
  await page.route(`**/api-backend/realms/*/admin-api/orgs/${root}/organizations`, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify([
      { id: root, parent_id: null, name: 'Example Workspace', depth: 0 },
      { id: '60c670f1-34ec-4d96-bfca-6e76951c0dc6', parent_id: root, name: 'Engineering', depth: 1 },
    ]),
  }));
  await page.route(`**/api-backend/realms/*/admin-api/orgs/${root}/users`, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify([{
      id: 'e0d62564-c9b4-45de-990b-179b3dd298be',
      username: 'jordan@example.test',
      email: 'jordan@example.test',
      enabled: true,
      organizations: ['Example Workspace'],
    }]),
  }));
  await page.route(`**/api-backend/realms/*/buyer-api/summary`, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      selected_plan: 'essentials', effective_plan: 'free', subscription_state: 'manual_review',
      mau, mau_quota: 1000, applications: 1, application_limit: 10, trial_ends_at: null, organizations: 2, recent_security_events: 0,
    }),
  }));
  await page.route(`**/api-backend/realms/*/buyer-api/applications`, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify([{ id: '7b5f1e0f-b7c8-4c9d-93e3-1eb4eaa6c8a1', name: 'example-web', application_type: 'regular_web', client_id: 'example-web-client', confidential: true, third_party: false, environment: 'development', enabled: true, revision: 0, created_at: '2026-11-01T10:00:00.000Z', updated_at: '2026-11-01T10:00:00.000Z', scope_assignments: [], redirect_uris: ['https://app.example.test/callback'], post_logout_redirect_uris: [] }]),
  }));
  await page.route('**/api-backend/realms/*/buyer-api/application-scopes', route => route.fulfill({ json: [] }));
  let managedHooks = [];
  const hookCreateRequests = [];
  const hookRetries = [];
  let hookQueue = [{ id: 'delivery-one', trigger: 'post_registration', status: 'dead', attempts: 6, next_attempt_at: null, last_outcome: 'http_error', last_http_status: 500, created_at: '2026-11-12T00:00:00Z', delivered_at: null }];
  let codeActions = [];
  let codeVersions = [];
  const codeRequests = [];
  await page.route('**/api-backend/realms/*/buyer-api/actions**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.split('/buyer-api/actions')[1] || '';
    if (request.method() !== 'GET') codeRequests.push({ method: request.method(), path, body: request.postDataJSON() });
    if (path === '/runtime') return route.fulfill({ json: { available: true, reason: null, isolation: ['no_imports', 'fuel', 'memory_limit', 'rlimits', 'seccomp'] } });
    if (!path && request.method() === 'GET') return route.fulfill({ json: codeActions });
    if (!path && request.method() === 'POST') {
      codeActions = [{ id: 'action-one', ...request.postDataJSON(), enabled: true, active_version: null, created_at: '2026-11-12T00:00:00Z', updated_at: '2026-11-12T00:00:00Z' }];
      return route.fulfill({ status: 201, json: codeActions[0] });
    }
    if (path.endsWith('/versions') && request.method() === 'GET') return route.fulfill({ json: codeVersions });
    if (path.endsWith('/versions') && request.method() === 'POST') {
      codeVersions = [{ id: 'version-one', version: 1, status: 'draft', source: request.postDataJSON().source, module_sha256: 'ab'.repeat(32), module_bytes: 180, notes: request.postDataJSON().notes, created_by: 'owner', created_at: '2026-11-12T00:00:00Z', reviewed_by: null, review_note: null, published_at: null }];
      return route.fulfill({ status: 201, json: codeVersions[0] });
    }
    const step = path.split('/').at(-1);
    const next = { submit: 'in_review', approve: 'approved', publish: 'published' }[step];
    if (next) {
      codeVersions = codeVersions.map(version => ({ ...version, status: next }));
      if (step === 'publish') codeActions = codeActions.map(action => ({ ...action, active_version: 1 }));
      return route.fulfill({ json: codeVersions[0] });
    }
    if (request.method() === 'PATCH') {
      codeActions = codeActions.map(action => ({ ...action, ...request.postDataJSON() }));
      return route.fulfill({ json: codeActions[0] });
    }
    return route.fulfill({ status: 404, body: 'not found' });
  });
  await page.route('**/api-backend/realms/*/buyer-api/hooks**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.split('/buyer-api/hooks')[1] || '';
    if (!path && request.method() === 'GET') return route.fulfill({ json: managedHooks });
    if (!path && request.method() === 'POST') {
      const body = request.postDataJSON();
      hookCreateRequests.push(body);
      const hook = { id: 'hook-one', ...body, enabled: true, created_at: '2026-11-09T00:00:00Z', updated_at: '2026-11-09T00:00:00Z' };
      managedHooks = [hook];
      return route.fulfill({ status: 201, json: { hook, secret: 'whsec_test_once' } });
    }
    const id = path.split('/')[1];
    if (path.endsWith('/deliveries')) return route.fulfill({ json: [{ recorded_at: '2026-11-09T01:00:00Z', trigger: managedHooks[0]?.trigger, outcome: 'delivered', http_status: 202, duration_ms: 18 }] });
    if (path.endsWith('/rotate-secret')) return route.fulfill({ json: { hook: managedHooks[0], secret: 'whsec_rotated_once' } });
    if (path.endsWith('/queue')) return route.fulfill({ json: hookQueue });
    if (path.endsWith('/retry')) {
      hookRetries.push(path);
      hookQueue = hookQueue.map(item => ({ ...item, status: 'pending', attempts: 0, next_attempt_at: '2026-11-12T01:00:00Z' }));
      return route.fulfill({ status: 202, body: '' });
    }
    if (request.method() === 'PATCH') {
      managedHooks = managedHooks.map(hook => hook.id === id ? { ...hook, ...request.postDataJSON() } : hook);
      return route.fulfill({ json: managedHooks.find(hook => hook.id === id) });
    }
    if (request.method() === 'DELETE') {
      managedHooks = managedHooks.filter(hook => hook.id !== id);
      return route.fulfill({ status: 204, body: '' });
    }
    return route.fulfill({ status: 404, body: 'not found' });
  });
  let managedStreams = [];
  const streamCreateRequests = [];
  const streamRetries = [];
  let streamQueue = [{ id: 'stream-delivery-one', category: 'security', event_type: 'password.breach_check', status: 'dead', attempts: 6, next_attempt_at: null, last_outcome: 'http_error', last_http_status: 502, created_at: '2026-11-12T00:00:00Z', delivered_at: null }];
  await page.route('**/api-backend/realms/*/buyer-api/streams**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.split('/buyer-api/streams')[1] || '';
    if (!path && request.method() === 'GET') return route.fulfill({ json: managedStreams });
    if (!path && request.method() === 'POST') {
      const body = request.postDataJSON();
      streamCreateRequests.push(body);
      const stream = {
        id: 'stream-one',
        ...body,
        enabled: true,
        paused: true,
        paused_reason: 'failures',
        created_at: '2026-11-12T00:00:00Z',
        updated_at: '2026-11-12T00:00:00Z',
      };
      managedStreams = [stream];
      return route.fulfill({ status: 201, json: { stream, secret: 'stsec_test_once' } });
    }
    const id = path.split('/')[1];
    if (path.endsWith('/deliveries')) {
      return route.fulfill({ json: [{ recorded_at: '2026-11-12T01:00:00Z', category: 'user_lifecycle', event_type: 'user.created', outcome: 'delivered', http_status: 204, duration_ms: 14 }] });
    }
    if (path.endsWith('/queue')) return route.fulfill({ json: streamQueue });
    if (path.endsWith('/retry')) {
      streamRetries.push(path);
      streamQueue = streamQueue.map(item => ({ ...item, status: 'pending', attempts: 0, next_attempt_at: '2026-11-12T01:05:00Z' }));
      return route.fulfill({ status: 202, body: '' });
    }
    if (path.endsWith('/test')) {
      return route.fulfill({
        status: 202,
        json: { id: 'stream-test-one', category: 'authentication', event_type: 'stream.test', status: 'pending', attempts: 0, next_attempt_at: '2026-11-12T01:06:00Z', last_outcome: null, last_http_status: null, created_at: '2026-11-12T01:06:00Z', delivered_at: null },
      });
    }
    if (path.endsWith('/rotate-secret')) {
      return route.fulfill({ json: { stream: managedStreams[0], secret: 'stsec_rotated_once' } });
    }
    if (request.method() === 'PATCH') {
      const body = request.postDataJSON();
      managedStreams = managedStreams.map(stream => stream.id === id ? {
        ...stream,
        ...body,
        paused_reason: body.paused === false ? null : (body.paused === true ? (stream.paused_reason || 'manual') : stream.paused_reason),
      } : stream);
      return route.fulfill({ json: managedStreams.find(stream => stream.id === id) });
    }
    if (request.method() === 'DELETE') {
      managedStreams = managedStreams.filter(stream => stream.id !== id);
      return route.fulfill({ status: 204, body: '' });
    }
    return route.fulfill({ status: 404, body: 'not found' });
  });
  let managedForms = [];
  const formRequests = [];
  await page.route('**/api-backend/realms/*/buyer-api/forms**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.split('/buyer-api/forms')[1] || '';
    if (request.method() !== 'GET') formRequests.push({ method: request.method(), body: request.postDataJSON() });
    if (!path && request.method() === 'GET') return route.fulfill({ json: managedForms });
    if (!path && request.method() === 'POST') {
      managedForms = [{ id: 'form-one', ...request.postDataJSON(), version: 1, enabled: false, responses: 0, created_at: '2026-11-10T00:00:00Z', updated_at: '2026-11-10T00:00:00Z' }];
      return route.fulfill({ status: 201, json: managedForms[0] });
    }
    if (path.endsWith('/responses')) return route.fulfill({ json: [{ user_id: 'user-one', username: 'jordan', form_version: 2, answers: { job_title: 'Engineer', terms: true }, submitted_at: '2026-11-10T01:00:00Z' }] });
    if (request.method() === 'PATCH') {
      const body = request.postDataJSON();
      managedForms = managedForms.map(form => ({ ...form, ...body, version: form.version + (body.fields ? 1 : 0) }));
      return route.fulfill({ json: managedForms[0] });
    }
    if (request.method() === 'DELETE') {
      managedForms = [];
      return route.fulfill({ status: 204, body: '' });
    }
    return route.fulfill({ status: 404, body: 'not found' });
  });
  let createdConnection = null;
  await page.route('**/api-backend/realms/*/buyer-api/connections', route => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: [] });
    createdConnection = route.request().postDataJSON();
    return route.fulfill({ status: 201, json: {
      id: '5a3c2b1d-0e9f-4a8b-9c7d-6e5f4a3b2c1d', ...createdConnection, issuer: 'https://github.com', enabled: false,
      validated: false, secret_configured: false, application_ids: [], callback_uri: null } });
  });
  await page.route('**/api-backend/realms/*/buyer-api/connections/*/secret', route => route.fulfill({ status: 204 }));
  let savedPolicy = { otp: 'conditional', otp_roles: [], verify_email: true, terms_required: false, reset_password_allowed: true, passwordless_email: false };
  let savedSecurityPolicy = {
    password_min_bytes: 12, session_lifetime_minutes: 60, login_max_attempts: 5,
    login_window_minutes: 15, login_lockout_minutes: 15,
    password_min_character_classes: 1, password_history: 0, breached_password_check: 'off',
  };
  let denySecurityControl = false;
  await page.route('**/api-backend/realms/*/buyer-api/authentication-policy', route => {
    if (route.request().method() === 'PUT') {
      savedPolicy = route.request().postDataJSON();
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ json: savedPolicy });
  });
  await page.route('**/api-backend/realms/*/buyer-api/security-policy', route => {
    if (denySecurityControl) return route.fulfill({ status: 403, body: 'forbidden' });
    if (route.request().method() === 'PUT') {
      savedSecurityPolicy = route.request().postDataJSON();
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ json: savedSecurityPolicy });
  });
  await page.route('**/api-backend/realms/*/buyer-api/authentication-roles', route => route.fulfill({
    json: [
      { id: 'workspace-owner-id', name: 'Workspace owner' },
      { id: 'workspace-user-admin-id', name: 'Workspace user administrator' },
    ],
  }));
  let savedBranding = { brand_name: 'Example Workspace', welcome_message: 'Welcome to Example Workspace.', primary_color: '#174B70' };
  await page.route('**/api-backend/realms/*/buyer-api/branding', route => {
    if (route.request().method() === 'PUT') {
      savedBranding = route.request().postDataJSON();
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ json: savedBranding });
  });
  await page.route('**/api-backend/realms/*/buyer-api/domains', route => route.fulfill({ json: [] }));
  let savedEmailProvider = {
    configured: false,
    fallback_available: true,
    kind: 'smtp',
    enabled: true,
    from_address: '',
    from_name: null,
    smtp_url: null,
    api_url: null,
    has_credential: false,
    updated_at: null,
  };
  const emailProviderRequests = [];
  await page.route('**/api-backend/realms/*/buyer-api/email-provider**', route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.split('/buyer-api/email-provider')[1] || '';
    if (!path && request.method() === 'GET') return route.fulfill({ json: savedEmailProvider });
    if (!path && request.method() === 'PUT') {
      const body = request.postDataJSON();
      emailProviderRequests.push(body);
      savedEmailProvider = {
        configured: true,
        fallback_available: true,
        kind: body.kind,
        enabled: body.enabled,
        from_address: body.from_address,
        from_name: body.from_name,
        smtp_url: body.smtp_url,
        api_url: body.api_url,
        has_credential: Boolean(body.credential) || savedEmailProvider.has_credential,
        updated_at: '2026-11-13T00:00:00Z',
      };
      return route.fulfill({ json: savedEmailProvider });
    }
    if (path === '/test' && request.method() === 'POST') {
      emailProviderRequests.push({ test: request.postDataJSON() });
      return route.fulfill({ status: 204, body: '' });
    }
    return route.fulfill({ status: 204, body: '' });
  });
  let savedEmailTemplates = [
    {
      kind: 'verify_email',
      label: 'Verify email',
      customized: false,
      enabled: true,
      subject: 'Verify your email address',
      intro: 'Confirm this email address to finish setting up your account.',
      button_label: 'Verify email address',
      closing: 'This single-use link expires in {{expires_minutes}} minutes. Ignore this message if you did not create an account.',
      allowed_variables: ['brand_name', 'user_email', 'action_url', 'expires_minutes'],
      updated_at: null,
    },
  ];
  const emailTemplateRequests = [];
  await page.route('**/api-backend/realms/*/buyer-api/email-templates**', route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.split('/buyer-api/email-templates')[1] || '';
    if (!path && request.method() === 'GET') return route.fulfill({ json: savedEmailTemplates });
    if (path === '/verify_email' && request.method() === 'PUT') {
      const body = request.postDataJSON();
      emailTemplateRequests.push(body);
      savedEmailTemplates = [{ ...savedEmailTemplates[0], ...body, customized: true, updated_at: '2026-11-13T00:00:00Z' }];
      return route.fulfill({ json: savedEmailTemplates[0] });
    }
    if (path === '/verify_email/preview' && request.method() === 'POST') {
      const body = request.postDataJSON();
      return route.fulfill({
        json: {
          kind: 'verify_email',
          subject: body.subject.replace('{{brand_name}}', 'Northstar'),
          text: `${body.intro.replace('{{user_email}}', 'alex@example.com')}\n\nhttps://example.test/verify`,
          html: '<p>Escaped preview</p>',
        },
      });
    }
    return route.fulfill({ status: 204, body: '' });
  });
  await page.route('**/api-backend/realms/*/buyer-api/branding/scopes', route => route.fulfill({ json: {
    applications: [{ id: '7b5f1e0f-b7c8-4c9d-93e3-1eb4eaa6c8a1', name: 'example-web' }],
    organizations: [{ id: root, name: 'Example Workspace' }],
  } }));
  const scopedBranding = new Map();
  await page.route('**/api-backend/realms/*/buyer-api/branding/*/*', route => {
    const path = new URL(route.request().url()).pathname.split('/buyer-api/branding/')[1];
    if (route.request().method() === 'PUT') {
      scopedBranding.set(path, route.request().postDataJSON());
      return route.fulfill({ status: 204 });
    }
    if (route.request().method() === 'DELETE') {
      scopedBranding.delete(path);
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ json: scopedBranding.get(path) ?? null });
  });
  await page.route('**/api-backend/realms/*/buyer-api/activity?*', route => {
    const action = new URL(route.request().url()).searchParams.get('action');
    return route.fulfill({ json: action ? [] : [
      {
        id: 'activity-session', action: 'session.started', actor_label: 'jordan@example.test',
        client_ip: '203.0.113.10', user_agent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
        recorded_at: '2026-11-06T01:00:00.000Z',
      },
      {
        id: root, action: 'application.created', actor_label: 'Jordan Example',
        client_ip: null, user_agent: null, recorded_at: '2026-11-06T01:00:00.000Z',
      },
    ] });
  });
  await page.route('**/api-backend/realms/*/buyer-api/activity-summary', route => route.fulfill({ json: {
    users: 7, applications: 3, api_clients: 2, connections: 4,
  } }));
  await page.route('**/api-backend/realms/*/buyer-api/activity-analytics', route => route.fulfill({ json: {
    daily: [{ day: '2026-11-05', daily_active_users: 5, signups: 2, failed_logins: 1 }, { day: '2026-11-06', daily_active_users: 7, signups: 3, failed_logins: 0 }],
    retention: [{ cohort: '2026-11-05', signups: 2, day_1_percent: 50, day_7_percent: null }, { cohort: '2026-11-06', signups: 3, day_1_percent: null, day_7_percent: null }],
  } }));
  await page.route('**/api-backend/realms/*/buyer-api/environments', route => route.fulfill({
    json: {
      tenant: 'example-tenant',
      workspace_id: '99999999-2222-4333-8444-555555555555',
      workspace_name: 'Customer Portal',
      can_manage: true,
      can_create_production: true,
      environments: [
        { id: realm, name: 'Development', environment: 'development' },
        { id: second, name: 'Stage', environment: 'staging' },
      ],
    },
  }));
  await page.goto(`/dashboard?realm=${realm}`);
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  const workspaceNavigation = page.getByRole('navigation', { name: 'Workspace sections' });
  for (const group of ['OVERVIEW', 'APPLICATIONS', 'IDENTITY & ACCESS', 'OPERATIONS', 'WORKSPACE']) {
    await expect(workspaceNavigation.getByText(group, { exact: true })).toBeVisible();
  }
  await expect(page.getByRole('link', { name: /Account settings Profile and sign-in/ })).toHaveAttribute(
    'href',
    `/realms/${realm}/console/account`,
  );
  await expect(page.getByText('Example Workspace', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('article').filter({ hasText: 'Organizations' }).getByText('2', { exact: true })).toBeVisible();
  await expect(page.getByRole('article').filter({ hasText: 'Monthly active users' }).getByText('7 / 1,000', { exact: true })).toBeVisible();
  await expect(page.getByText('Application registration complete')).toBeVisible();
  for (const width of [375, 750, 1440]) {
    await page.setViewportSize({ width, height: 853 });
    const notifications = page.getByRole('button', { name: /Notifications/ });
    await notifications.click();
    const dialog = page.getByRole('dialog', { name: 'Workspace notifications' });
    await expect(dialog).toBeVisible();
    const notificationBounds = await dialog.boundingBox();
    expect(notificationBounds.x).toBeGreaterThanOrEqual(0);
    expect(notificationBounds.x + notificationBounds.width).toBeLessThanOrEqual(width);
    expect(notificationBounds.y + notificationBounds.height).toBeLessThanOrEqual(853);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(notifications).toBeFocused();
    const environmentTrigger = page.getByRole('button', { name: 'Customer Portal / Development', exact: true });
    await environmentTrigger.click();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    const bounds = await menu.boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(853);
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(environmentTrigger).toBeFocused();
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: /Notifications/ }).click();
  await expect(page.getByText('The workspace subscription is in manual review.')).toBeVisible();
  await page.getByRole('link', { name: 'View usage and billing' }).click();
  await expect(page.getByRole('meter', { name: 'Monthly active user allowance used' })).toBeVisible();
  for (const threshold of [50, 80, 100]) {
    mau = threshold * 10;
    await page.reload();
    await expect(page.getByText(`Usage has reached ${threshold}% of the draft plan target. No usage cap is enforced.`)).toBeVisible();
  }
  mau = 7;
  await page.goto(`/dashboard?realm=${realm}&section=applications`);
  const applicationMenu = page.getByRole('group', { name: 'Applications submenu' });
  for (const label of ['Application', 'APIs', 'SSO Integration', 'Application Profile']) {
    await expect(applicationMenu.getByRole('link', { name: label, exact: true })).toBeVisible();
  }
  await expect(page.getByRole('table', { name: 'Applications' }).getByRole('link', { name: 'example-web' })).toBeVisible();
  await expect(page.getByText('1 of 10 applications used · 9 remaining across all environments')).toBeVisible();
  await applicationMenu.getByRole('link', { name: 'APIs', exact: true }).click();
  await expect(page).toHaveURL(/section=apis$/);
  await expect(page.getByRole('heading', { name: 'API access' })).toBeVisible();
  await applicationMenu.getByRole('link', { name: 'SSO Integration', exact: true }).click();
  await expect(page).toHaveURL(/section=sso$/);
  await expect(page.getByRole('heading', { name: 'Single sign-on integrations' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Social and OIDC connections' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Provider', exact: true }).click();
  await page.getByRole('option', { name: 'GitHub' }).click();
  await expect(page.getByLabel('OIDC issuer URL')).toHaveCount(0);
  await page.getByLabel('Connection alias').fill('github');
  await page.getByLabel('Display name').fill('GitHub');
  await page.getByLabel('Client ID').fill('gh-client');
  await page.getByLabel('Client secret').fill('gh-secret-0123456789');
  await page.getByRole('button', { name: 'Create disabled connection' }).click();
  await expect(page.getByText('Connection created. Its secret was encrypted and will not be shown again.')).toBeVisible();
  expect(createdConnection).toEqual({ alias: 'github', display_name: 'GitHub', client_id: 'gh-client', preset: 'github' });
  await applicationMenu.getByRole('link', { name: 'Application Profile', exact: true }).click();
  await expect(page).toHaveURL(/section=application-profile$/);
  await page.getByText('Manage example-web').click();
  await expect(page.getByLabel('Callback URLs, one per line')).toHaveValue('https://app.example.test/callback');
  await expect(page.getByRole('link', { name: 'Open settings' })).toHaveAttribute('href', /section=applications&app=7b5f1e0f/);
  await page.getByRole('link', { name: 'Activity', exact: true }).click();
  const activityTable = page.getByRole('table', { name: 'Recent workspace audit events' });
  await expect(activityTable).toBeVisible();
  for (const heading of ['Event', 'Actor', 'Browser', 'Device', 'IP address', 'Time']) {
    await expect(activityTable.getByRole('columnheader', { name: heading })).toBeVisible();
  }
  for (const [label, value] of [['Users', '7'], ['Applications', '3'], ['APIs', '2'], ['Connections', '4']]) {
    await expect(page.getByRole('region', { name: 'Workspace totals' }).getByRole('article').filter({ hasText: label }).getByText(value, { exact: true })).toBeVisible();
  }
  for (const title of ['Daily active users', 'User retention', 'Signups', 'Failed logins']) {
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
  }
  await expect(page.getByRole('img', { name: /Daily active users/ })).toBeVisible();
  await page.getByText('View chart data table').first().click();
  await expect(page.getByRole('table', { name: 'Daily active users data' })).toBeVisible();
  for (const width of [375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const workspaceNavigation = page.getByRole('navigation', { name: 'Workspace sections' });
    if (width < 600) await expect(workspaceNavigation).toBeHidden();
    else await expect(workspaceNavigation).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if (width === 768) {
      const tabletDrawer = page.locator('#workspace-navigation .MuiDrawer-paper');
      await expect(tabletDrawer).toHaveCSS('top', '48px');
      expect((await page.locator('.MuiAppBar-root').boundingBox()).x).toBe(264);
      await expect(page.locator('.MuiAppBar-root').getByRole('button', { name: 'Toggle navigation' })).toHaveCount(0);
    }
  }
  const signInEvent = page.getByTestId('activity-event').filter({ hasText: 'Signed in' });
  await expect(signInEvent.getByText('jordan@example.test')).toBeVisible();
  await expect(signInEvent.getByText('Chrome')).toBeVisible();
  await expect(signInEvent.getByText('Mac')).toBeVisible();
  await expect(signInEvent.getByText('203.0.113.10')).toBeVisible();
  await expect(page.getByText('Application created', { exact: true })).toBeVisible();
  await expect(page.getByText('session.started', { exact: true })).toHaveCount(0);
  await expect(page.getByText(root, { exact: true })).toHaveCount(0);
  await page.getByLabel('Exact action').fill('application.deleted');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page.getByText('No matching events.')).toBeVisible();
  await page.goto(`/dashboard?realm=${realm}&section=branding`);
  await expect(page.getByRole('region', { name: 'Sign-in page preview' })).toBeVisible();
  await page.getByLabel('Brand name').fill('Northstar');
  await page.getByLabel('Welcome message').fill('Sign in to Northstar.');
  await page.getByLabel('Primary color hex value').fill('#FFFFFF');
  await expect(page.getByRole('region', { name: 'Sign-in page preview' }).locator('span').last()).toHaveCSS('color', 'rgb(0, 0, 0)');
  await page.getByRole('button', { name: 'Save workspace default' }).click();
  await expect(page.getByRole('status')).toHaveText('Workspace branding saved and audited.');
  expect(savedBranding).toEqual({ brand_name: 'Northstar', welcome_message: 'Sign in to Northstar.', primary_color: '#FFFFFF' });
  await page.getByRole('combobox', { name: 'Branding level' }).click();
  await page.getByRole('option', { name: 'Application override' }).click();
  await expect(page.getByRole('combobox', { name: 'Application' })).toHaveText('example-web');
  await expect(page.getByText(/inherits workspace branding/)).toBeVisible();
  await page.getByLabel('Brand name').fill('Northstar App');
  await page.getByRole('button', { name: 'Save override' }).click();
  await expect(page.getByRole('status')).toHaveText('Application branding saved and audited.');
  await page.getByRole('combobox', { name: 'Branding level' }).click();
  await page.getByRole('option', { name: 'Organization override' }).click();
  await page.getByLabel('Brand name').fill('Northstar Org');
  await page.getByRole('button', { name: 'Save override' }).click();
  await expect(page.getByRole('status')).toHaveText('Organization branding saved and audited.');
  await page.getByRole('button', { name: 'Clear override' }).click();
  await expect(page.getByRole('status')).toHaveText('Override cleared. This target now inherits workspace branding.');
  const emailProviderSection = page.getByRole('region', { name: 'Email delivery provider' });
  await expect(emailProviderSection).toBeVisible();
  await emailProviderSection.getByLabel('Sender email address').fill('security@northstar.example');
  await emailProviderSection.getByLabel('Sender display name').fill('Northstar Security');
  await emailProviderSection.getByLabel('SMTP TLS URL').fill('smtps://mailer@smtp.northstar.example:465');
  await emailProviderSection.getByLabel('SMTP password').fill('smtp-secret-not-returned');
  await emailProviderSection.getByRole('button', { name: 'Save email provider' }).click();
  await expect(emailProviderSection.getByRole('status')).toHaveText('Email provider saved and audited.');
  await expect(emailProviderSection.getByLabel('SMTP password')).toHaveValue('');
  await expect(emailProviderSection.getByText('Encrypted credential stored')).toBeVisible();
  expect(emailProviderRequests[0]).toEqual({
    kind: 'smtp',
    enabled: true,
    from_address: 'security@northstar.example',
    from_name: 'Northstar Security',
    smtp_url: 'smtps://mailer@smtp.northstar.example:465',
    api_url: null,
    credential: 'smtp-secret-not-returned',
  });
  const emailTemplateSection = page.getByRole('region', { name: 'Email templates' });
  await expect(emailTemplateSection).toBeVisible();
  await emailTemplateSection.getByLabel('Template subject').fill('Confirm your {{brand_name}} email');
  await emailTemplateSection.getByLabel('Introductory copy').fill('Hello {{user_email}}, verify your account.');
  await emailTemplateSection.getByRole('button', { name: 'Preview template' }).click();
  await expect(emailTemplateSection.getByRole('region', { name: 'Email template preview' }))
    .toContainText('Subject: Confirm your Northstar email');
  await emailTemplateSection.getByRole('button', { name: 'Save template' }).click();
  await expect(emailTemplateSection.getByRole('status')).toHaveText('Verify email template saved and audited.');
  expect(emailTemplateRequests[0]).toMatchObject({
    enabled: true,
    subject: 'Confirm your {{brand_name}} email',
    intro: 'Hello {{user_email}}, verify your account.',
  });
  await page.goto(`/dashboard?realm=${realm}&section=authentication`);
  const mfaPolicy = page.getByLabel('Multi-factor authentication');
  await mfaPolicy.click();
  await page.getByRole('option', { name: 'Require MFA for selected roles' }).click();
  await expect(page.getByText('Roles that must use multi-factor authentication')).toBeVisible();
  const savePolicy = page.getByRole('button', { name: 'Save sign-in policy' });
  await expect(page.getByText('Select at least one role before saving.', { exact: true })).toBeVisible();
  await expect(savePolicy).toBeDisabled();
  await page.getByLabel('Workspace user administrator').check();
  await page.getByLabel('Allow sign-in with an emailed code or link').check();
  await savePolicy.click();
  await expect(page.getByRole('status')).toHaveText('Authentication policy saved and audited.');
  expect(savedPolicy).toEqual({
    otp: 'role',
    otp_roles: ['workspace-user-admin-id'],
    verify_email: true,
    terms_required: false,
    reset_password_allowed: true,
    passwordless_email: true,
  });
  await page.goto(`/dashboard?realm=${realm}&section=security`);
  await expect(page.getByRole('heading', { name: 'Workspace security policy' })).toBeVisible();
  await expect(page.getByRole('article').filter({ hasText: 'Multi-factor authentication' }))
    .toContainText('Required for Workspace user administrator');
  await expect(page.getByRole('article').filter({ hasText: 'Verified email' })).toContainText('Required');
  await expect(page.getByRole('article').filter({ hasText: 'Recent security events' })).toContainText('0');
  await expect(page.getByText('Per-IP/global rate limiting and bot challenges')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Workspace sections' })
    .getByRole('link', { name: 'Security' })).not.toContainText('Planned');
  await expect(page.getByRole('link', { name: 'Configure sign-in requirements' }))
    .toHaveAttribute('href', `/dashboard?realm=${realm}&section=authentication`);
  await page.getByLabel('Minimum password length (bytes)').fill('11');
  await expect(page.getByRole('button', { name: 'Save security policy' })).toBeDisabled();
  await page.getByLabel('Minimum password length (bytes)').fill('14');
  await page.getByLabel('Password history').fill('13');
  await expect(page.getByRole('button', { name: 'Save security policy' })).toBeDisabled();
  await page.getByLabel('Password history').fill('5');
  await page.getByLabel('Required character types').fill('3');
  await page.getByRole('combobox', { name: 'Breached-password check' }).click();
  await page.getByRole('option', { name: 'On — refuse the password if the check is unavailable' }).click();
  await page.getByRole('button', { name: 'Save security policy' }).click();
  await expect(page.getByRole('status')).toHaveText('Workspace security policy saved and audited.');
  expect(savedSecurityPolicy).toEqual({
    password_min_bytes: 14, session_lifetime_minutes: 60, login_max_attempts: 5,
    login_window_minutes: 15, login_lockout_minutes: 15,
    password_min_character_classes: 3, password_history: 5, breached_password_check: 'fail_closed',
  });
  denySecurityControl = true;
  await page.reload();
  await expect(page.locator('p[role="alert"]'))
    .toHaveText('Viewing workspace security policy requires authentication-policy access.');
  await page.goto(`/dashboard?realm=${realm}`);
  await expect(page.getByRole('navigation', { name: 'Workspace sections' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Account profile' })).toHaveAttribute(
    'href',
    `/realms/${realm}/console/account`,
  );
  await expect(page.getByRole('button', { name: 'Hide menu' })).toHaveCount(0);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to workspace content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  for (const width of [375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const workspaceNavigation = page.getByRole('navigation', { name: 'Workspace sections' });
    if (width < 600) await expect(workspaceNavigation).toBeHidden();
    else await expect(workspaceNavigation).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({ width: 375, height: 900 });
  await expect(page.getByRole('navigation', { name: 'Workspace sections' })).toBeHidden();
  await page.getByRole('button', { name: 'Toggle navigation' }).click();
  await expect(page.getByRole('navigation', { name: 'Workspace sections' })).toBeVisible();
  const mobileDrawer = page.locator('#workspace-navigation .MuiDrawer-paper');
  await expect(mobileDrawer).toHaveCSS('top', '48px');
  await expect(mobileDrawer).toHaveCSS('height', '852px');
  await expect(mobileDrawer.getByRole('button', { name: 'Toggle navigation' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('navigation', { name: 'Workspace sections' })).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 900 });
  const workspaceNav = page.getByRole('navigation', { name: 'Workspace sections' });
  await expect(workspaceNav).toBeVisible();
  const drawerPaper = page.locator('#workspace-navigation .MuiDrawer-paper');
  await expect(drawerPaper).toHaveCSS('top', '48px');
  await expect(drawerPaper).toHaveCSS('height', '852px');
  const expandedSidebarBox = await drawerPaper.boundingBox();
  const expandedHeaderBox = await page.locator('.MuiAppBar-root').boundingBox();
  expect(expandedSidebarBox.y).toBe(48);
  expect(expandedHeaderBox.x).toBe(expandedSidebarBox.width);
  await expect(page.getByRole('button', { name: 'Toggle navigation' })).toBeVisible();
  const expandedMainX = (await page.getByRole('main').boundingBox()).x;
  await page.getByRole('button', { name: 'Toggle navigation' }).click();
  await expect(drawerPaper).toHaveCSS('width', '72px');
  const collapsedHeaderBox = await page.locator('.MuiAppBar-root').boundingBox();
  expect(collapsedHeaderBox.x).toBe(72);
  await expect(page.getByRole('searchbox', { name: 'Find a section' })).toHaveCount(0);
  await expect(workspaceNav.getByRole('link', { name: 'Home', exact: true })).toBeVisible();
  const collapsedMainX = (await page.getByRole('main').boundingBox()).x;
  expect(collapsedMainX).toBeLessThan(expandedMainX);
  await page.getByRole('button', { name: 'Toggle navigation' }).click();
  await expect(page.getByRole('searchbox', { name: 'Find a section' })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Find a section' }).fill('user');
  await page.getByRole('link', { name: 'User Management', exact: true }).click();
  await expect(page).toHaveURL(/section=users$/);
  await expect(page.getByText('jordan@example.test', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Workspace users' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Workspace users' })).toBeVisible();
  await page.getByText('Customer Portal / Development', { exact: true }).click();
  await page.getByRole('menuitem', { name: 'Stage', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`realm=${second}&section=users`));
  await expect(page.getByText('Customer Portal / Stage', { exact: true })).toBeVisible();
  await page.goto(`/dashboard?realm=${realm}&section=action-library`);
  await expect(page.getByRole('heading', { name: 'Webhook template library' })).toBeVisible();
  const templateRegion = page.getByRole('region', { name: 'Available webhook templates' });
  await expect(templateRegion.getByRole('article')).toHaveCount(5);
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.getByRole('navigation', { name: 'Workspace sections' })).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  expect(await templateRegion.evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length)).toBe(1);
  await page.setViewportSize({ width: 1440, height: 900 });
  expect(await templateRegion.evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length)).toBe(2);
  const registrationTemplate = page.getByRole('article').filter({
    has: page.getByRole('heading', { name: 'Before registration' }),
  });
  await registrationTemplate.getByRole('button', { name: 'Configure template' }).click();
  const configureDialog = page.getByRole('dialog', { name: 'Configure before registration webhook' });
  await configureDialog.getByLabel('HTTPS endpoint URL').fill('http://hooks.example.test/identity');
  await configureDialog.getByRole('button', { name: 'Create webhook' }).click();
  await expect(configureDialog.getByRole('alert')).toHaveText('Enter a valid public HTTPS endpoint URL without embedded credentials.');
  expect(hookCreateRequests).toHaveLength(0);
  await configureDialog.getByLabel('HTTPS endpoint URL').fill('https://hooks.example.test/identity');
  await configureDialog.getByLabel('Timeout (milliseconds)').fill('2500');
  await configureDialog.getByRole('button', { name: 'Create webhook' }).click();
  const librarySecretDialog = page.getByRole('dialog', { name: 'Save your new signing secret' });
  await expect(librarySecretDialog.getByLabel('Signing secret (shown once)')).toHaveValue('whsec_test_once');
  expect(hookCreateRequests).toEqual([
    { trigger: 'pre_registration', url: 'https://hooks.example.test/identity', timeout_ms: 2500 },
  ]);
  await librarySecretDialog.getByRole('button', { name: 'Done' }).click();
  await expect(registrationTemplate.getByText('Configured')).toBeVisible();

  await page.goto(`/dashboard?realm=${realm}&section=actions`);
  await expect(page.getByRole('heading', { name: 'Signed webhook triggers' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Actions submenu' }).getByText('Planned')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Before registration' })).toBeVisible();
  await page.getByRole('switch', { name: 'Disable Before registration' }).click();
  await expect(page.getByRole('status')).toHaveText('Trigger disabled.');
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel('HTTPS endpoint URL').fill('https://hooks.example.test/updated');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Webhook settings saved.');
  await page.getByRole('button', { name: 'Delivery history' }).click();
  await expect(page.getByRole('table', { name: 'Webhook delivery history' })).toContainText('delivered');
  await page.getByRole('button', { name: 'Rotate secret' }).click();
  const rotateDialog = page.getByRole('dialog', { name: 'Rotate signing secret?' });
  await rotateDialog.getByRole('button', { name: 'Rotate secret' }).click();
  const rotatedSecretDialog = page.getByRole('dialog', { name: 'Save your new signing secret' });
  await expect(rotatedSecretDialog.getByLabel('Signing secret (shown once)')).toHaveValue('whsec_rotated_once');
  await rotatedSecretDialog.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  const deleteDialog = page.getByRole('dialog', { name: 'Delete webhook trigger?' });
  await deleteDialog.getByRole('button', { name: 'Delete trigger' }).click();
  await expect(page.getByRole('heading', { name: 'No webhook triggers configured' })).toBeVisible();
  await page.goto(`/dashboard?realm=${realm}&section=action-forms`);
  await expect(page.getByRole('heading', { name: 'Hosted sign-in forms' })).toBeVisible();
  await expect(page.getByText('Planned — not yet available')).toHaveCount(0);
  await page.getByRole('button', { name: 'Create first form' }).click();
  const formDialog = page.getByRole('dialog', { name: 'Create form' });
  await formDialog.getByLabel('Form name').fill('Profile details');
  await formDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(formDialog).toBeVisible();
  await formDialog.getByRole('group', { name: 'Field 1' }).getByLabel('Label').fill('Job title');
  await expect(formDialog.getByRole('group', { name: 'Field 1' }).getByLabel('Key')).toHaveValue('job_title');
  await formDialog.getByRole('button', { name: 'Add field' }).click();
  const secondField = formDialog.getByRole('group', { name: 'Field 2' });
  await secondField.getByLabel('Label').fill('Team');
  await secondField.getByRole('combobox', { name: 'Type' }).click();
  await page.getByRole('option', { name: 'Select' }).click();
  await secondField.getByLabel('Key').fill('job_title');
  await secondField.getByLabel('Options (one per line)').fill('Sales\nEngineering');
  await formDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(formDialog.getByRole('alert')).toHaveText('Each field needs its own key.');
  await secondField.getByLabel('Key').fill('team');
  await secondField.getByLabel('Required').check();
  await formDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Form created. Turn it on when it is ready for users.');
  expect(formRequests.at(-1)).toEqual({ method: 'POST', body: { name: 'Profile details', description: '', fields: [
    { key: 'job_title', label: 'Job title', type: 'text', required: false },
    { key: 'team', label: 'Team', type: 'select', required: true, options: ['Sales', 'Engineering'] },
  ] } });
  const formCard = page.getByRole('article', { name: 'Profile details' });
  await expect(formCard).toContainText('Version 1');
  await formCard.getByRole('switch', { name: 'Turn on Profile details' }).click();
  await expect(page.getByRole('status')).toHaveText('Form turned on. Users are asked at their next sign-in.');
  expect(formRequests.at(-1)).toEqual({ method: 'PATCH', body: { enabled: true } });
  await formCard.getByRole('button', { name: 'Edit' }).click();
  const editDialog = page.getByRole('dialog', { name: 'Edit form' });
  await expect(editDialog.getByText('Changing its fields asks every user again')).toBeVisible();
  await editDialog.getByRole('button', { name: 'Remove: Field 2' }).click();
  await editDialog.getByRole('button', { name: 'Add field' }).click();
  await editDialog.getByRole('group', { name: 'Field 2' }).getByLabel('Label').fill('I accept the terms');
  await editDialog.getByRole('group', { name: 'Field 2' }).getByLabel('Key').fill('terms');
  await editDialog.getByRole('group', { name: 'Field 2' }).getByRole('combobox', { name: 'Type' }).click();
  await page.getByRole('option', { name: 'Checkbox' }).click();
  await editDialog.getByLabel('Must be ticked to continue').check();
  await editDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Form saved.');
  await expect(formCard).toContainText('Version 2');
  await expect(formCard).toContainText('Job title, I accept the terms *');
  await formCard.getByRole('button', { name: 'Responses' }).click();
  const answers = page.getByRole('region', { name: 'Responses: Profile details' });
  await expect(answers.getByRole('row').nth(1)).toContainText('jordan');
  await expect(answers.getByRole('row').nth(1)).toContainText('Engineer');
  await expect(answers.getByRole('row').nth(1)).toContainText('Yes');
  await formCard.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('dialog', { name: 'Delete form?' }).getByRole('button', { name: 'Delete form' }).click();
  await expect(page.getByRole('heading', { name: 'No forms yet' })).toBeVisible();

  // Notification triggers: dead letters, retry and resume.
  managedHooks = [{ id: 'hook-two', trigger: 'post_registration', url: 'https://hooks.example.test/registered', timeout_ms: 2000, enabled: true, paused: true, paused_reason: 'failures', created_at: '2026-11-12T00:00:00Z', updated_at: '2026-11-12T00:00:00Z' }];
  await page.goto(`/dashboard?realm=${realm}&section=actions`);
  const notifyCard = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'After registration' }) });
  await expect(notifyCard.getByText('Paused after failures')).toBeVisible();
  await notifyCard.getByRole('button', { name: 'Delivery history' }).click();
  const queueTable = page.getByRole('table', { name: 'Webhook delivery queue' });
  await expect(queueTable).toContainText('Dead letter');
  await expect(queueTable).toContainText('http_error (500)');
  await queueTable.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('status')).toHaveText('Delivery requeued. Resume the trigger to send it.');
  expect(hookRetries).toEqual(['/hook-two/queue/delivery-one/retry']);
  await expect(queueTable).toContainText('Pending');
  await notifyCard.getByRole('button', { name: 'Resume deliveries' }).click();
  await expect(page.getByRole('status')).toHaveText('Deliveries resumed.');
  await expect(notifyCard.getByText('Paused after failures')).toHaveCount(0);
  await expect(notifyCard.getByRole('button', { name: 'Pause deliveries' })).toBeVisible();

  // Versioned code actions: draft, review, publish.
  await page.goto(`/dashboard?realm=${realm}&section=action-code`);
  await expect(page.getByRole('heading', { name: 'Code actions' })).toBeVisible();
  await expect(page.getByText('Isolated runtime active')).toBeVisible();
  await page.getByRole('button', { name: 'New code action' }).click();
  const actionDialog = page.getByRole('dialog', { name: 'New code action' });
  await actionDialog.getByLabel('Name').fill('Login gate');
  await actionDialog.getByLabel('Timeout (milliseconds)').fill('50');
  await actionDialog.getByRole('button', { name: 'Create' }).click();
  await expect(actionDialog).toBeVisible();
  expect(codeRequests).toHaveLength(0);
  await actionDialog.getByLabel('Timeout (milliseconds)').fill('1500');
  await actionDialog.getByRole('button', { name: 'Create' }).click();
  expect(codeRequests.at(-1)).toEqual({ method: 'POST', path: '', body: { name: 'Login gate', trigger: 'pre_registration', timeout_ms: 1500 } });
  const actionCard = page.getByRole('article', { name: 'Login gate' });
  await expect(actionCard).toContainText('Not published');
  await actionCard.getByRole('button', { name: 'New version' }).click();
  const versionDialog = page.getByRole('dialog', { name: 'New version' });
  await expect(versionDialog.getByLabel('WebAssembly text')).toHaveValue(/export "run"/);
  await versionDialog.getByLabel('Notes for reviewers').fill('Adds tier claim');
  await versionDialog.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('status')).toHaveText('Draft version saved. Submit it for review when ready.');
  const version = actionCard.getByRole('region', { name: 'Version 1' });
  await expect(version).toContainText('Draft');
  await version.getByRole('button', { name: 'Submit for review' }).click();
  await expect(version).toContainText('In review');
  await version.getByRole('button', { name: 'Approve' }).click();
  await version.getByRole('button', { name: 'Publish' }).click();
  await expect(actionCard).toContainText('Live version 1');
  expect(codeRequests.filter(entry => entry.path.startsWith('/action-one/versions/')).map(entry => entry.path.split('/').at(-1))).toEqual(['submit', 'approve', 'publish']);
  await actionCard.getByRole('switch', { name: 'Disable Login gate' }).click();
  await expect(page.getByRole('status')).toHaveText('Code action disabled. It no longer runs.');
  expect(JSON.stringify(codeRequests)).not.toContain('whsec_');

  // Event streams (GAP-LOGSTREAM): create, secret display, test event, dead-letter retry, resume, rotate, delete.
  await page.goto(`/dashboard?realm=${realm}&section=streams`);
  await expect(page.getByRole('heading', { name: 'Event streams & log sinks' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Workspace sections' }).getByRole('link', { name: 'Event Streams' })).not.toContainText('Planned');
  await expect(page.getByRole('heading', { name: 'No event streams configured' })).toBeVisible();
  await page.getByRole('button', { name: 'Add first event stream' }).click();
  const streamDialog = page.getByRole('dialog', { name: 'Add event stream' });
  await streamDialog.getByLabel('Stream name').fill('SIEM Sink');
  await streamDialog.getByLabel('HTTPS endpoint URL').fill('http://siem.example.test/events');
  await streamDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(streamDialog.getByRole('alert')).toHaveText('Use a public HTTPS endpoint and a timeout between 100 and 5000 milliseconds.');
  expect(streamCreateRequests).toHaveLength(0);
  await streamDialog.getByLabel('HTTPS endpoint URL').fill('https://siem.example.test/events');
  await streamDialog.getByLabel('Timeout (milliseconds)').fill('2500');
  await streamDialog.getByLabel('Security & policy').check();
  await streamDialog.getByRole('button', { name: 'Save', exact: true }).click();
  const streamSecretDialog = page.getByRole('dialog', { name: 'Save your new signing secret' });
  await expect(streamSecretDialog.getByLabel('Signing secret (shown once)')).toHaveValue('stsec_test_once');
  expect(streamCreateRequests).toEqual([
    { name: 'SIEM Sink', url: 'https://siem.example.test/events', categories: ['authentication', 'user_lifecycle', 'security'], timeout_ms: 2500 },
  ]);
  await streamSecretDialog.getByRole('button', { name: 'Done' }).click();
  const streamCard = page.getByRole('article', { name: 'SIEM Sink' });
  await expect(streamCard.getByText('Paused after failures')).toBeVisible();
  await streamCard.getByRole('button', { name: 'Send test event' }).click();
  await expect(page.getByRole('status')).toHaveText('Test event queued. Resume the stream to deliver it.');
  await streamCard.getByRole('button', { name: 'Delivery history' }).click();
  await expect(page.getByRole('table', { name: 'Stream delivery history' })).toContainText('user.created');
  const streamQueueTable = page.getByRole('table', { name: 'Stream delivery queue' });
  await expect(streamQueueTable).toContainText('Dead letter');
  await expect(streamQueueTable).toContainText('http_error (502)');
  await streamQueueTable.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('status')).toHaveText('Delivery requeued. Resume the stream to send it.');
  expect(streamRetries).toEqual(['/stream-one/queue/stream-delivery-one/retry']);
  await streamCard.getByRole('button', { name: 'Resume deliveries' }).click();
  await expect(page.getByRole('status')).toHaveText('Stream deliveries resumed.');
  await expect(streamCard.getByText('Paused after failures')).toHaveCount(0);
  await streamCard.getByRole('button', { name: 'Rotate secret' }).click();
  await page.getByRole('dialog', { name: 'Rotate signing secret?' }).getByRole('button', { name: 'Rotate secret' }).click();
  const rotatedStreamDialog = page.getByRole('dialog', { name: 'Save your new signing secret' });
  await expect(rotatedStreamDialog.getByLabel('Signing secret (shown once)')).toHaveValue('stsec_rotated_once');
  await rotatedStreamDialog.getByRole('button', { name: 'Done' }).click();
  await streamCard.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('dialog', { name: 'Delete event stream?' }).getByRole('button', { name: 'Delete stream' }).click();
  await expect(page.getByRole('heading', { name: 'No event streams configured' })).toBeVisible();

  await page.goto(`/dashboard?realm=${realm}&section=settings`);
  await expect(page.getByRole('heading', { name: 'Workspace environments', level: 1 })).toBeVisible();
  await expect(page.getByText('Current environment: Development')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Manage workspace environments' })).toHaveAttribute('href', '/workspaces/99999999-2222-4333-8444-555555555555');
  await page.route(`**/api-backend/realms/*/buyer-api/summary`, (route) => route.fulfill({ status: 403 }));
  for (const section of ['applications', 'billing']) {
    await page.goto(`/dashboard?realm=${realm}&section=${section}`);
    await expect(page.getByRole('heading', { name: 'Workspace owner access required' })).toBeVisible();
    await expect(page.getByRole('button', { name: /create secure application|request essentials/i })).toHaveCount(0);
  }
});

test('owner dashboard requires sign-in when the identity API has no browser session', async ({ page }) => {
  const realm = '9c77f48e-10c6-4d58-a49e-e0668c887f74';
  await page.route(`**/api-backend/realms/${realm}/admin-api/scopes`, (route) => route.fulfill({
    status: 401,
    contentType: 'text/plain',
    body: 'browser login required',
  }));
  await page.goto(`/dashboard?realm=${realm}`);
  await expect(page.getByRole('heading', { name: 'Sign in to your workspace' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Workspace sections' })).toHaveCount(0);
  await expect(page.locator('#workspace-navigation')).toHaveCount(0);
  // Sign-in is consolidated on the canonical /login page; it must keep the protected destination.
  await expect(page.getByRole('link', { name: 'Sign in', exact: true }))
    .toHaveAttribute('href', `/login?return_to=${encodeURIComponent(`/dashboard?realm=${realm}`)}`);
});

test('live owner dashboard reads workspace data from the disposable identity API', async ({ page, context, baseURL }) => {
  test.skip(!process.env.WEB_TEST_REALM || !process.env.WEB_TEST_SESSION, 'Requires the disposable API fixture');
  await context.addCookies([{
    name: 'identity_session', value: process.env.WEB_TEST_SESSION, url: baseURL,
    httpOnly: true, secure: false, sameSite: 'Lax',
  }]);
  const apiResponses = [];
  let liveSummary = null;
  page.on('response', async response => {
    if (new URL(response.url()).pathname.startsWith('/api-backend/realms/')) {
      const path = new URL(response.url()).pathname;
      const result = { path, status: response.status() };
      if (path.endsWith('/buyer-api/summary') && response.status() === 200) {
        liveSummary = await response.json();
      }
      apiResponses.push(result);
    }
  });

  const realm = process.env.WEB_TEST_REALM;
  await page.goto(`/dashboard?realm=${realm}`);
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  // Workspace switcher shows the fixture's live workspace name and environment from the API.
  await expect(page.getByRole('button', { name: 'Project Alpha / Development', exact: true })).toBeVisible();
  await expect.poll(() => liveSummary).not.toBeNull();
  await expect(page.getByRole('article').filter({ hasText: 'Organizations' })
    .getByText(String(liveSummary.organizations), { exact: true })).toBeVisible();
  await expect(page.getByRole('article').filter({ hasText: 'Applications' }).getByText('1', { exact: true })).toBeVisible();

  await page.goto(`/dashboard?realm=${realm}&section=activity`);
  await expect(page.getByRole('heading', { name: 'Daily active users' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'User retention' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Signups' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Failed logins' })).toBeVisible();

  await page.goto(`/dashboard?realm=${realm}&section=branding`);
  await expect(page.getByLabel('Brand name')).toHaveValue('Northstar');
  const dashboardLogo = page.getByRole('img', { name: 'Northstar logo' });
  await expect(dashboardLogo).toBeVisible();
  await expect.poll(() => dashboardLogo.evaluate(image => image.naturalWidth)).toBe(1);
  await page.getByLabel('Choose PNG logo').setInputFiles({
    name: 'northstar.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNQaDjwHwAEhAJgikCezQAAAABJRU5ErkJggg==', 'base64'),
  });
  const logoUpload = page.waitForResponse(response =>
    new URL(response.url()).pathname.endsWith('/buyer-api/branding/logo'));
  await page.getByRole('button', { name: 'Upload logo' }).click();
  const logoResponse = await logoUpload;
  expect(logoResponse.status()).toBe(201);
  const uploadedLogo = await logoResponse.json();
  expect(uploadedLogo.logo_url).toMatch(/^\/browser\/login-assets\/[0-9a-f-]{36}$/i);
  await expect(page.getByRole('status')).toHaveText('Logo uploaded and audited.');
  await expect(page.getByRole('img', { name: 'Northstar logo' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Custom login domains' })).toBeVisible();
  await expect(page.getByText('localhost', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Verify DNS and TLS' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'localhost' })).toContainText('DNS and TLS verified');
  await page.goto(`/dashboard?realm=${realm}&section=authentication`);
  await expect(page.getByRole('combobox', { name: 'Multi-factor authentication' }))
    .toHaveText('Require MFA for selected roles');
  await expect(page.getByRole('checkbox', { name: 'Viewer', exact: true })).toBeChecked();
  await expect(page.getByRole('heading', { name: 'Social and OIDC connections' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Test OIDC' })).toBeVisible();
  await page.goto(`/dashboard?realm=${realm}&section=security`);
  await expect(page.getByRole('heading', { name: 'Workspace security policy' })).toBeVisible();
  await expect(page.getByRole('article').filter({ hasText: 'Multi-factor authentication' }))
    .toContainText('Required for Viewer');
  await expect(page.getByLabel('Minimum password length (bytes)')).toHaveValue('12');
  await expect(page.getByLabel('Session lifetime (minutes)')).toHaveValue('60');
  await expect(page.getByLabel('Failed logins before lockout')).toHaveValue('5');
  await expect(page.getByText('Per-IP/global rate limiting and bot challenges')).toBeVisible();

  expect(apiResponses.some(response => response.path.endsWith('/admin-api/scopes') && response.status === 200)).toBe(true);
  expect(apiResponses.some(response => response.path.endsWith('/buyer-api/summary') && response.status === 200)).toBe(true);
  expect(apiResponses.some(response => response.path.endsWith('/buyer-api/branding') && response.status === 200)).toBe(true);
  expect(apiResponses.some(response => response.path.endsWith('/buyer-api/authentication-policy') && response.status === 200)).toBe(true);
  expect(apiResponses.some(response => response.path.endsWith('/buyer-api/authentication-roles') && response.status === 200)).toBe(true);
  expect(apiResponses.some(response => response.path.endsWith('/buyer-api/connections') && response.status === 200)).toBe(true);
  expect(apiResponses.filter(response => response.path.endsWith('/buyer-api/authentication-policy') && response.status === 200).length).toBeGreaterThanOrEqual(2);
  expect(apiResponses.some(response => response.path.endsWith('/buyer-api/security-policy') && response.status === 200)).toBe(true);
});

test('application test login requires matching state and consumes its verifier once', async ({ page }) => {
  const realm = '9c77f48e-10c6-4d58-a49e-e0668c887f74';
  let exchanges = 0;
  await page.route(`**/realms/${realm}/protocol/openid-connect/token`, route => {
    exchanges++;
    expect(new URLSearchParams(route.request().postData()).get('code_verifier')).toBe('fixture-verifier');
    return route.fulfill({ json: { access_token: 'disposable-test-token', refresh_token: 'disposable-refresh-token' } });
  });
  await page.route(`**/realms/${realm}/protocol/openid-connect/userinfo`, route => {
    expect(route.request().headers().authorization).toBe('Bearer disposable-test-token');
    return route.fulfill({ json: { sub: 'fixture-user' } });
  });
  await page.route(`**/realms/${realm}/protocol/openid-connect/revoke`, route => {
    expect(new URLSearchParams(route.request().postData()).get('token')).toBe('disposable-refresh-token');
    return route.fulfill({ status: 200 });
  });
  await page.goto('/dashboard');
  const save = () => page.evaluate(realm => {
    sessionStorage.setItem('identity.dashboard.test-login', JSON.stringify({
      realm, client: 'fixture-client', state: 'expected-state', verifier: 'fixture-verifier', started: Date.now(),
    }));
  }, realm);
  await save();
  await page.goto('/dashboard/test-login?code=fixture-code&state=wrong-state');
  await expect(page.getByRole('status')).toHaveText(/Test login failed/);
  expect(exchanges).toBe(0);
  await save();
  await page.goto('/dashboard/test-login?code=fixture-code&state=expected-state');
  await expect(page.getByRole('status')).toHaveText(/Authorization code, PKCE, and UserInfo checks passed/);
  await expect(page).toHaveURL(/\/dashboard\/test-login$/);
  await page.reload();
  await expect(page.getByRole('status')).toHaveText(/Test login failed/);
  expect(exchanges).toBe(1);
});

test('live HTTPS application test login completes consent, PKCE, UserInfo, and cleanup', async ({ page, context, baseURL }) => {
  test.skip(!process.env.WEB_TEST_REALM || !process.env.WEB_TEST_SESSION, 'Requires the disposable HTTPS fixture');
  await context.addCookies([{
    name: 'identity_session', value: process.env.WEB_TEST_SESSION, url: baseURL,
    httpOnly: true, secure: true, sameSite: 'Lax',
  }]);
  const realm = process.env.WEB_TEST_REALM;
  await page.goto(`/browser/login?return_to=${encodeURIComponent(`/realms/${realm}/protocol/openid-connect/auth?client_id=${process.env.WEB_TEST_CLIENT_ID}`)}`);
  const logo = page.getByRole('img', { name: 'Northstar' });
  await expect(logo).toHaveAttribute('src', /^\/browser\/login-assets\/[0-9a-f-]{36}$/i);
  await expect.poll(() => logo.evaluate(image => image.naturalWidth)).toBe(1);
  await page.goto(`/dashboard?realm=${process.env.WEB_TEST_REALM}&section=applications`);
  await page.getByRole('group', { name: 'Applications submenu' })
    .getByRole('link', { name: 'Application Profile', exact: true }).click();
  await page.getByText('Manage live-browser-fixture', { exact: true }).click();
  await page.getByRole('button', { name: 'Run test login' }).click();
  // Consent is rendered by Next.js/MUI from the live API's screen data (UI-01).
  await expect(page).toHaveURL(/\/browser\/consent\?return_to=/);
  await expect(page.getByRole('heading', { name: /^Authorize / })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveClass(/MuiButton-contained/);
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Authorization code, PKCE, and UserInfo checks passed.');
  await expect(page).toHaveURL(/\/dashboard\/test-login$/);
});
