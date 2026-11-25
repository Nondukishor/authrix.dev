// KC-LOGIN-V2 live end-to-end check: installs a real login theme package in a disposable
// identity-api + PostgreSQL instance, selects it on the realm, and verifies in headless Chromium
// that every Keycloak login page type (login, register, reset, otp, webauthn, consent, error,
// info, update-profile, terms) renders with the installed theme's CSS, colors, logo, favicon,
// and text overrides, saving visual snapshots under evidence/KC-LOGIN-V2/snapshots/.
import { test, expect } from '@playwright/test';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

test.skip(!process.env.LOGIN_V2_LIVE, 'needs scripts/runtime_regression.py --login-v2');
test.describe.configure({ mode: 'serial' });

const API = process.env.API_URL;
const ORIGIN = process.env.CONSOLE_ORIGIN;
const SNAP_DIR = path.resolve(process.cwd(), '../../evidence/KC-LOGIN-V2/snapshots');

function makePng(width = 32, height = 16) {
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
  const pixels = Buffer.concat(Array.from({ length: height }, () => {
    const r = Buffer.alloc(1 + width * 4);
    for (let i = 0; i < width; i++) {
      r[1 + i * 4] = 0x00;
      r[1 + i * 4 + 1] = 0x52;
      r[1 + i * 4 + 2] = 0xcc;
      r[1 + i * 4 + 3] = 0xff;
    }
    return r;
  }));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64');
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
  const checkStatus = Array.isArray(expected) ? expected.includes(res.status) : res.status === expected;
  expect(checkStatus, `${method} ${urlPath} -> ${res.status}: ${text}`).toBe(true);
  return text ? JSON.parse(text) : null;
}

const fixture = {};

