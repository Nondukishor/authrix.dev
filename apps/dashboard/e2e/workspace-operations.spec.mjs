import { test, expect } from '@playwright/test';

const realm = '9c77f48e-10c6-4d58-a49e-e0668c887f74';
const root = 'b7dbfdd2-7944-44d5-8f18-a3e2ef22d7d9';

async function setupWorkspaceMocks(page) {
  const state = {
    streams: [],
    hooks: [
      {
        id: 'hk-1',
        trigger: 'post_login',
        url: 'https://policy.example.com/login',
        timeout_ms: 2000,
        enabled: true,
        paused: false,
        paused_reason: null,
        created_at: '2026-11-26T00:00:00Z',
        updated_at: '2026-11-26T00:00:00Z',
      },
    ],
    forms: [
      {
        id: 'fm-1',
        name: 'Compliance intake',
        description: 'Collect department',
        fields: [{ key: 'dept', label: 'Department', type: 'text', required: true }],
        version: 2,
        enabled: true,
        responses: 4,
        created_at: '2026-11-26T00:00:00Z',
        updated_at: '2026-11-26T00:00:00Z',
      },
    ],
    themes: [
      {
        id: 'th-1',
        name: 'Acme Dark',
        version: '1.2.0',
        locales: ['en'],
        has_logo: false,
        has_favicon: false,
        selected_by: [],
      },
    ],
    actions: [
      {
        id: 'act-1',
        name: 'Tenant gate',
        trigger: 'post_login',
        timeout_ms: 500,
        enabled: true,
        active_version: 1,
      },
    ],
    activeTheme: null,
  };

  const json = (route, body, status = 200) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

  await page.route('**/api-backend/realms/*/admin-api/scopes', (route) =>
    json(route, [
      {
        organization_id: root,
        name: 'Example Workspace',
        permissions: [
          { permission: 'admin:users:read', subtree: true },
          { permission: 'admin:audit:read', subtree: true },
          { permission: 'admin:authentication:manage', subtree: true },
        ],
      },
    ]),
  );
  await page.route(`**/api-backend/realms/*/admin-api/orgs/${root}/organizations`, (route) =>
    json(route, [{ id: root, parent_id: null, name: 'Example Workspace', depth: 0 }]),
  );
  await page.route(`**/api-backend/realms/*/admin-api/orgs/${root}/users`, (route) =>
    json(route, []),
  );
  await page.route('**/api-backend/realms/*/buyer-api/summary', (route) =>
    json(route, {
      tenant_id: 't-1',
      realm_id: realm,
      workspace_name: 'Example Workspace',
      selected_plan: 'free',
      effective_plan: 'free',
      mau: 12,
      mau_quota: 25000,
      recent_security_events: 2,
      billing_status: 'none',
      checkout_enabled: false,
    }),
  );
  await page.route('**/api-backend/realms/*/buyer-api/applications', (route) => json(route, []));
  await page.route('**/api-backend/realms/*/buyer-api/environments', (route) =>
    json(route, {
      tenant: 't-1',
      workspace_id: 'ws-1',
      workspace_name: 'Example Workspace',
      can_manage: true,
      can_create_production: true,
      environments: [{ id: realm, name: 'primary-development', environment: 'development' }],
    }),
  );
  await page.route('**/api-backend/realms/*/buyer-api/application-scopes', (route) =>
    json(route, []),
  );
  await page.route('**/api-backend/realms/*/buyer-api/activity-summary', (route) =>
    json(route, { total_users: 42, applications: 3, apis: 1, connections: 2 }),
  );
  await page.route('**/api-backend/realms/*/buyer-api/activity-analytics', (route) =>
    json(route, {
      daily: [
        { day: '2026-11-25', daily_active_users: 10, signups: 2, failed_logins: 4 },
        { day: '2026-11-26', daily_active_users: 14, signups: 3, failed_logins: 12 },
      ],
      retention: [],
    }),
  );
  await page.route('**/api-backend/realms/*/buyer-api/activity', (route) =>
    json(route, [
      {
        id: 'ev-1',
        action: 'login.failed',
        actor_kind: 'user',
        actor_label: 'alice',
        recorded_at: '2026-11-26T01:00:00Z',
        browser: 'Chrome',
        device: 'Desktop',
        ip_address: '203.0.113.10',
      },
    ]),
  );
  await page.route('**/api-backend/realms/*/buyer-api/streams', (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      const created = {
        id: `st-${state.streams.length + 1}`,
        name: body.name,
        url: body.url,
        categories: body.categories,
        timeout_ms: body.timeout_ms ?? 2000,
        enabled: true,
        paused: false,
        paused_reason: null,
        created_at: '2026-11-26T01:00:00Z',
        updated_at: '2026-11-26T01:00:00Z',
      };
      state.streams.push(created);
      return json(route, { stream: created, secret: 'stsec_demo_onetime_secret_123456' }, 201);
    }
    return json(route, state.streams);
  });
  await page.route('**/api-backend/realms/*/buyer-api/hooks', (route) => json(route, state.hooks));
  await page.route('**/api-backend/realms/*/buyer-api/hooks/*', (route) => {
    const body = route.request().postDataJSON();
    state.hooks[0].enabled = body.enabled;
    return json(route, state.hooks[0]);
  });
  await page.route('**/api-backend/realms/*/buyer-api/forms', (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      const created = {
        id: `fm-${state.forms.length + 1}`,
        name: body.name,
        description: body.description,
        fields: body.fields,
        version: 1,
        enabled: true,
        responses: 0,
        created_at: '2026-11-26T01:00:00Z',
        updated_at: '2026-11-26T01:00:00Z',
      };
      state.forms.push(created);
      return json(route, created, 201);
    }
    return json(route, state.forms);
  });
  await page.route('**/api-backend/realms/*/buyer-api/forms/*', (route) => {
    const body = route.request().postDataJSON();
    state.forms[0].enabled = body.enabled;
    return json(route, state.forms[0]);
  });
  await page.route('**/api-backend/realms/*/buyer-api/connections', (route) =>
    json(route, [{ alias: 'google', preset: 'google' }]),
  );
  await page.route('**/api-backend/realms/*/buyer-api/actions/*', (route) => {
    if (route.request().url().endsWith('/actions/runtime')) {
      return json(route, { available: true, reason: null, isolation: ['wasmtime', 'seccomp'] });
    }
    const body = route.request().postDataJSON();
    state.actions[0].enabled = body.enabled;
    return json(route, state.actions[0]);
  });
  await page.route('**/api-backend/realms/*/buyer-api/actions', (route) =>
    json(route, state.actions),
  );
  await page.route('**/api-backend/realms/*/buyer-api/themes', (route) => json(route, state.themes));
  await page.route('**/api-backend/realms/*/buyer-api/login-theme', (route) => {
    const body = route.request().postDataJSON();
    state.activeTheme = body.theme_id;
    state.themes[0].selected_by = [realm];
    return route.fulfill({ status: 204 });
  });

  return state;
}

