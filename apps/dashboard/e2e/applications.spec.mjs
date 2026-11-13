import { test, expect } from '@playwright/test';

const realm = '9c77f48e-10c6-4d58-a49e-e0668c887f74';
const root = 'b7dbfdd2-7944-44d5-8f18-a3e2ef22d7d9';
const listUrl = `/dashboard?realm=${realm}&section=applications`;

let serial = 0;
function application(overrides = {}) {
  serial += 1;
  const id = `00000000-0000-4000-8000-${String(serial).padStart(12, '0')}`;
  return {
    id, name: `App ${serial}`, application_type: 'spa', client_id: `client${String(serial).padStart(4, '0')}abcdefghijklmnopqrstuvwx`,
    confidential: false, third_party: false, environment: 'development', enabled: true, revision: 0,
    created_at: '2026-11-01T10:00:00.000Z', updated_at: '2026-11-01T10:00:00.000Z',
    scope_assignments: [], redirect_uris: [], post_logout_redirect_uris: [], ...overrides,
  };
}

/** Mocks the workspace APIs with in-memory applications. Returns the mutable state. */
async function workspace(page, { apps = [], limit = 10, used, trialEndsAt = null } = {}) {
  const state = { apps, posts: [], patches: [], lifecycle: [], rotations: 0, limit, trialEndsAt, used };
  const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api-backend/realms/*/admin-api/scopes', route => json(route, [{
    organization_id: root, name: 'Example Workspace', permissions: [{ permission: 'admin:users:read', subtree: true }],
  }]));
  await page.route(`**/api-backend/realms/*/admin-api/orgs/${root}/organizations`, route => json(route, [
    { id: root, parent_id: null, name: 'Example Workspace', depth: 0 },
  ]));
  await page.route(`**/api-backend/realms/*/admin-api/orgs/${root}/users`, route => json(route, []));
  await page.route('**/api-backend/realms/*/buyer-api/summary', route => json(route, {
    selected_plan: 'free', effective_plan: 'free', subscription_state: 'active', mau: 1, mau_quota: 25000,
    applications: state.used ?? state.apps.length, application_limit: state.limit, trial_ends_at: state.trialEndsAt,
    organizations: 1, recent_security_events: 0,
  }));
  await page.route('**/api-backend/realms/*/buyer-api/environments', route => json(route, {
    tenant: 'example', workspace_id: '99999999-2222-4333-8444-555555555555', workspace_name: 'Portal',
    can_manage: true, can_create_production: true, environments: [{ id: realm, name: 'Development', environment: 'development' }],
  }));
  await page.route('**/api-backend/realms/*/buyer-api/application-scopes', route => json(route, []));
  await page.route('**/api-backend/realms/*/buyer-api/application-metadata', route => {
    const { url } = route.request().postDataJSON();
    if (!url.startsWith('https://')) return route.fulfill({ status: 400, body: 'metadata URL must be a public HTTPS URL' });
    return json(route, {
      name: 'Imported Partner', application_type: 'spa',
      redirect_uris: ['https://partner.example.test/callback'], post_logout_redirect_uris: [],
    });
  });
  await page.route('**/api-backend/realms/*/buyer-api/applications', route => {
    if (route.request().method() !== 'POST') return json(route, state.apps);
    const body = route.request().postDataJSON();
    state.posts.push(body);
    if (state.limit !== null && (state.used ?? state.apps.length) >= state.limit) {
      return route.fulfill({ status: 409, body: `application limit reached: the free plan allows ${state.limit} applications; delete one or upgrade your plan` });
    }
    const confidential = ['regular_web', 'machine_to_machine'].includes(body.application_type);
    const created = application({
      name: body.name, application_type: body.application_type, confidential, third_party: body.third_party,
      redirect_uris: body.redirect_uris, post_logout_redirect_uris: body.post_logout_redirect_uris,
    });
    state.apps = [created, ...state.apps];
    return json(route, { ...created, ...(confidential ? { client_secret: 'one-time-secret-value' } : {}) }, 201);
  });
  await page.route('**/api-backend/realms/*/buyer-api/applications/*', route => {
    const id = new URL(route.request().url()).pathname.split('/').pop();
    const body = route.request().postDataJSON();
    state.patches.push({ id, body });
    state.apps = state.apps.map(app => app.id === id ? {
      ...app, ...(body.name ? { name: body.name } : {}),
      ...(body.third_party === undefined ? {} : { third_party: body.third_party }),
      ...(body.redirect_uris === undefined ? {} : { redirect_uris: body.redirect_uris }),
      ...(body.post_logout_redirect_uris === undefined ? {} : { post_logout_redirect_uris: body.post_logout_redirect_uris }),
      ...(body.backchannel_logout_uri === undefined ? {} : { backchannel_logout_uri: body.backchannel_logout_uri }),
      revision: app.revision + 1,
    } : app);
    return route.fulfill({ status: 204 });
  });
  await page.route('**/api-backend/realms/*/buyer-api/applications/*/lifecycle', route => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2);
    const body = route.request().postDataJSON();
    state.lifecycle.push({ id, body });
    state.apps = body.action === 'delete'
      ? state.apps.filter(app => app.id !== id)
      : state.apps.map(app => app.id === id ? { ...app, enabled: false, revision: app.revision + 1 } : app);
    return route.fulfill({ status: 204 });
  });
  await page.route('**/api-backend/realms/*/buyer-api/applications/*/rotate-secret', route => {
    expect(route.request().postDataJSON()).toMatchObject({ confirmed: true });
    const id = new URL(route.request().url()).pathname.split('/').at(-2);
    state.apps = state.apps.map(app => app.id === id ? { ...app, revision: app.revision + 1 } : app);
    state.rotations += 1;
    return json(route, { client_secret: `rotated-secret-${state.rotations}` });
  });
  return state;
}

