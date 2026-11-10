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
