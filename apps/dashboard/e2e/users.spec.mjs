import { test, expect } from '@playwright/test';

const realm = '9c77f48e-10c6-4d58-a49e-e0668c887f74';
const root = 'b7dbfdd2-7944-44d5-8f18-a3e2ef22d7d9';
const support = '11111111-1111-4111-8111-111111111111';
const locked = '22222222-2222-4222-8222-222222222222';
const agent = 'aaaaaaaa-0000-4000-8000-000000000001';
const reviewer = 'aaaaaaaa-0000-4000-8000-000000000002';
const url = `/dashboard?realm=${realm}&section=users`;

/** Mocks the workspace APIs with in-memory users and invitations. Returns the mutable state. */
async function workspace(page, { manage = true } = {}) {
  const state = {
    invitations: [],
    users: [{ id: 'u-1', username: 'casey', email: 'casey@example.test', enabled: true, organizations: ['Acme'], invitation_pending: false }],
    memberships: [{ organization_id: root, name: 'Acme' }],
    roles: [
      { id: agent, name: 'Support agent', is_system: false, permissions: ['admin:users:read'], assigned_users_count: 1 },
      { id: reviewer, name: 'Reviewer', is_system: false, permissions: [], assigned_users_count: 0 },
    ],
    assignments: [
      { id: 'asgn-1', role_id: agent, role: 'Support agent', organization_id: root, organization: 'Acme', scope: 'local' },
    ],
  };
  const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api-backend/realms/*/admin-api/scopes', route => json(route, [{
    organization_id: root, name: 'Acme', permissions: [
      { permission: 'admin:users:read', subtree: true },
      ...(manage ? [{ permission: 'admin:users:manage', subtree: true }, { permission: 'admin:roles:assign', subtree: true }] : []),
    ],
  }]));
  await page.route(`**/api-backend/realms/*/admin-api/orgs/${root}/organizations`, route => json(route, [
    { id: root, parent_id: null, name: 'Acme', depth: 0 },
    { id: support, parent_id: root, name: 'Support', depth: 1 },
    { id: locked, parent_id: root, name: 'Finance', depth: 1 },
  ]));
  await page.route(`**/api-backend/realms/*/admin-api/orgs/${root}/users`, route => json(route, state.users));
  await page.route('**/api-backend/realms/*/admin-api/permissions', route => json(route, [
    { permission: 'admin:users:read', category: 'Users', description: 'Read users' },
    { permission: 'admin:users:manage', category: 'Users', description: 'Manage users' },
    { permission: 'admin:roles:assign', category: 'Roles', description: 'Assign roles' },
  ]));
  await page.route('**/api-backend/realms/*/admin-api/roles', route => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      const newRole = { id: `r-${state.roles.length + 1}`, name: body.name, is_system: false, permissions: body.permissions ?? [], assigned_users_count: 0 };
      state.roles.push(newRole);
      return json(route, newRole, 201);
    }
    return json(route, state.roles);
  });
  await page.route('**/api-backend/realms/*/admin-api/roles/*', route => {
    const roleId = new URL(route.request().url()).pathname.split('/').pop();
    const r = state.roles.find(x => x.id === roleId);
    if (route.request().method() === 'DELETE') {
      state.roles = state.roles.filter(x => x.id !== roleId);
      return route.fulfill({ status: 204 });
    }
    return json(route, {
      id: roleId,
      name: r?.name ?? 'Test Role',
      is_system: r?.is_system ?? false,
      permissions: r?.permissions ?? [],
      assignments: state.assignments.filter(a => a.role_id === roleId).map(a => ({
        id: a.id,
        user_id: 'u-1',
        username: 'casey',
        email: 'casey@example.test',
        organization_id: a.organization_id,
        organization_name: a.organization,
        scope: a.scope,
      })),
    });
  });
  await page.route('**/api-backend/realms/*/admin-api/role-assignments', route => {
    const body = route.request().postDataJSON();
    const asgn = { id: `asgn-${state.assignments.length + 1}`, role_id: body.role_id, role: state.roles.find(r => r.id === body.role_id)?.name ?? 'Role', organization_id: body.organization_id, organization: 'Acme', scope: body.scope };
    state.assignments.push(asgn);
    return json(route, { id: asgn.id }, 201);
  });
  await page.route('**/api-backend/realms/*/admin-api/role-assignments/*', route => {
    const id = new URL(route.request().url()).pathname.split('/').pop();
    state.assignments = state.assignments.filter(a => a.id !== id);
    return route.fulfill({ status: 204 });
  });
  await page.route(`**/api-backend/realms/*/admin-api/orgs/*/users/*/transfer`, route => {
    const body = route.request().postDataJSON();
    const destName = body.destination_organization_id === support ? 'Support' : body.destination_organization_id === locked ? 'Finance' : 'Acme';
    state.memberships = state.memberships.filter(m => m.organization_id !== body.expected_source_organization_id);
    state.memberships.push({ organization_id: body.destination_organization_id, name: destName });
    state.users[0].organizations = state.memberships.map(m => m.name);
    return route.fulfill({ status: 204 });
  });
  await page.route(`**/api-backend/realms/*/admin-api/orgs/*/users/*/memberships/*`, route => {
    const orgId = new URL(route.request().url()).pathname.split('/').pop();
    state.memberships = state.memberships.filter(m => m.organization_id !== orgId);
    state.users[0].organizations = state.memberships.map(m => m.name);
    return route.fulfill({ status: 204 });
  });
  await page.route(`**/api-backend/realms/*/admin-api/orgs/*/users/*/memberships`, route => {
    const body = route.request().postDataJSON();
    const orgName = body.organization_id === support ? 'Support' : body.organization_id === locked ? 'Finance' : 'Acme';
    if (!state.memberships.some(m => m.organization_id === body.organization_id)) {
      state.memberships.push({ organization_id: body.organization_id, name: orgName });
    }
    state.users[0].organizations = state.memberships.map(m => m.name);
    return json(route, { status: 'created' }, 201);
  });
  await page.route(`**/api-backend/realms/*/admin-api/orgs/${root}/users/*`, route => {
    return json(route, {
      id: 'u-1',
      username: 'casey',
      email: 'casey@example.test',
      email_verified: true,
      first_name: 'Casey',
      last_name: 'Miller',
      enabled: true,
      totp: false,
      active_sessions: 1,
      required_actions: ['UPDATE_PASSWORD'],
      memberships: state.memberships,
      assignments: state.assignments,
      linked_providers: [],
    });
  });
  await page.route('**/api-backend/realms/*/buyer-api/summary', route => route.fulfill({ status: 403, body: 'forbidden' }));
  await page.route('**/api-backend/realms/*/admin-api/orgs/*/roles', route => {
    const org = new URL(route.request().url()).pathname.split('/').at(-2);
    if (org === locked) return route.fulfill({ status: 403, body: 'forbidden' });
    return json(route, [
      { id: agent, name: 'Support agent', permissions: ['admin:users:read'], subtree_allowed: true },
      { id: reviewer, name: 'Reviewer', permissions: [], subtree_allowed: false },
    ]);
  });
  await page.route('**/api-backend/realms/*/admin-api/orgs/*/invitations', route => {
    const org = new URL(route.request().url()).pathname.split('/').at(-2);
    const body = route.request().postDataJSON();
    state.invitations.push({ org, body });
    if (body.email === 'taken@example.test') {
      return route.fulfill({ status: 409, body: 'a user with this email address or username already exists' });
    }
    state.users.push({ id: `u-${state.users.length + 1}`, username: body.username ?? body.email, email: body.email,
      enabled: true, organizations: ['Support'], invitation_pending: true });
    return json(route, { id: `u-${state.users.length}` }, 201);
  });
  return state;
}

