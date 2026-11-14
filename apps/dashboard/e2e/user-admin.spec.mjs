import { test, expect } from '@playwright/test';

const realm = '9c77f48e-10c6-4d58-a49e-e0668c887f74';
const root = 'b7dbfdd2-7944-44d5-8f18-a3e2ef22d7d9';
const agent = 'aaaaaaaa-0000-4000-8000-000000000001';
const dashboard = (section) => `/dashboard?realm=${realm}&section=${section}`;

/** Mocks the console APIs with in-memory users, one role and application permissions. */
async function workspace(page, { manage = true } = {}) {
  const state = {
    requests: [],
    users: [
      { id: 'u-1', username: 'casey', email: 'casey@example.test', enabled: true, email_verified: false, organizations: ['Acme'], invitation_pending: false, last_sign_in: null, inactive: false },
      { id: 'u-2', username: 'dormant', email: 'dormant@example.test', enabled: true, email_verified: true, organizations: ['Acme'], invitation_pending: false, last_sign_in: 1700000000, inactive: true },
      { id: 'u-3', username: 'blocked', email: null, enabled: false, email_verified: false, organizations: ['Acme'], invitation_pending: false, last_sign_in: null, inactive: false },
    ],
    detail: { first_name: 'Casey', last_name: 'Miller' },
    role: { id: agent, name: 'Support agent', is_system: false, permissions: ['admin:users:read'], assigned_users_count: 0 },
    permissions: [{ id: 'p-1', name: 'orders:read', description: 'Read customer orders', enabled: true, roles: 2 }],
  };
  const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  const grants = ['admin:users:read', ...(manage ? ['admin:users:manage', 'admin:roles:assign'] : [])];
  await page.route('**/api-backend/realms/*/admin-api/scopes', route => json(route, [{
    organization_id: root, name: 'Acme', permissions: grants.map(permission => ({ permission, subtree: true })),
  }]));
  await page.route(`**/api-backend/realms/*/admin-api/orgs/${root}/organizations`, route => json(route, [{ id: root, parent_id: null, name: 'Acme', depth: 0 }]));
  await page.route('**/api-backend/realms/*/buyer-api/summary', route => route.fulfill({ status: 403, body: 'forbidden' }));
  await page.route(`**/api-backend/realms/*/admin-api/orgs/${root}/users`, route => json(route, state.users));
  await page.route(`**/api-backend/realms/*/admin-api/orgs/${root}/users/*`, route => {
    const request = route.request();
    const user = state.users[0];
    if (request.method() === 'PATCH') {
      const body = request.postDataJSON();
      state.requests.push({ kind: 'profile', body });
      if (body.username === 'dormant') return route.fulfill({ status: 409, body: 'username or email address already in use' });
      if (body.email !== user.email) user.email_verified = false;
      Object.assign(user, { username: body.username, email: body.email || null });
      Object.assign(state.detail, { first_name: body.first_name || null, last_name: body.last_name || null });
      return route.fulfill({ status: 204 });
    }
    return json(route, {
      id: user.id, username: user.username, email: user.email, email_verified: user.email_verified, ...state.detail,
      enabled: user.enabled, totp: false, active_sessions: 0, required_actions: [], memberships: [{ organization_id: root, name: 'Acme' }],
      assignments: [], linked_providers: [],
    });
  });
  await page.route(`**/api-backend/realms/*/admin-api/orgs/${root}/users/*/email-verified`, route => {
    const body = route.request().postDataJSON();
    state.requests.push({ kind: 'verified', method: route.request().method(), body });
    state.users[0].email_verified = body.verified;
    return route.fulfill({ status: 204 });
  });
  await page.route('**/api-backend/realms/*/admin-api/orgs/*/roles', route => json(route, []));
  await page.route('**/api-backend/realms/*/admin-api/permissions', route => json(route, [
    { permission: 'admin:users:read', category: 'Users', description: 'Read users' },
    { permission: 'orders:read', category: 'Application', description: 'Read customer orders' },
  ]));
  await page.route('**/api-backend/realms/*/admin-api/roles', route => json(route, [state.role]));
  await page.route('**/api-backend/realms/*/admin-api/roles/*', route => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON();
      state.requests.push({ kind: 'rename', body });
      if (body.name === 'Helpdesk') return route.fulfill({ status: 409, body: 'a role with this name already exists' });
      state.role.name = body.name;
      return route.fulfill({ status: 204 });
    }
    return json(route, { ...state.role, assignments: [] });
  });
  await page.route('**/api-backend/realms/*/admin-api/app-permissions', route => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      state.requests.push({ kind: 'create', body });
      if (body.name.startsWith('admin')) return route.fulfill({ status: 400, body: 'the admin: namespace is reserved' });
      const created = { id: `p-${state.permissions.length + 1}`, name: body.name, description: body.description, enabled: true, roles: 0 };
      state.permissions.push(created);
      return json(route, created, 201);
    }
    return json(route, state.permissions);
  });
  await page.route('**/api-backend/realms/*/admin-api/app-permissions/*', route => {
    const id = new URL(route.request().url()).pathname.split('/').pop();
    const item = state.permissions.find(p => p.id === id);
    if (route.request().method() === 'DELETE') {
      state.requests.push({ kind: 'delete', id });
      state.permissions = state.permissions.filter(p => p.id !== id);
      return route.fulfill({ status: 204 });
    }
    const body = route.request().postDataJSON();
    state.requests.push({ kind: 'update', id, body });
    Object.assign(item, body);
    return json(route, item);
  });
  return state;
}

