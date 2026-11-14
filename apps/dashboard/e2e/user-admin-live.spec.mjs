// USERADMIN-01 live check: user, role and application-permission administration in a real
// browser, through this dashboard, against a disposable identity API. Run by
// `scripts/user_admin_regression.py`, which starts the database and API, seeds the fixture and
// sets the variables below. The session value is random per run and never printed.
import { test, expect } from '@playwright/test';

test.skip(!process.env.USER_ADMIN_LIVE, 'needs scripts/user_admin_regression.py');
test.describe.configure({ mode: 'serial' });

const realm = process.env.USER_ADMIN_REALM;
const dashboard = (section) => `/dashboard?realm=${realm}&section=${section}`;

test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([{ name: 'identity_session', value: process.env.USER_ADMIN_SESSION, url: baseURL }]);
});

test('edits a user profile and verifies the address by hand', async ({ page }) => {
  await page.goto(dashboard('users'));
  const row = page.getByRole('row').filter({ hasText: 'casey.lee' });
  await expect(row.getByText('Not Verified', { exact: true })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'drew' }).getByText('Disabled', { exact: true })).toBeVisible();
  await row.getByRole('button', { name: 'Manage' }).click();
  const drawer = page.getByRole('presentation').filter({ hasText: 'Overview & Security' });

  await drawer.getByRole('button', { name: 'Edit Profile' }).click();
  const form = drawer.getByRole('form', { name: 'Edit Profile' });
  await expect(form.getByLabel('Email')).toHaveValue('new.casey@example.test');
  // The server refuses a username another user holds; the form stays open with the reason.
  await form.getByLabel('Username').fill('drew');
  await form.getByRole('button', { name: 'Save Changes' }).click();
  await expect(drawer.getByText('username or email address already in use')).toBeVisible();
  await form.getByLabel('Username').fill('casey.lee');
  await form.getByLabel('First Name').fill('Live');
  await form.getByRole('button', { name: 'Save Changes' }).click();
  await expect(form).toHaveCount(0);
  await expect(drawer.getByText('Live', { exact: true })).toBeVisible();

  page.once('dialog', (dialog) => dialog.accept());
  await drawer.getByRole('button', { name: 'Mark Verified' }).click();
  await expect(drawer.getByRole('button', { name: 'Mark Not Verified' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('row').filter({ hasText: 'casey.lee' }).getByText('Verified', { exact: true })).toBeVisible();
});

test('renames a role', async ({ page }) => {
  await page.goto(dashboard('roles'));
  await page.getByRole('row').filter({ hasText: 'Support specialist' }).getByRole('button', { name: 'Manage' }).click();
  const drawer = page.getByRole('presentation').filter({ hasText: 'Delete Role' });
  await drawer.getByLabel('Role Name').fill('Helpdesk');
  await drawer.getByRole('button', { name: 'Rename' }).click();
  await expect(drawer.getByText('a role with this name already exists')).toBeVisible();
  await drawer.getByLabel('Role Name').fill('Live role');
  await drawer.getByRole('button', { name: 'Rename' }).click();
  await expect(page.getByText('Role "Support specialist" renamed to "Live role".')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('table')).toContainText('Live role');
});

test('creates, disables and deletes an application permission; the admin namespace is refused', async ({ page }) => {
  await page.goto(dashboard('permissions'));
  await expect(page.getByText('No application permissions yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Create permission' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Permission name').fill('admin:users:manage');
  await dialog.getByRole('button', { name: 'Create permission' }).click();
  await expect(dialog.getByText('the admin: namespace is reserved')).toBeVisible();

  await dialog.getByLabel('Permission name').fill('live:read');
  await dialog.getByLabel('Description').fill('Live check');
  await dialog.getByRole('button', { name: 'Create permission' }).click();
  await expect(dialog).toHaveCount(0);
  const row = page.getByRole('row').filter({ hasText: 'live:read' });
  await expect(row.getByText('Enabled', { exact: true })).toBeVisible();

  await page.getByRole('switch', { name: 'Enabled: live:read' }).click();
  await expect(row.getByText('Disabled', { exact: true })).toBeVisible();
  await page.reload();
  await expect(row.getByText('Disabled', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Delete: live:read' }).click();
  await page.getByRole('dialog', { name: 'Delete permission' }).getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('No application permissions yet.')).toBeVisible();

  await page.getByText('Built-in console permissions').click();
  await expect(page.getByText('admin:users:manage', { exact: true })).toBeVisible();
});