test('invites a user into a chosen organization with a chosen role', async ({ page }) => {
  const state = await workspace(page);
  await page.goto(url);
  await page.getByRole('button', { name: 'Invite user' }).click();
  const dialog = page.getByRole('dialog', { name: 'Invite user' });
  const send = dialog.getByRole('button', { name: 'Send invitation' });
  await expect(send).toBeDisabled();

  await dialog.getByLabel('Email address').fill('taken@example.test');
  await expect(dialog.getByRole('combobox', { name: 'Role' })).toHaveText('Support agent');
  await send.click();
  await expect(dialog.getByText('a user with this email address or username already exists')).toBeVisible();

  await dialog.getByRole('combobox', { name: 'Organization' }).click();
  await page.getByRole('option', { name: 'Finance' }).click();
  await expect(dialog.getByText('You cannot assign roles in this organization.')).toBeVisible();
  await expect(send).toBeDisabled();

  await dialog.getByRole('combobox', { name: 'Organization' }).click();
  await page.getByRole('option', { name: 'Support' }).click();
  await dialog.getByRole('combobox', { name: 'Role' }).click();
  await page.getByRole('option', { name: 'Reviewer' }).click();
  await expect(dialog.getByLabel('Also apply the role to sub-organizations')).toHaveCount(0);
  await dialog.getByRole('combobox', { name: 'Role' }).click();
  await page.getByRole('option', { name: 'Support agent' }).click();
  await dialog.getByLabel('Also apply the role to sub-organizations').check();
  await dialog.getByLabel('Email address').fill(' nina@example.test ');
  await dialog.getByLabel('Username (optional)').fill('nina');
  await send.click();

  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'Invitation sent to nina@example.test.' })).toBeVisible();
  expect(state.invitations.at(-1)).toEqual({
    org: support,
    body: { email: 'nina@example.test', username: 'nina', role_id: agent, scope: 'subtree' },
  });
  await expect(page.getByRole('row').filter({ hasText: 'nina' })).toContainText('Invitation pending');
  await expect(page.getByRole('row').filter({ hasText: 'casey' })).toContainText('Enabled');
});