test('user list shows account and verification status and filters on them', async ({ page }) => {
  await workspace(page);
  await page.goto(dashboard('users'));
  const row = (name) => page.getByRole('row').filter({ hasText: name });
  await expect(row('casey@example.test').getByText('Enabled', { exact: true })).toBeVisible();
  await expect(row('casey@example.test').getByText('Not Verified', { exact: true })).toBeVisible();
  await expect(row('dormant@example.test').getByText('Inactive', { exact: true })).toBeVisible();
  await expect(row('dormant@example.test').getByText('Verified', { exact: true })).toBeVisible();
  await expect(row('blocked').getByText('Disabled', { exact: true })).toBeVisible();

  const status = page.getByRole('combobox', { name: 'Status' });
  for (const [option, shown, hidden] of [
    ['Inactive Only', 'dormant@example.test', 'casey@example.test'],
    ['Email Not Verified', 'casey@example.test', 'dormant@example.test'],
    ['Active Only', 'casey@example.test', 'dormant@example.test'],
  ]) {
    await status.click();
    await page.getByRole('option', { name: option, exact: true }).click();
    await expect(page.getByRole('table')).toContainText(shown);
    await expect(page.getByRole('table')).not.toContainText(hidden);
  }
});

test('an administrator edits a profile and sets email verification by hand', async ({ page }) => {
  const state = await workspace(page);
  await page.goto(dashboard('users'));
  await page.getByRole('row').filter({ hasText: 'casey@example.test' }).getByRole('button', { name: 'Manage' }).click();
  const drawer = page.getByRole('presentation').filter({ hasText: 'Overview & Security' });

  await drawer.getByRole('button', { name: 'Edit Profile' }).click();
  const form = drawer.getByRole('form', { name: 'Edit Profile' });
  await expect(form.getByLabel('Username')).toHaveValue('casey');
  await form.getByLabel('Username').fill('dormant');
  await form.getByRole('button', { name: 'Save Changes' }).click();
  await expect(drawer.getByText('username or email address already in use')).toBeVisible();
  await expect(form).toBeVisible();

  await form.getByLabel('Username').fill('casey.lee');
  await form.getByLabel('Email').fill('casey.lee@example.test');
  await form.getByLabel('Last Name').fill('');
  await form.getByRole('button', { name: 'Save Changes' }).click();
  await expect(form).toHaveCount(0);
  expect(state.requests.at(-1)).toEqual({
    kind: 'profile',
    body: { username: 'casey.lee', email: 'casey.lee@example.test', first_name: 'Casey', last_name: '' },
  });
  await expect(page.getByText('User casey.lee updated.')).toBeVisible();

  // Declining the confirmation sends nothing.
  page.once('dialog', dialog => dialog.dismiss());
  await drawer.getByRole('button', { name: 'Mark Verified' }).click();
  expect(state.requests.filter(r => r.kind === 'verified')).toHaveLength(0);

  page.once('dialog', dialog => {
    expect(dialog.message()).toContain('recorded in the audit log');
    return dialog.accept();
  });
  await drawer.getByRole('button', { name: 'Mark Verified' }).click();
  await expect(drawer.getByRole('button', { name: 'Mark Not Verified' })).toBeVisible();
  expect(state.requests.at(-1)).toEqual({ kind: 'verified', method: 'PUT', body: { verified: true } });
});

