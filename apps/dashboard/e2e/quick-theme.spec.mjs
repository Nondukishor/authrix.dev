import fs from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const tenantId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const realmId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

// Valid 1x1 RGBA PNG
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==',
  'base64',
);

async function mockBrandingWorkspace(page, initialThemes = []) {
  const installed = [...initialThemes];
  const installedPackages = new Map();
  for (const t of initialThemes) {
    if (t._pkg) installedPackages.set(t.id, t._pkg);
  }
  const calls = { installed: [], selected: [] };

  await page.route('**/api-backend/**', async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const path = url.pathname.replace(/^\/api-backend/, '');

    if (path === '/buyer-api/workspaces' && method === 'GET') {
      return route.fulfill({
        status: 200,
        json: [
          {
            id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
            tenant_id: tenantId,
            tenant_slug: 'acme',
            name: 'Acme',
            plan: 'professional',
            environments: [
              { id: realmId, name: 'acme-dev', environment: 'development', is_default: true },
            ],
          },
        ],
      });
    }
    const rootOrg = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    if (path === `/realms/${realmId}/admin-api/scopes` && method === 'GET') {
      return route.fulfill({
        status: 200,
        json: [
          {
            organization_id: rootOrg,
            name: 'Acme Workspace',
            permissions: [
              { permission: 'admin:users:read', subtree: true },
              { permission: 'admin:branding:manage', subtree: true },
            ],
          },
        ],
      });
    }
    if (path === `/realms/${realmId}/admin-api/orgs/${rootOrg}/organizations` && method === 'GET') {
      return route.fulfill({
        status: 200,
        json: [{ id: rootOrg, parent_id: null, name: 'Acme Workspace', depth: 0 }],
      });
    }
    if (path === `/realms/${realmId}/admin-api/orgs/${rootOrg}/users` && method === 'GET') {
      return route.fulfill({ status: 200, json: [] });
    }
    if (path === `/realms/${realmId}/buyer-api/environments` && method === 'GET') {
      return route.fulfill({
        status: 200,
        json: {
          tenant: 'acme',
          workspace_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          workspace_name: 'Acme',
          can_manage: true,
          can_create_production: true,
          environments: [{ id: realmId, name: 'Development', environment: 'development' }],
        },
      });
    }
    if (path === `/realms/${realmId}/buyer-api/summary` && method === 'GET') {
      return route.fulfill({
        status: 200,
        json: {
          selected_plan: 'professional',
          effective_plan: 'professional',
          subscription_state: 'active',
          mau: 2,
          mau_quota: 25000,
          applications: 1,
          application_limit: null,
          trial_ends_at: null,
          organizations: 1,
          recent_security_events: 0,
        },
      });
    }
    if (path === `/realms/${realmId}/buyer-api/branding` && method === 'GET') {
      return route.fulfill({
        status: 200,
        json: {
          brand_name: 'Acme',
          welcome_message: 'Sign in to Acme.',
          primary_color: '#087A4E',
          logo_url: null,
          favicon_url: null,
          background_color: null,
          custom_css: null,
        },
      });
    }
    if (path === `/realms/${realmId}/buyer-api/branding/scopes` && method === 'GET') {
      return route.fulfill({ status: 200, json: { applications: [], organizations: [] } });
    }
    if (path === `/realms/${realmId}/buyer-api/domains` && method === 'GET') {
      return route.fulfill({ status: 200, json: [] });
    }
    if (path.startsWith(`/realms/${realmId}/buyer-api/email`) && method === 'GET') {
      if (path.endsWith('/provider')) {
        return route.fulfill({ status: 200, json: { configured: false } });
      }
      return route.fulfill({ status: 200, json: [] });
    }
    if (path === `/realms/${realmId}/buyer-api/themes` && method === 'GET') {
      return route.fulfill({
        status: 200,
        json: installed.map(({ _pkg, ...rest }) => rest),
      });
    }
    if (path === `/realms/${realmId}/buyer-api/themes` && method === 'POST') {
      const pkg = JSON.parse(route.request().postData() || '{}');
      calls.installed.push(pkg);
      const id = `10000000-0000-4000-8000-${String(installed.length + 1).padStart(12, '0')}`;
      const summary = {
        id,
        name: pkg.name,
        version: pkg.version,
        locales: Object.keys(pkg.messages || {}),
        has_logo: Boolean(pkg.logo),
        has_favicon: Boolean(pkg.favicon),
        selected_by: [],
      };
      installed.push(summary);
      installedPackages.set(id, pkg);
      return route.fulfill({ status: 201, json: summary });
    }
    const pkgMatch = path.match(new RegExp(`^/realms/${realmId}/buyer-api/themes/([^/]+)/package$`));
    if (pkgMatch && method === 'GET') {
      const pkg = installedPackages.get(pkgMatch[1]);
      return route.fulfill({ status: pkg ? 200 : 404, json: pkg ?? { error: 'not found' } });
    }
    if (path === `/realms/${realmId}/buyer-api/login-theme` && method === 'PUT') {
      const body = JSON.parse(route.request().postData() || '{}');
      calls.selected.push(body);
      for (const item of installed) {
        item.selected_by = body.theme_id === item.id ? [realmId] : [];
      }
      return route.fulfill({ status: 204, body: '' });
    }
    return route.fulfill({ status: 200, json: [] });
  });

  return calls;
}

