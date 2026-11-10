import { test, expect } from '@playwright/test';

const realm = '9c77f48e-10c6-4d58-a49e-e0668c887f74';
const root = 'b7dbfdd2-7944-44d5-8f18-a3e2ef22d7d9';
const engineering = '11111111-1111-4111-8111-111111111111';
const url = `/dashboard?realm=${realm}&section=organizations`;

/** Mocks the workspace APIs with an in-memory organization tree. Returns the mutable state. */
async function workspace(page, { manage = true } = {}) {
  const state = {
    created: [],
    // Breadth-first, as the API returns it; the page must show it in tree order.
    organizations: [
      { id: root, parent_id: null, name: 'Example Workspace', depth: 0 },
      { id: engineering, parent_id: root, name: 'Engineering', depth: 1 },
      { id: '22222222-2222-4222-8222-222222222222', parent_id: root, name: 'Sales', depth: 1 },
      { id: '33333333-3333-4333-8333-333333333333', parent_id: engineering, name: 'Platform', depth: 2 },
    ],
  };
  const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api-backend/realms/*/admin-api/scopes', route => json(route, [{
    organization_id: root, name: 'Example Workspace', permissions: [
      { permission: 'admin:users:read', subtree: true },
      ...(manage ? [{ permission: 'admin:organizations:manage', subtree: true }] : []),
    ],
  }]));
  await page.route(`**/api-backend/realms/*/admin-api/orgs/${root}/organizations`, route => json(route, state.organizations));
  await page.route(`**/api-backend/realms/*/admin-api/orgs/${root}/users`, route => json(route, []));
  await page.route('**/api-backend/realms/*/buyer-api/summary', route => route.fulfill({ status: 403, body: 'forbidden' }));
  await page.route('**/api-backend/realms/*/admin-api/orgs/*/lifecycle', route => {
    const parent = new URL(route.request().url()).pathname.split('/').at(-2);
    const body = route.request().postDataJSON();
    state.created.push({ parent, body });
    if (body.name === 'Duplicate') return route.fulfill({ status: 409, body: 'organization cannot be changed in its current state' });
    const parentNode = state.organizations.find(org => org.id === parent);
    const id = `44444444-4444-4444-8444-${String(state.created.length).padStart(12, '0')}`;
    state.organizations.push({ id, parent_id: parent, name: body.name, depth: parentNode.depth + 1 });
    return json(route, { id }, 201);
  });
  return state;
}

function row(page, table, name) {
  return table.getByRole('row').filter({ has: page.getByRole('rowheader', { name, exact: true }) });
}

function names(table) {
  return table.locator('tbody tr th').allInnerTexts();
}

test('shows organizations and sub-organizations in a hierarchy table', async ({ page }) => {
  await workspace(page);
  await page.goto(url);
  const table = page.getByRole('table', { name: 'Organizations' });
  await expect(table).toBeVisible();
  expect(await names(table)).toEqual(['Example Workspace', 'Engineering', 'Platform', 'Sales']);
  for (const heading of ['Organization', 'Parent', 'Sub-organizations', 'Level']) {
    await expect(table.getByRole('columnheader', { name: heading, exact: true })).toBeVisible();
  }
  await expect(row(page, table, 'Engineering').getByRole('cell')).toHaveText(['Example Workspace', '1', '2']);
  await expect(row(page, table, 'Platform').getByRole('cell')).toHaveText(['Engineering', '0', '3']);
  await expect(row(page, table, 'Example Workspace').getByRole('cell')).toHaveText(['—', '2', '1']);
});

test('creates a sub-organization from the header button', async ({ page }) => {
  const state = await workspace(page);
  await page.goto(url);
  const header = page.getByRole('region', { name: 'Organizations' });
  await header.getByRole('button', { name: 'Create organization' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create organization' });
  await expect(dialog.getByRole('button', { name: 'Create organization' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.created).toEqual([]);

  await header.getByRole('button', { name: 'Create organization' }).click();
  await expect(dialog.getByRole('combobox', { name: 'Parent organization' })).toHaveText('Example Workspace');
  await dialog.getByLabel('Organization name').fill('Duplicate');
  await dialog.getByRole('button', { name: 'Create organization' }).click();
  await expect(dialog.getByText('organization cannot be changed in its current state')).toBeVisible();

  await dialog.getByLabel('Organization name').fill('  Mobile  ');
  await dialog.getByRole('combobox', { name: 'Parent organization' }).click();
  await page.getByRole('option', { name: 'Engineering' }).click();
  await dialog.getByRole('button', { name: 'Create organization' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'Organization “Mobile” created.' })).toBeVisible();
  expect(state.created.at(-1)).toEqual({ parent: engineering, body: { action: 'create', name: 'Mobile' } });
  const table = page.getByRole('table', { name: 'Organizations' });
  expect(await names(table)).toEqual(['Example Workspace', 'Engineering', 'Mobile', 'Platform', 'Sales']);
  await expect(row(page, table, 'Mobile').getByRole('cell')).toHaveText(['Engineering', '0', '3']);
  await expect(row(page, table, 'Engineering').getByRole('cell')).toHaveText(['Example Workspace', '2', '2']);
});

test('hides the create button without organization management permission', async ({ page }) => {
  await workspace(page, { manage: false });
  await page.goto(url);
  await expect(page.getByRole('table', { name: 'Organizations' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create organization' })).toHaveCount(0);
});
