// KC-QUICK-THEME live end-to-end check: opens the real dashboard Branding -> Login themes
// Quick Theme WYSIWYG editor against a disposable identity-api + PostgreSQL instance, edits
// colors, layout, custom CSS, PNG logo, favicon, and locale text overrides, downloads the
// generated package JSON, installs & applies the theme from the UI, and verifies on the live
// /login page that the newly built theme renders end-to-end.
import { test, expect } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';

test.skip(!process.env.QUICK_THEME_LIVE, 'needs scripts/runtime_regression.py --quick-theme');
test.describe.configure({ mode: 'serial' });

const API = process.env.API_URL;
const ORIGIN = process.env.CONSOLE_ORIGIN;

function makePngBuffer(width = 32, height = 16) {
  function crc32(buf) {
    let c = 0xffffffff;
    for (const byte of buf) {
      c ^= byte;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    return (c ^ 0xffffffff) >>> 0;
  }
  function chunk(type, data) {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const payload = Buffer.concat([t, data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(payload), 0);
    return Buffer.concat([len, payload, crc]);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const pixels = Buffer.concat(
    Array.from({ length: height }, () => {
      const r = Buffer.alloc(1 + width * 4);
      for (let i = 0; i < width; i++) {
        r[1 + i * 4] = 0x7c;
        r[1 + i * 4 + 1] = 0x2d;
        r[1 + i * 4 + 2] = 0x12;
        r[1 + i * 4 + 3] = 0xff;
      }
      return r;
    }),
  );
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function admin(method, urlPath, body, expected) {
  const res = await fetch(API + urlPath, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.ADMIN_API_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const ok = Array.isArray(expected) ? expected.includes(res.status) : res.status === expected;
  expect(ok, `${method} ${urlPath} -> ${res.status}: ${text}`).toBe(true);
  return text ? JSON.parse(text) : null;
}

const fixture = {};

test.beforeAll(async () => {
  const slug = `kc-quick-theme-${randomBytes(5).toString('hex')}`;
  const tenant = await admin('POST', '/v1/tenants', { slug }, 201);
  const realm = await admin('POST', '/v1/realms', { tenant_id: tenant.id, name: 'quick-theme-realm' }, 201);
  const org = await admin('POST', '/v1/organizations', { tenant_id: tenant.id, realm_id: realm.id, name: 'Root' }, 201);
  const role = await admin('POST', '/v1/roles', {
    tenant_id: tenant.id,
    realm_id: realm.id,
    name: 'Workspace Owner',
    permissions: [
      'admin:users:read',
      'admin:branding:manage',
      'admin:subscription:read',
      'admin:audit:read',
      'admin:applications:manage',
    ],
  }, 201);
  const owner = await admin('POST', '/v1/users', { tenant_id: tenant.id, realm_id: realm.id, username: 'owner' }, 201);
  const password = randomBytes(18).toString('base64url');
  await admin('POST', '/v1/credentials/password', { tenant_id: tenant.id, user_id: owner.id, password }, 204);
  await admin('PUT', `/v1/tenants/${tenant.id}/users/${owner.id}/profile`, {
    email: 'owner@quicktheme.test',
    first_name: 'Taylor',
    last_name: 'Owner',
  }, 204);
  await admin('POST', '/v1/memberships', { tenant_id: tenant.id, organization_id: org.id, user_id: owner.id }, [201, 204]);
  await admin('POST', '/v1/role-assignments', {
    tenant_id: tenant.id,
    organization_id: org.id,
    user_id: owner.id,
    role_id: role.id,
    scope: 'subtree',
  }, [201, 204]);

  Object.assign(fixture, { tenant: tenant.id, realm: realm.id, password });
});

test('Quick Theme builder creates, exports, installs, and applies a live login theme end-to-end', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();

  const acctReturn = `/realms/${fixture.realm}/console/account`;
  await page.goto(`/login?return_to=${encodeURIComponent(acctReturn)}`);
  await page.fill('input[name=username]', 'owner');
  await page.fill('input[name=password]', fixture.password);
  await page.locator('form[action="/browser/login"] button[type=submit]').click();
  await expect(page).toHaveURL(`${ORIGIN}${acctReturn}`);

  await page.goto(`/dashboard?realm=${fixture.realm}&section=branding`);
  const themesSection = page.getByRole('region', { name: 'Login themes' });
  await expect(themesSection).toBeVisible();

  await themesSection.getByRole('button', { name: 'Quick Theme builder' }).click();
  const editor = page.getByRole('region', { name: 'Quick Theme builder' });
  await expect(editor).toBeVisible();

  await editor.getByLabel('Theme name').fill('studio-amber');
  await editor.getByLabel('Theme version').fill('1.0.0');
  await editor.getByLabel('Theme primary color', { exact: true }).fill('#9A3412');
  await editor.getByLabel('Theme background color', { exact: true }).fill('#FFF7ED');
  await editor.getByLabel('Theme CSS').fill('.kc-login-card { border-radius: 20px !important; }');

  const png = makePngBuffer();
  await editor.getByLabel('Theme logo PNG file').setInputFiles({
    name: 'brand-logo.png',
    mimeType: 'image/png',
    buffer: png,
  });
  await editor.getByLabel('Theme favicon file').setInputFiles({
    name: 'brand-favicon.png',
    mimeType: 'image/png',
    buffer: png,
  });

  await editor.getByLabel('Source phrase').fill('Sign in');
  await editor.getByLabel('Custom text').fill('Enter Studio Amber');
  await editor.getByRole('button', { name: 'Set text' }).click();

  // Export package JSON and verify server round-trip shape
  const downloadPromise = page.waitForEvent('download');
  await editor.getByRole('button', { name: 'Download package (.json)' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('studio-amber-1.0.0.json');
  const downloaded = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
  expect(downloaded.name).toBe('studio-amber');
  expect(downloaded.type).toBe('login');

  // Install & apply directly to the live realm
  await editor.getByRole('button', { name: 'Install & apply theme' }).click();
  await expect(themesSection.getByText('Theme built, installed, and applied to this environment.')).toBeVisible();
  await expect(themesSection.getByText('Active')).toBeVisible();

  // Open a fresh unauthenticated context and verify the live /login page renders the Quick Theme package
  const anonContext = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  const anonPage = await anonContext.newPage();
  await anonPage.goto(`${ORIGIN}/login?return_to=${encodeURIComponent(acctReturn)}`);
  await expect(anonPage.getByRole('button', { name: 'Enter Studio Amber' })).toBeVisible();
  await expect(anonPage.locator('img.kc-login-logo')).toBeVisible();
  const liveStyles = await anonPage.evaluate(() => {
    const main = document.querySelector('main.kc-login');
    const card = document.querySelector('.kc-login-card');
    return {
      canvasBg: main ? getComputedStyle(main).backgroundColor : '',
      cardRadius: card ? getComputedStyle(card).borderRadius : '',
      cardTop: card ? getComputedStyle(card).borderTopColor : '',
    };
  });
  expect(liveStyles).toEqual({
    canvasBg: 'rgb(255, 247, 237)',
    cardRadius: '20px',
    cardTop: 'rgb(154, 52, 18)',
  });

  await anonContext.close();
  await context.close();
});