test.beforeAll(async () => {
  fs.mkdirSync(SNAP_DIR, { recursive: true });
  const slug = `kc-login-v2-${randomBytes(5).toString('hex')}`;
  const tenant = await admin('POST', '/v1/tenants', { slug }, 201);
  const realm = await admin('POST', '/v1/realms', { tenant_id: tenant.id, name: 'v2-realm' }, 201);
  await admin('PUT', `/v1/realms/${realm.id}/authentication-policy`, {
    otp: 'conditional',
    otp_roles: [],
    verify_email: false,
    terms_required: false,
    reset_password_allowed: true,
    passwordless_email: false,
  }, 204);
  const org = await admin('POST', '/v1/organizations', { tenant_id: tenant.id, realm_id: realm.id, name: 'Root' }, 201);
  const role = await admin('POST', '/v1/roles', {
    tenant_id: tenant.id,
    realm_id: realm.id,
    name: 'Theme Owner',
    permissions: ['admin:branding:manage', 'admin:subscription:read'],
  }, 201);
  const owner = await admin('POST', '/v1/users', { tenant_id: tenant.id, realm_id: realm.id, username: 'owner' }, 201);
  const password = randomBytes(18).toString('base64url');
  await admin('POST', '/v1/credentials/password', { tenant_id: tenant.id, user_id: owner.id, password }, 204);
  await admin('PUT', `/v1/tenants/${tenant.id}/users/${owner.id}/profile`, {
    email: 'owner@acme.test',
    first_name: 'Alex',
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
  await admin('POST', '/v1/clients', {
    realm_id: realm.id,
    client_id: 'portal-web',
    redirect_uris: ['https://portal.example.test/cb'],
  }, 201);

  Object.assign(fixture, { tenant: tenant.id, realm: realm.id, owner: owner.id, password });
});

test('installed Login v2 theme styles all 10 Keycloak page types end-to-end', async ({ browser }) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  const page = await context.newPage();

  const acctReturn = `/realms/${fixture.realm}/console/account`;
  await page.goto(`/login?return_to=${encodeURIComponent(acctReturn)}`);
  await page.fill('input[name=username]', 'owner');
  await page.fill('input[name=password]', fixture.password);
  await page.locator('form[action="/browser/login"] button[type=submit]').click();
  await expect(page).toHaveURL(`${ORIGIN}${acctReturn}`);

  const logoPng = makePng();
  const pkg = {
    name: 'acme-pf5',
    version: '2.0.0',
    type: 'login',
    properties: {
      primary_color: '#0052cc',
      background_color: '#f4f6f9',
      layout: 'keycloak.v2',
    },
    css: [
      '.kc-login-card { border-radius: 14px !important; }',
      '[data-kc-page="terms"] .kc-login-card { border-bottom-width: 3px !important; }',
    ].join('\n'),
    messages: {
      en: {
        'Sign in': 'Sign in to Acme PF5',
        'Create an account': 'Register Acme Account',
        'Forgot your password?': 'Recover Acme Password',
        'Enter your verification code': 'Acme Two-Step Code',
        'Add a passkey': 'Enroll Acme Passkey',
        'Authorize portal-web': 'Approve Portal Web Access',
        'Access was declined': 'Acme Access Declined',
        'Check your email': 'Check Your Acme Inbox',
        'Update profile': 'Review Acme Profile',
        'Terms and conditions': 'Acme Service Agreement',
      },
    },
    logo: logoPng,
    favicon: logoPng,
  };

  const cookies = await context.cookies();
  const sessionCookie = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  const installRes = await fetch(`${ORIGIN}/realms/${fixture.realm}/buyer-api/themes`, {
    method: 'POST',
    headers: {
      Cookie: sessionCookie,
      Origin: ORIGIN,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(pkg),
  });
  expect(installRes.status).toBe(201);
  const installed = await installRes.json();

  const selectRes = await fetch(`${ORIGIN}/realms/${fixture.realm}/buyer-api/login-theme`, {
    method: 'PUT',
    headers: {
      Cookie: sessionCookie,
      Origin: ORIGIN,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ theme_id: installed.id }),
  });
  expect(selectRes.status).toBe(204);

  async function assertThemed(pageType, expectedHeading) {
    const root = page.locator(`main.pf-v5-c-login.kc-login[data-kc-page="${pageType}"]`);
    await expect(root, `root for ${pageType}`).toBeVisible();
    await expect(page.getByRole('heading', { name: expectedHeading }), `heading for ${pageType}`).toBeVisible();
    const logo = page.locator('img.kc-login-logo');
    await expect(logo, `logo for ${pageType}`).toBeVisible();
    await expect(logo).toHaveAttribute('src', `/browser/theme-assets/${installed.id}/logo`);

    const computed = await page.evaluate(() => {
      const main = document.querySelector('main.kc-login');
      const card = document.querySelector('.kc-login-card');
      const favicon = document.querySelector('link[rel="icon"]');
      return {
        bg: main ? getComputedStyle(main).backgroundColor : '',
        radius: card ? getComputedStyle(card).borderRadius : '',
        borderTop: card ? getComputedStyle(card).borderTopColor : '',
        faviconHref: favicon ? favicon.getAttribute('href') : '',
      };
    });
    expect(computed.bg, `bg on ${pageType}`).toBe('rgb(244, 246, 249)');
    expect(computed.radius, `radius on ${pageType}`).toBe('14px');
    expect(computed.borderTop, `borderTop on ${pageType}`).toBe('rgb(0, 82, 204)');
    expect(computed.faviconHref, `favicon on ${pageType}`).toBe(`/browser/theme-assets/${installed.id}/favicon`);

    await page.screenshot({
      path: path.join(SNAP_DIR, `${pageType}-themed.png`),
      fullPage: true,
      caret: 'initial',
    });
  }

  // 1. login
  await page.goto(`/login?return_to=${encodeURIComponent(acctReturn)}`);
  await assertThemed('login', 'Sign in to Acme PF5');

  // 2. register
  await page.goto(`/browser/signup?return_to=${encodeURIComponent(acctReturn)}`);
  await assertThemed('register', 'Register Acme Account');

  // 3. reset
  await page.goto(`/browser/reset-password?return_to=${encodeURIComponent(acctReturn)}`);
  await assertThemed('reset', 'Recover Acme Password');

  // 4. otp (resolved from active browser session cookie)
  await page.goto('/browser/mfa');
  await assertThemed('otp', 'Acme Two-Step Code');

  // 5. webauthn (resolved from active browser session cookie)
  await page.goto('/browser/passkeys');
  await assertThemed('webauthn', 'Enroll Acme Passkey');

  // 6. consent (real PKCE OAuth authorization flow)
  const verifier = 'v'.repeat(43);
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const authPath = `/realms/${fixture.realm}/protocol/openid-connect/auth?${new URLSearchParams({
    client_id: 'portal-web',
    redirect_uri: 'https://portal.example.test/cb',
    response_type: 'code',
    scope: 'openid',
    state: 'state-login-v2-check',
    code_challenge: challenge,
    code_challenge_method: 'S256',
  })}`;
  await page.goto(authPath);
  await expect(page).toHaveURL(/\/browser\/consent\?return_to=/);
  await assertThemed('consent', 'Approve Portal Web Access');

  // 7. error
  await page.goto(`/browser/error?code=access_denied&return_to=${encodeURIComponent(acctReturn)}`);
  await assertThemed('error', 'Acme Access Declined');

  // 8. info
  await page.goto(`/browser/info?code=reset_sent&return_to=${encodeURIComponent(acctReturn)}`);
  await assertThemed('info', 'Check Your Acme Inbox');

  // 9. terms (real TERMS_AND_CONDITIONS required action via realm policy)
  await admin('PUT', `/v1/realms/${fixture.realm}/authentication-policy`, {
    otp: 'conditional',
    otp_roles: [],
    verify_email: false,
    terms_required: true,
    reset_password_allowed: true,
    passwordless_email: false,
  }, 204);
  await page.goto(`/browser/required-actions?return_to=${encodeURIComponent(acctReturn)}`);
  await assertThemed('terms', 'Acme Service Agreement');
  await page.getByRole('button', { name: 'Accept' }).click();
  await expect(page).toHaveURL(`${ORIGIN}${acctReturn}`);

  // 10. update-profile (real UPDATE_PROFILE required action triggered by verify_email + missing email on a second user)
  const member = await admin('POST', '/v1/users', { tenant_id: fixture.tenant, realm_id: fixture.realm, username: 'jordan' }, 201);
  const memberPw = randomBytes(18).toString('base64url');
  await admin('POST', '/v1/credentials/password', { tenant_id: fixture.tenant, user_id: member.id, password: memberPw }, 204);
  await admin('PUT', `/v1/realms/${fixture.realm}/authentication-policy`, {
    otp: 'conditional',
    otp_roles: [],
    verify_email: true,
    terms_required: false,
    reset_password_allowed: true,
    passwordless_email: false,
  }, 204);

  const memberCtx = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  const memberPage = await memberCtx.newPage();
  await memberPage.goto(authPath);
  await expect(memberPage).toHaveURL(/\/login\?return_to=/);
  await memberPage.fill('input[name=username]', 'jordan');
  await memberPage.fill('input[name=password]', memberPw);
  await memberPage.locator('form[action="/browser/login"] button[type=submit]').click();
  await expect(memberPage).toHaveURL(/\/browser\/required-actions\?return_to=/);
  await expect(memberPage.locator('main.pf-v5-c-login.kc-login[data-kc-page="update-profile"]')).toBeVisible();
  await expect(memberPage.getByRole('heading', { name: 'Review Acme Profile' })).toBeVisible();
  const mpStyles = await memberPage.evaluate(() => ({
    bg: getComputedStyle(document.querySelector('main.kc-login')).backgroundColor,
    radius: getComputedStyle(document.querySelector('.kc-login-card')).borderRadius,
    borderTop: getComputedStyle(document.querySelector('.kc-login-card')).borderTopColor,
  }));
  expect(mpStyles.bg).toBe('rgb(244, 246, 249)');
  expect(mpStyles.radius).toBe('14px');
  expect(mpStyles.borderTop).toBe('rgb(0, 82, 204)');
  await memberPage.screenshot({
    path: path.join(SNAP_DIR, 'update-profile-themed.png'),
    fullPage: true,
    caret: 'initial',
  });

  await memberCtx.close();
  await context.close();
});