test('lists applications with search, copy, actions menu, and show more', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const apps = Array.from({ length: 12 }, (_, index) => application({
    name: index === 3 ? 'Billing portal' : `Service ${index}`,
    application_type: index % 2 ? 'regular_web' : 'spa', confidential: Boolean(index % 2),
  }));
  await workspace(page, { apps, limit: null });
  await page.goto(listUrl);
  const table = page.getByRole('table', { name: 'Applications' });
  await expect(table.getByRole('row')).toHaveCount(11);
  await expect(page.getByRole('status').filter({ hasText: 'Showing 10 of 12' })).toBeVisible();
  await expect(table.getByText('Regular Web App').first()).toBeVisible();
  await expect(page.getByText('12 applications · unlimited on your plan')).toBeVisible();
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(table.getByRole('row')).toHaveCount(13);
  await expect(page.getByRole('button', { name: 'Show more' })).toHaveCount(0);

  const search = page.getByRole('searchbox', { name: 'Search applications' });
  await search.fill('billing');
  await expect(table.getByRole('row')).toHaveCount(2);
  await expect(table.getByRole('link', { name: 'Billing portal' })).toBeVisible();
  await search.fill(apps[7].client_id.slice(0, 12));
  await expect(table.getByRole('link', { name: apps[7].name })).toBeVisible();
  await search.fill('nothing-matches');
  await expect(page.getByText('No applications match "nothing-matches".')).toBeVisible();
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(search).toHaveValue('');

  await table.getByRole('button', { name: `Copy client ID for ${apps[0].name}` }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(apps[0].client_id);

  const actions = table.getByRole('button', { name: `Actions for ${apps[0].name}` });
  await actions.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem')).toHaveText(['Settings', 'Copy client ID', 'Delete']);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(actions).toBeFocused();

  await table.getByRole('row').filter({ hasText: 'Billing portal' }).getByRole('cell').nth(3).click();
  await expect(page).toHaveURL(new RegExp(`app=${apps[3].id}`));
  await expect(page.getByRole('heading', { name: 'Billing portal' })).toBeVisible();
});

test('empty state offers a create action, and cancel creates nothing', async ({ page }) => {
  const state = await workspace(page);
  await page.goto(listUrl);
  await expect(page.getByRole('heading', { name: 'No applications yet' })).toBeVisible();
  await page.getByRole('button', { name: 'Create Application' }).last().click();
  const dialog = page.getByRole('dialog', { name: 'Create application' });
  await expect(dialog.getByRole('textbox', { name: 'Name' })).toHaveValue('My App');
  await expect(dialog.getByRole('textbox', { name: 'Name' })).toHaveAttribute('maxlength', '100');
  for (const label of ['Native', 'Single Page App', 'Regular Web App', 'Machine-to-Machine']) {
    await expect(dialog.getByRole('radio', { name: new RegExp(label) })).toBeVisible();
  }
  await expect(dialog.getByRole('button', { name: 'Create', exact: true })).toBeDisabled();
  await dialog.getByRole('radio', { name: /Regular Web App/ }).check();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: 'Create Application' }).last().click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(state.posts).toEqual([]);
});