test('Quick Theme WYSIWYG editor previews colors, layout, assets, CSS, and text, passes WCAG 2.1 AA, and exports/installs valid packages', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const calls = await mockBrandingWorkspace(page);

  await page.goto(`/dashboard?realm=${realmId}&section=branding`);
  const themesSection = page.getByRole('region', { name: 'Login themes' });
  await expect(themesSection).toBeVisible();

  await themesSection.getByRole('button', { name: 'Quick Theme builder' }).click();
  const editor = page.getByRole('region', { name: 'Quick Theme builder' });
  await expect(editor).toBeVisible();

  // No FreeMarker template or JavaScript editing fields exist
  await expect(editor.locator('textarea[name*="template"], textarea[name*="script"]')).toHaveCount(0);

  // Accessibility check on open Quick Theme builder (preview iframe intentionally blocks scripts)
  const axe = await new AxeBuilder({ page })
    .include('[aria-label="Quick Theme builder"]')
    .exclude('iframe[title="Live login theme preview"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);

  // Edit metadata, colors, CSS, assets, and localized text
  await editor.getByLabel('Theme name').fill('acme-quick');
  await editor.getByLabel('Theme version').fill('1.2.0');
  await editor.getByLabel('Theme primary color', { exact: true }).fill('#B45309');
  await editor.getByLabel('Theme background color', { exact: true }).fill('#F8FAFC');
  await editor.getByLabel('Theme CSS').fill('.kc-login-card { border-radius: 22px !important; }');

  await editor.getByLabel('Theme logo PNG file').setInputFiles({
    name: 'logo.png',
    mimeType: 'image/png',
    buffer: TINY_PNG,
  });
  await editor.getByLabel('Theme favicon file').setInputFiles({
    name: 'favicon.png',
    mimeType: 'image/png',
    buffer: TINY_PNG,
  });
  await expect(editor.getByAltText('Theme favicon preview')).toBeVisible();

  // Add French locale and override login heading
  await editor.getByLabel('Add locale').fill('fr');
  await editor.getByRole('button', { name: 'Add', exact: true }).click();
  await editor.getByLabel('Source phrase').fill('Sign in to your workspace');
  await editor.getByLabel('Custom text').fill('Connexion espace Acme');
  await editor.getByRole('button', { name: 'Set text' }).click();

  // Verify live preview iframe updates styles, logo, and localized text without scripts
  const previewFrame = editor.frameLocator('iframe[title="Live login theme preview"]');
  await expect(previewFrame.getByRole('heading', { name: 'Connexion espace Acme' })).toBeVisible();
  await expect(previewFrame.locator('img.kc-login-logo')).toBeVisible();

  const previewStyles = await previewFrame.locator('main.kc-login').evaluate((main) => {
    const card = main.querySelector('.kc-login-card');
    const primaryBtn = main.querySelector('.kc-btn-primary');
    return {
      layout: main.getAttribute('data-kc-layout'),
      page: main.getAttribute('data-kc-page'),
      canvasBg: getComputedStyle(main).backgroundColor,
      cardRadius: card ? getComputedStyle(card).borderRadius : '',
      btnBg: primaryBtn ? getComputedStyle(primaryBtn).backgroundColor : '',
    };
  });
  expect(previewStyles).toEqual({
    layout: 'keycloak.v2',
    page: 'login',
    canvasBg: 'rgb(248, 250, 252)',
    cardRadius: '22px',
    btnBg: 'rgb(180, 83, 9)',
  });

  // Switch layout to split and preview page to Consent
  await editor.getByLabel('Page layout').click();
  await page.getByRole('option', { name: 'Split brand panel' }).click();
  await editor.getByLabel('Preview page').click();
  await page.getByRole('option', { name: 'Consent' }).click();
  await expect(previewFrame.locator('main.kc-login[data-kc-layout="split"][data-kc-page="consent"]')).toBeVisible();

  // Download installable JSON package and verify schema
  const downloadPromise = page.waitForEvent('download');
  await editor.getByRole('button', { name: 'Download package (.json)' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('acme-quick-1.2.0.json');
  const downloadedPath = await download.path();
  const exportedPkg = JSON.parse(await fs.readFile(downloadedPath, 'utf8'));
  expect(Object.keys(exportedPkg).sort()).toEqual([
    'css',
    'favicon',
    'logo',
    'messages',
    'name',
    'properties',
    'type',
    'version',
  ]);
  expect(exportedPkg.type).toBe('login');
  expect(exportedPkg.properties).toEqual({
    layout: 'split',
    primary_color: '#b45309',
    background_color: '#f8fafc',
  });
  expect(exportedPkg.messages).toEqual({
    fr: { 'Sign in to your workspace': 'Connexion espace Acme' },
  });

  // Install & apply directly to environment
  await editor.getByRole('button', { name: 'Install & apply theme' }).click();
  await expect(themesSection.getByText('Theme built, installed, and applied to this environment.')).toBeVisible();
  expect(calls.installed).toHaveLength(1);
  expect(calls.selected).toEqual([{ theme_id: '10000000-0000-4000-8000-000000000001' }]);
});

test('Quick Theme rejects unsafe CSS, non-PNG logos, and invalid locales, and can customize an installed theme', async ({
  page,
}) => {
  const seedPkg = {
    name: 'corp-theme',
    version: '2.0.3',
    type: 'login',
    properties: { primary_color: '#1d4ed8', layout: 'keycloak.v2' },
    css: '.kc-login-card { border-radius: 12px; }',
    messages: { en: { 'Sign in': 'Corporate Login' } },
  };
  const calls = await mockBrandingWorkspace(page, [
    {
      id: '22222222-2222-4222-8222-222222222222',
      name: 'corp-theme',
      version: '2.0.3',
      locales: ['en'],
      has_logo: false,
      has_favicon: false,
      selected_by: [realmId],
      _pkg: seedPkg,
    },
  ]);

  await page.goto(`/dashboard?realm=${realmId}&section=branding`);
  const themesSection = page.getByRole('region', { name: 'Login themes' });
  await themesSection.getByRole('button', { name: 'Customize' }).click();

  const editor = page.getByRole('region', { name: 'Quick Theme builder' });
  await expect(editor.getByLabel('Theme name')).toHaveValue('corp-theme');
  await expect(editor.getByLabel('Theme version')).toHaveValue('2.0.4');

  // Disallowed CSS directives block installation and export
  for (const unsafeCss of [
    '@import url("https://evil.example/x.css");',
    '</style><script>alert(1)</script>',
    'body { background: url("javascript:alert(1)"); }',
  ]) {
    await editor.getByLabel('Theme CSS').fill(unsafeCss);
    await expect(editor.getByRole('button', { name: 'Install & apply theme' })).toBeDisabled();
    await expect(editor.getByRole('button', { name: 'Download package (.json)' })).toBeDisabled();
  }

  // Restore valid CSS, test non-PNG logo refusal and invalid locale refusal
  await editor.getByLabel('Theme CSS').fill('.kc-login-card { border-radius: 10px; }');
  await editor.getByLabel('Theme logo PNG file').setInputFiles({
    name: 'fake.png',
    mimeType: 'image/png',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf8'),
  });
  await expect(editor.getByRole('alert')).toContainText('Logo must be a valid PNG image.');

  await editor.getByLabel('Add locale').fill('EN_US');
  await editor.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(editor.getByRole('alert')).toContainText('Locale code must match ll or ll-RR');

  expect(calls.installed).toHaveLength(0);
});
