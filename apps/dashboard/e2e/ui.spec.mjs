import { test, expect } from '@playwright/test';

const realm = '11111111-2222-4333-8444-555555555555';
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

test('API documentation link opens Swagger UI through the frontend proxy', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'API documentation', exact: true }).click();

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
  await expect(page.getByRole('link', { name: 'Create a workspace' })).toHaveAttribute('href', '/plans');
});

test('plans page gives existing buyers an email and password sign-in path', async ({ page }) => {
  let submitted = '';
  await page.route('**/browser/buyer-login', async route => {
    submitted = route.request().postData() ?? '';
    await route.fulfill({ status: 401, contentType: 'text/plain', body: 'invalid credentials' });
  });
  await page.goto('/plans');
  await page.getByRole('link', { name: 'Sign in to your workspace' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to your workspace' })).toBeVisible();
  await page.getByLabel('Work email').fill('buyer@example.test');
  await page.getByLabel('Password').fill('Buyer-password-fixture-123!');
  await page.getByRole('button', { name: 'Sign in and choose workspace' }).click();
  await expect(page.getByText('invalid credentials', { exact: true })).toBeVisible();
  expect(new URLSearchParams(submitted).get('email')).toBe('buyer@example.test');
  expect(new URLSearchParams(submitted).get('password')).toBe('Buyer-password-fixture-123!');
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

test('workspace chooser offers creation when the signed-in buyer has no workspaces', async ({ page }) => {
  await page.route('**/api-backend/buyer-api/workspaces', route => route.fulfill({ json: {
    tenant: 'sample-workspace',
    workspaces: [],
  } }));
  await page.goto('/workspaces');
  await expect(page.getByRole('alert').filter({ hasText: 'No workspaces are available' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Create workspace' })).toHaveAttribute('href', '/plans');
});

test('public home explains the workspace-to-API buyer path and links to plans and dashboard sign-in', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Every sign-in. Every user. One identity platform./i })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Connect your product to identity' })).toBeVisible();
  await expect(page.getByText('Authorization Code + PKCE', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Start building', exact: true })).toHaveAttribute('href', '/plans');
  await expect(page.getByRole('link', { name: 'Log in', exact: true })).toHaveAttribute('href', '/buyer-login');
  await expect(page.getByRole('link', { name: 'Operator setup' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Compare plans' })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});

test('plan selection creates a workspace through the onboarding API and requires email verification', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/plans');
  await expect(page.getByRole('heading', { name: 'Plans for your product.' })).toBeVisible();
  await expect(page.getByRole('note')).toContainText('Checkout setup is incomplete');
  await expect(page.getByRole('heading', { name: 'What the dashboard can manage' })).toBeVisible();
  for (const tier of ['Free', 'Essentials', 'Professional', 'Enterprise']) {
    await expect(page.getByRole('link', { name: `Select ${tier}` })).toBeVisible();
  }
  await expect(page.getByText(/\$35/).first()).toBeVisible();
  await expect(page.getByText(/\$240/).first()).toBeVisible();

  await page.getByRole('link', { name: 'Select Essentials' }).click();
  await expect(page).toHaveURL(/\/signup\/owner\?plan=essentials$/);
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
    new RegExp(`/browser/login\\?return_to=.*${realm}`),
  );
});

test('email verification completion gives workspace owners an explicit sign-in action', async ({ page }) => {
  await page.goto('/email-verified?mode=buyer');

  await expect(page.getByRole('heading', { name: 'Email verified' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('Your email address is verified');
  await expect(page.getByRole('link', { name: 'Log in to your workspace' })).toHaveAttribute('href', '/buyer-login');
});

test('email verification completion keeps a validated application sign-in return target', async ({ page }) => {
  const returnTo = '/realms/00000000-0000-4000-8000-000000000001/protocol/openid-connect/auth?client_id=app&response_type=code';
  await page.goto(`/email-verified?mode=browser&return_to=${encodeURIComponent(returnTo)}`);

  await expect(page.getByRole('heading', { name: 'Email verified' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Continue to sign in' })).toHaveAttribute(
    'href',
    `/browser/login?return_to=${encodeURIComponent(returnTo)}`,
  );
});

test('owner dashboard reads scoped organization and user data from the identity APIs', async ({ page }) => {
  const realm = '9c77f48e-10c6-4d58-a49e-e0668c887f74';
  const second = 'c7fc21ab-8514-4bcf-b899-e7b0097cf4a7';
  let production = false;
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
      mau, mau_quota: 1000, applications: 1, organizations: 2, recent_security_events: 0,
    }),
  }));
  await page.route(`**/api-backend/realms/*/buyer-api/applications`, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify([{ id: '7b5f1e0f-b7c8-4c9d-93e3-1eb4eaa6c8a1', client_id: 'example-web', confidential: true, enabled: true, revision: 0, scope_assignments: [], redirect_uris: ['https://app.example.test/callback'], post_logout_redirect_uris: [] }]),
  }));
  await page.route('**/api-backend/realms/*/buyer-api/application-scopes', route => route.fulfill({ json: [] }));
  await page.route('**/api-backend/realms/*/buyer-api/connections', route => route.fulfill({ json: [] }));
  let savedPolicy = { otp: 'conditional', otp_roles: [], verify_email: true, terms_required: false, reset_password_allowed: true };
  let savedSecurityPolicy = {
    password_min_bytes: 12, session_lifetime_minutes: 60, login_max_attempts: 5,
    login_window_minutes: 15, login_lockout_minutes: 15,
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
  await page.locator('summary').filter({ hasText: 'Notifications' }).click();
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
  const applicationMenu = page.getByRole('navigation', { name: 'Applications submenu' });
  for (const label of ['Application', 'APIs', 'SSO Integration', 'Application Profile']) {
    await expect(applicationMenu.getByRole('link', { name: label, exact: true })).toBeVisible();
  }
  await expect(page.getByRole('heading', { name: 'Register an application' })).toBeVisible();
  for (const label of ['Application ID', 'Callback URL', 'Logout URL (optional)']) {
    await expect(page.getByRole('textbox', { name: label })).toBeVisible();
  }
  expect(await page.locator('input[name="client_id"]').evaluate(input => {
    const outlinedInput = input.closest('.MuiOutlinedInput-root');
    return outlinedInput?.querySelectorAll('.MuiOutlinedInput-notchedOutline').length ?? 0;
  })).toBe(1);
  await applicationMenu.getByRole('link', { name: 'APIs', exact: true }).click();
  await expect(page).toHaveURL(/section=apis$/);
  await expect(page.getByRole('heading', { name: 'API access' })).toBeVisible();
  await applicationMenu.getByRole('link', { name: 'SSO Integration', exact: true }).click();
  await expect(page).toHaveURL(/section=sso$/);
  await expect(page.getByRole('heading', { name: 'Single sign-on integrations' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'OIDC connections' })).toBeVisible();
  await applicationMenu.getByRole('link', { name: 'Application Profile', exact: true }).click();
  await expect(page).toHaveURL(/section=application-profile$/);
  await page.getByText('Manage example-web').click();
  await expect(page.getByLabel('Callback URLs, one per line')).toHaveValue('https://app.example.test/callback');
  await expect(page.getByRole('button', { name: 'Rotate client secret' })).toBeVisible();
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
    if (width < 900) await expect(workspaceNavigation).toBeHidden();
    else await expect(workspaceNavigation).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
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
  await page.goto(`/dashboard?realm=${realm}&section=authentication`);
  const mfaPolicy = page.getByLabel('Multi-factor authentication');
  await mfaPolicy.click();
  await page.getByRole('option', { name: 'Require MFA for selected roles' }).click();
  await expect(page.getByText('Roles that must use multi-factor authentication')).toBeVisible();
  const savePolicy = page.getByRole('button', { name: 'Save sign-in policy' });
  await expect(page.getByText('Select at least one role before saving.', { exact: true })).toBeVisible();
  await expect(savePolicy).toBeDisabled();
  await page.getByLabel('Workspace user administrator').check();
  await savePolicy.click();
  await expect(page.getByRole('status')).toHaveText('Authentication policy saved and audited.');
  expect(savedPolicy).toEqual({
    otp: 'role',
    otp_roles: ['workspace-user-admin-id'],
    verify_email: true,
    terms_required: false,
    reset_password_allowed: true,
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
  await page.getByRole('button', { name: 'Save security policy' }).click();
  await expect(page.getByRole('status')).toHaveText('Workspace security policy saved and audited.');
  expect(savedSecurityPolicy).toEqual({
    password_min_bytes: 14, session_lifetime_minutes: 60, login_max_attempts: 5,
    login_window_minutes: 15, login_lockout_minutes: 15,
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
    if (width < 900) await expect(workspaceNavigation).toBeHidden();
    else await expect(workspaceNavigation).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({ width: 375, height: 900 });
  await expect(page.getByRole('navigation', { name: 'Workspace sections' })).toBeHidden();
  await page.getByRole('button', { name: 'Toggle navigation' }).click();
  await expect(page.getByRole('navigation', { name: 'Workspace sections' })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByRole('navigation', { name: 'Workspace sections' })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Find a section' }).fill('user');
  await page.getByRole('link', { name: 'User Management', exact: true }).click();
  await expect(page).toHaveURL(/section=users$/);
  await expect(page.getByText('jordan@example.test', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Workspace users' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Workspace users' })).toBeVisible();
  await page.getByText('Customer Portal / Development', { exact: true }).click();
  await page.getByRole('link', { name: 'Stage' }).click();
  await expect(page).toHaveURL(new RegExp(`realm=${second}&section=users`));
  await expect(page.getByText('Customer Portal / Stage', { exact: true })).toBeVisible();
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
  await expect(page.getByRole('link', { name: 'Sign in', exact: true })).toHaveAttribute('href', /browser\/login/);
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
  await expect(page.getByText('tenant-a / Primary · Development', { exact: true })).toBeVisible();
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
  await expect(page.getByLabel('Multi-factor authentication')).toHaveValue('role');
  await expect(page.getByRole('checkbox', { name: 'Viewer', exact: true })).toBeChecked();
  await expect(page.getByRole('heading', { name: 'OIDC connections' })).toBeVisible();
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

test('plans stay within a narrow mobile viewport', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/plans');
  await expect(page.getByRole('link', { name: 'Select Free' })).toBeVisible();
  const dimensions = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);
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
  await page.goto(`/browser/login?return_to=${encodeURIComponent(`/realms/${realm}/protocol/openid-connect/auth?client_id=live-browser-fixture`)}`);
  const logo = page.getByRole('img', { name: 'Northstar' });
  await expect(logo).toHaveAttribute('src', /^\/browser\/login-assets\/[0-9a-f-]{36}$/i);
  await expect.poll(() => logo.evaluate(image => image.naturalWidth)).toBe(1);
  await page.goto(`/dashboard?realm=${process.env.WEB_TEST_REALM}&section=applications`);
  await page.getByRole('navigation', { name: 'Applications submenu' })
    .getByRole('link', { name: 'Application Profile', exact: true }).click();
  await page.getByText('Manage live-browser-fixture', { exact: true }).click();
  await page.getByRole('button', { name: 'Run test login' }).click();
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Authorization code, PKCE, and UserInfo checks passed.');
  await expect(page).toHaveURL(/\/dashboard\/test-login$/);
});