test('shows the generated client secret exactly once with a warning', async ({ page }) => {
  const state = await workspace(page, { apps: [application({ name: 'Existing app' })] });
  await page.goto(listUrl);
  await page.getByRole('button', { name: 'Create Application' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create application' });
  const name = dialog.getByRole('textbox', { name: 'Name' });
  await name.fill('existing APP');
  await expect(dialog.getByText('An application with this name already exists in this environment.')).toBeVisible();
  await name.fill('');
  await expect(dialog.getByText('Enter a name.')).toBeVisible();
  await name.fill('Orders backend');
  await dialog.getByRole('radio', { name: /Regular Web App/ }).check();
  await expect(dialog.getByText('A client secret is generated and shown once after creation.')).toBeVisible();
  await dialog.getByRole('textbox', { name: /Callback URLs/ }).fill('https://orders.example.test/callback');
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();

  const credentials = page.getByRole('dialog', { name: 'Orders backend created' });
  await expect(credentials.getByRole('alert')).toContainText('cannot be viewed again');
  await expect(credentials.getByRole('textbox', { name: 'Client secret' })).toHaveValue('one-time-secret-value');
  await expect(credentials.getByRole('textbox', { name: 'Client ID' })).toHaveValue(state.apps[0].client_id);
  expect(state.posts).toEqual([{
    name: 'Orders backend', application_type: 'regular_web', third_party: false,
    redirect_uris: ['https://orders.example.test/callback'], post_logout_redirect_uris: [],
  }]);
  await credentials.getByRole('button', { name: 'I have stored the secret' }).click();

  await expect(page).toHaveURL(new RegExp(`app=${state.apps[0].id}`));
  await expect(page.getByRole('heading', { name: 'Orders backend' })).toBeVisible();
  await expect(page.getByText('one-time-secret-value')).toHaveCount(0);
  expect(await page.content()).not.toContain('one-time-secret-value');
  await page.goto(listUrl);
  expect(await page.content()).not.toContain('one-time-secret-value');
});

test('applies type-specific rules for public, machine-to-machine, and third-party apps', async ({ page }) => {
  const state = await workspace(page);
  await page.goto(listUrl);
  await page.getByRole('button', { name: 'Create Application' }).last().click();
  let dialog = page.getByRole('dialog', { name: 'Create application' });
  const thirdParty = dialog.getByRole('switch', { name: 'This application is owned by a third party' });
  await dialog.getByRole('radio', { name: /Single Page App/ }).check();
  await expect(dialog.getByText('A public client: no client secret; sign-in uses PKCE.')).toBeVisible();
  await thirdParty.check();
  await expect(dialog.getByText(/PKCE \(S256\), cannot use the implicit flow/)).toBeVisible();
  await dialog.getByRole('radio', { name: /Machine-to-Machine/ }).check();
  await expect(thirdParty).toBeDisabled();
  await expect(thirdParty).not.toBeChecked();
  await expect(dialog.getByRole('textbox', { name: /Callback URLs/ })).toHaveCount(0);
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Nightly sync');
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Nightly sync created' }).getByRole('textbox', { name: 'Client secret' })).toBeVisible();
  await page.getByRole('button', { name: 'I have stored the secret' }).click();

  await page.goto(listUrl);
  await page.getByRole('button', { name: 'Create Application' }).click();
  dialog = page.getByRole('dialog', { name: 'Create application' });
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Partner SPA');
  await dialog.getByRole('radio', { name: /Single Page App/ }).check();
  await dialog.getByRole('switch', { name: 'This application is owned by a third party' }).check();
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  const credentials = page.getByRole('dialog', { name: 'Partner SPA created' });
  await expect(credentials.getByText('This is a public client. It has no client secret and must use PKCE.')).toBeVisible();
  await expect(credentials.getByRole('textbox', { name: 'Client secret' })).toHaveCount(0);
  expect(state.posts.map(({ name, application_type, third_party, redirect_uris }) => ({ name, application_type, third_party, redirect_uris }))).toEqual([
    { name: 'Nightly sync', application_type: 'machine_to_machine', third_party: false, redirect_uris: [] },
    { name: 'Partner SPA', application_type: 'spa', third_party: true, redirect_uris: [] },
  ]);
});

test('shows remaining quota, trial banner, and the server limit error', async ({ page }) => {
  const trialEndsAt = new Date(Date.now() + 3 * 86_400_000 - 60_000).toISOString();
  const state = await workspace(page, { apps: [application()], used: 9, trialEndsAt });
  await page.goto(listUrl);
  await expect(page.getByText('9 of 10 applications used · 1 remaining across all environments')).toBeVisible();
  await expect(page.getByText('Your trial ends in 3 days.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Upgrade', exact: true })).toHaveAttribute('href', /section=billing/);

  // Another environment used the last slot: the server refuses and the dialog explains why.
  state.used = 10;
  await page.getByRole('button', { name: 'Create Application' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create application' });
  await dialog.getByRole('radio', { name: /Native/ }).check();
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('application limit reached');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await page.reload();
  await expect(page.getByText(/reached the 10 application limit of the free plan/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create Application' })).toBeDisabled();
  await expect(page.getByRole('link', { name: 'Upgrade plan' })).toHaveAttribute('href', /section=billing/);
});

test('imports client metadata from a URL to prefill the form', async ({ page }) => {
  const state = await workspace(page);
  await page.goto(listUrl);
  await page.getByRole('button', { name: 'Create Application' }).last().click();
  const dialog = page.getByRole('dialog', { name: 'Create application' });
  await dialog.getByRole('button', { name: 'Import from URL' }).click();
  await dialog.getByRole('textbox', { name: 'Client metadata document URL' }).fill('http://insecure.example.test/m.json');
  await dialog.getByRole('button', { name: 'Fetch metadata' }).click();
  await expect(dialog.getByRole('alert')).toContainText('public HTTPS URL');
  await dialog.getByRole('textbox', { name: 'Client metadata document URL' }).fill('https://partner.example.test/m.json');
  await dialog.getByRole('button', { name: 'Fetch metadata' }).click();
  await expect(dialog.getByRole('status')).toContainText('prefilled from the metadata document');
  await expect(dialog.getByRole('textbox', { name: 'Name' })).toHaveValue('Imported Partner');
  await expect(dialog.getByRole('radio', { name: /Single Page App/ })).toBeChecked();
  await expect(dialog.getByRole('switch', { name: 'This application is owned by a third party' })).toBeChecked();
  await expect(dialog.getByRole('textbox', { name: /Callback URLs/ })).toHaveValue('https://partner.example.test/callback');
  expect(state.posts).toEqual([]);
});

test('settings rename, rotate with confirmation, and delete from the danger zone', async ({ page }) => {
  const app = application({ name: 'Orders backend', application_type: 'regular_web', confidential: true, redirect_uris: ['https://orders.example.test/cb'] });
  const state = await workspace(page, { apps: [app] });
  await page.goto(`${listUrl}&app=${app.id}`);
  await expect(page.getByRole('heading', { name: 'Orders backend' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Client ID' })).toHaveValue(app.client_id);
  await expect(page.getByRole('textbox', { name: 'Application type' })).toHaveValue('Regular Web App');

  await page.getByRole('textbox', { name: 'Name' }).fill('Orders API');
  await page.getByRole('switch', { name: 'This application is owned by a third party' }).check();
  await expect(page.getByText("Saving revokes this application's existing tokens.", { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('heading', { name: 'Orders API' })).toBeVisible();
  expect(state.patches.at(-1).body).toEqual({ expected_revision: 0, name: 'Orders API', third_party: true });

  await page.getByRole('textbox', { name: 'Back-channel logout URI (HTTPS)' }).fill('https://orders.example.test/oidc/bcl');
  await page.getByRole('button', { name: 'Save redirects' }).click();
  expect(state.patches.at(-1).body).toEqual({
    expected_revision: 1,
    redirect_uris: ['https://orders.example.test/cb'],
    post_logout_redirect_uris: [],
    backchannel_logout_uri: 'https://orders.example.test/oidc/bcl',
  });

  await page.getByRole('button', { name: 'Rotate secret' }).click();
  const confirm = page.getByRole('dialog', { name: 'Rotate client secret?' });
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  expect(state.rotations).toBe(0);
  await page.getByRole('button', { name: 'Rotate secret' }).click();
  await page.getByRole('dialog', { name: 'Rotate client secret?' }).getByRole('button', { name: 'Rotate secret' }).click();
  const rotated = page.getByRole('dialog', { name: 'New client secret' });
  await expect(rotated.getByRole('textbox', { name: 'Client secret' })).toHaveValue('rotated-secret-1');
  await rotated.getByRole('button', { name: 'I have stored the secret' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.content()).not.toContain('rotated-secret-1');

  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  const remove = page.getByRole('dialog', { name: 'Delete Orders API?' });
  const submit = remove.getByRole('button', { name: 'Delete application' });
  await expect(submit).toBeDisabled();
  await remove.getByRole('textbox', { name: 'Type Orders API to confirm' }).fill('Orders');
  await expect(submit).toBeDisabled();
  await remove.getByRole('textbox', { name: 'Type Orders API to confirm' }).fill('Orders API');
  await submit.click();
  await expect(page).toHaveURL(/section=applications$/);
  await expect(page.getByRole('heading', { name: 'No applications yet' })).toBeVisible();
  expect(state.lifecycle).toEqual([{ id: app.id, body: { action: 'delete', expected_revision: 3, confirm_client_id: app.client_id } }]);
});