test('a read-only administrator gets no edit, verification or permission controls', async ({ page }) => {
  await workspace(page, { manage: false });
  await page.goto(dashboard('users'));
  await page.getByRole('row').filter({ hasText: 'casey@example.test' }).getByRole('button', { name: 'Manage' }).click();
  const drawer = page.getByRole('presentation').filter({ hasText: 'Overview & Security' });
  await expect(drawer.getByText('Overview & Security')).toBeVisible();
  for (const name of ['Edit Profile', 'Mark Verified', 'Delete']) {
    await expect(drawer.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
  await page.goto(dashboard('permissions'));
  await expect(page.getByRole('table')).toContainText('orders:read');
  await expect(page.getByRole('button', { name: 'Create permission' })).toHaveCount(0);
  await expect(page.getByRole('switch')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^(Edit|Delete):/ })).toHaveCount(0);
});

test('a role is renamed from its detail drawer', async ({ page }) => {
  const state = await workspace(page);
  await page.goto(dashboard('roles'));
  await page.getByRole('row').filter({ hasText: 'Support agent' }).getByRole('button', { name: 'Manage' }).click();
  const drawer = page.getByRole('presentation').filter({ hasText: 'Delete Role' });
  const name = drawer.getByLabel('Role Name');
  await expect(name).toHaveValue('Support agent');
  await name.fill('Helpdesk');
  await drawer.getByRole('button', { name: 'Rename' }).click();
  await expect(drawer.getByText('a role with this name already exists')).toBeVisible();
  await name.fill('Support specialist');
  await drawer.getByRole('button', { name: 'Rename' }).click();
  await expect(page.getByText('Role "Support agent" renamed to "Support specialist".')).toBeVisible();
  expect(state.requests.at(-1)).toEqual({ kind: 'rename', body: { name: 'Support specialist' } });
});

test('application permissions are created, edited, disabled and deleted', async ({ page }) => {
  const state = await workspace(page);
  await page.goto(dashboard('permissions'));
  await expect(page.getByRole('heading', { name: 'Permissions', exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Workspace sections' }).getByRole('link', { name: 'Permissions' })).toHaveAttribute('aria-current', 'page');
  const row = (name) => page.getByRole('row').filter({ hasText: name });
  await expect(row('orders:read')).toContainText('Read customer orders');

  // The reserved namespace is refused by the server and the form stays open with the reason.
  await page.getByRole('button', { name: 'Create permission' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Permission name').fill('admin:users:manage');
  await dialog.getByRole('button', { name: 'Create permission' }).click();
  await expect(dialog.getByText('the admin: namespace is reserved')).toBeVisible();
  expect(state.permissions).toHaveLength(1);

  await dialog.getByLabel('Permission name').fill('invoices:approve');
  await dialog.getByLabel('Description').fill('Approve invoices');
  await dialog.getByRole('button', { name: 'Create permission' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Permission "invoices:approve" created.')).toBeVisible();
  await expect(row('invoices:approve')).toContainText('Approve invoices');

  await page.getByRole('button', { name: 'Edit: invoices:approve' }).click();
  await expect(dialog.getByLabel('Permission name')).toBeDisabled();
  await dialog.getByLabel('Description').fill('Approve supplier invoices');
  await dialog.getByRole('button', { name: 'Save Changes' }).click();
  await expect(row('invoices:approve')).toContainText('Approve supplier invoices');
  expect(state.requests.at(-1)).toEqual({ kind: 'update', id: 'p-2', body: { description: 'Approve supplier invoices' } });

  await page.getByRole('switch', { name: 'Enabled: orders:read' }).click();
  await expect(row('orders:read').getByText('Disabled', { exact: true })).toBeVisible();
  await expect(page.getByText('Permission "orders:read" disabled. It is no longer in effect.')).toBeVisible();
  expect(state.requests.at(-1)).toEqual({ kind: 'update', id: 'p-1', body: { enabled: false } });

  await page.getByRole('button', { name: 'Delete: orders:read' }).click();
  const confirm = page.getByRole('dialog', { name: 'Delete permission' });
  await expect(confirm).toContainText('removed from every role');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toHaveCount(0);
  expect(state.permissions).toHaveLength(2);
  await page.getByRole('button', { name: 'Delete: orders:read' }).click();
  await confirm.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('Permission "orders:read" deleted.')).toBeVisible();
  await expect(row('orders:read')).toHaveCount(0);

  // Built-in console permissions are listed read-only.
  await page.getByText('Built-in console permissions').click();
  await expect(page.getByText('admin:users:read')).toBeVisible();
});