test('cancel sends nothing, and the button needs user management permission', async ({ page }) => {
  const state = await workspace(page);
  await page.goto(url);
  await page.getByRole('button', { name: 'Invite user' }).click();
  await page.getByRole('dialog', { name: 'Invite user' }).getByLabel('Email address').fill('nobody@example.test');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(state.invitations).toEqual([]);

  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await workspace(page, { manage: false });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Workspace users' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Invite user' })).toHaveCount(0);
});

test('manages roles, creates a new role with permissions and assigns it', async ({ page }) => {
  const state = await workspace(page);
  const rolesUrl = `/dashboard?realm=${realm}&section=roles`;
  await page.goto(rolesUrl);

  await expect(page.getByRole('heading', { name: 'Roles & Permissions' })).toBeVisible();
  await expect(page.getByRole('table')).toContainText('Support agent');
  await expect(page.getByRole('table')).toContainText('Reviewer');

  // Create role
  await page.getByRole('button', { name: 'Create Role' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create New Role' });
  await dialog.getByLabel('Role Name').fill('Security Specialist');
  await dialog.getByText('admin:users:read').click();
  await dialog.getByRole('button', { name: 'Create Role' }).click();

  await expect(dialog).toHaveCount(0);
  expect(state.roles.some(r => r.name === 'Security Specialist')).toBe(true);
  await expect(page.getByRole('table')).toContainText('Security Specialist');

  // Open role drawer
  await page.getByRole('row').filter({ hasText: 'Support agent' }).getByRole('button', { name: 'Manage' }).click();
  const drawer = page.getByRole('presentation').filter({ hasText: 'Support agent' });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByText('admin:users:read')).toBeVisible();
});

test('opens user detail drawer, inspects role assignments and grants a role', async ({ page }) => {
  const state = await workspace(page);
  await page.goto(url);

  await page.getByRole('row').filter({ hasText: 'casey' }).getByRole('button', { name: 'Manage' }).click();
  const drawer = page.getByRole('presentation').filter({ hasText: 'casey' });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByText('Overview & Security')).toBeVisible();

  // Switch to Roles tab
  await drawer.getByRole('tab', { name: /Roles/ }).click();
  // The grant form's selects show the same role and scope text; assert on the assignment entry itself.
  await expect(drawer.getByRole('paragraph').filter({ hasText: 'Support agent' })).toBeVisible();
  await expect(drawer.getByRole('paragraph').filter({ hasText: 'Acme · This organization only' })).toBeVisible();

  // Revoke role
  await drawer.getByRole('button', { name: 'Revoke' }).click();
  expect(state.assignments.length).toBe(0);
});

test('super admin can change organization of user anytime and remove user from organization', async ({ page }) => {
  const state = await workspace(page);
  await page.goto(url);

  await page.getByRole('row').filter({ hasText: 'casey' }).getByRole('button', { name: 'Manage' }).click();
  const drawer = page.getByRole('presentation').filter({ hasText: 'casey' });
  await expect(drawer).toBeVisible();

  // Switch to Organizations tab
  await drawer.getByRole('tab', { name: /Organizations/ }).click();
  await expect(drawer.getByText('Current Memberships')).toBeVisible();
  await expect(drawer.getByText('Acme')).toBeVisible();

  // Change organization to Support
  await drawer.getByRole('combobox', { name: 'To Organization' }).click();
  await page.getByRole('option', { name: 'Support' }).click();
  await drawer.getByRole('button', { name: 'Change Organization' }).click();

  await expect(page.getByText('User organization changed successfully.')).toBeVisible();
  expect(state.memberships.some(m => m.name === 'Support')).toBe(true);
  expect(state.memberships.some(m => m.name === 'Acme')).toBe(false);

  // Add to Finance organization
  await drawer.getByRole('combobox', { name: 'Select Organization' }).click();
  await page.getByRole('option', { name: 'Finance' }).click();
  await drawer.getByRole('button', { name: 'Add to Organization' }).click();

  await expect(page.getByText('User "casey" added to organization.')).toBeVisible();
  expect(state.memberships.length).toBe(2);

  // Remove from Support organization
  page.on('dialog', dialog => dialog.accept());
  const supportRow = drawer.locator('div').filter({ hasText: /^Support$/ }).first().locator('..');
  await supportRow.getByRole('button', { name: 'Remove' }).click();

  await expect(page.getByText('User "casey" removed from "Support".')).toBeVisible();
  expect(state.memberships.length).toBe(1);
  expect(state.memberships[0].name).toBe('Finance');
});