test('sidebar has zero Planned badges and Monitoring, Marketplace, and Extensions work end-to-end', async ({
  page,
}) => {
  const state = await setupWorkspaceMocks(page);

  // 1. Monitoring section
  await page.goto(`/dashboard?realm=${realm}&section=monitoring`);
  await expect(page.getByRole('heading', { name: 'Monitoring & Alert Routing' })).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Workspace sections' }).getByText('Planned'),
  ).toHaveCount(0);
  await expect(page.getByText('Failed sign-in spike detected')).toBeVisible();
  await expect(page.getByText('login.failed')).toBeVisible();

  // Add alert route via HTTPS webhook
  await page.getByRole('button', { name: 'Add alert route' }).click();
  await page.getByLabel('HTTPS webhook URL').fill('https://alerts.example.com/pager');
  await page.getByRole('button', { name: 'Create alert route' }).click();
  await expect(page.getByText('stsec_demo_onetime_secret_123456')).toBeVisible();
  expect(state.streams).toHaveLength(1);

  // 2. Marketplace section
  await page.goto(`/dashboard?realm=${realm}&section=marketplace`);
  await expect(page.getByRole('heading', { name: 'Marketplace' })).toBeVisible();
  await expect(page.getByText('SIEM Security Event Sink')).toBeVisible();
  // Install hosted onboarding form from catalog
  const formCard = page.locator('.MuiPaper-root', {
    hasText: 'Progressive Onboarding Profile Form',
  });
  await formCard.getByRole('button', { name: 'Install' }).click();
  await page.getByRole('button', { name: 'Confirm install' }).click();
  await expect(page.getByText('Progressive Onboarding Profile Form installed in Hosted Forms.')).toBeVisible();
  expect(state.forms).toHaveLength(2);

  // 3. Extensions section
  await page.goto(`/dashboard?realm=${realm}&section=extensions`);
  await expect(page.getByRole('heading', { name: 'Workspace Extensions' })).toBeVisible();
  await expect(page.getByText('Tenant gate')).toBeVisible();
  await expect(page.getByText('Acme Dark')).toBeVisible();
  await page.getByRole('button', { name: 'Activate' }).click();
  await expect(page.getByText('Login theme "Acme Dark" v1.2.0 activated for this environment.')).toBeVisible();
  expect(state.activeTheme).toBe('th-1');
});
