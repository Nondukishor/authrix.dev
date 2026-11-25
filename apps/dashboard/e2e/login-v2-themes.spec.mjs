import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const realm = '11111111-2222-4333-8444-555555555555';
const csrf = 'c'.repeat(64);
const returnTo = `/realms/${realm}/console/account`;

const themedPayload = {
  branding: {
    brand_name: 'Acme Cloud',
    welcome_message: 'Sign in with your Acme Cloud identity.',
    primary_color: '#0066cc',
    background_color: '#f4f6f9',
    logo_url: null,
    favicon_url: null,
    custom_css: '.kc-login-card { border-radius: 14px !important; }',
  },
  layout: 'keycloak.v2',
  messages: {
    en: {
      'Authorize demo-app': 'Grant Acme Cloud access',
      'Terms and conditions': 'Acme Cloud Terms of Service',
      'Update profile': 'Complete your Acme Cloud profile',
      'Set up two-factor authentication': 'Configure Acme Authenticator',
    },
  },
};

test('all 10 Keycloak login page types render PatternFly 5 v2 structure, pass WCAG 2.1 AA, and match visual snapshots', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 768 });

  let currentScreen = null;
  await page.route(
    (url) => url.pathname === '/api-backend/browser/consent' || url.pathname === '/api-backend/browser/required-actions',
    (route) => route.fulfill({ status: 200, json: currentScreen }),
  );

  const cases = [
    {
      pageType: 'login',
      url: '/login',
      heading: 'Sign in to your workspace',
    },
    {
      pageType: 'register',
      url: `/browser/signup?return_to=${encodeURIComponent(returnTo)}`,
      heading: 'Create an account',
    },
    {
      pageType: 'reset',
      url: `/browser/reset-password?return_to=${encodeURIComponent(returnTo)}`,
      heading: 'Forgot your password?',
    },
    {
      pageType: 'otp',
      url: '/browser/mfa',
      heading: 'Enter your verification code',
    },
    {
      pageType: 'webauthn',
      url: '/browser/passkeys',
      heading: 'Add a passkey',
    },
    {
      pageType: 'consent',
      url: `/browser/consent?return_to=${encodeURIComponent(`/realms/${realm}/protocol/openid-connect/auth?client_id=demo-app`)}`,
      heading: 'Authorize demo-app',
      screen: {
        title: 'Authorize demo-app',
        page_type: 'consent',
        blocks: [
          { kind: 'text', text: 'Requested scope: openid profile email' },
          {
            kind: 'form',
            action: '/browser/consent',
            method: 'post',
            hidden: [['csrf', csrf]],
            fields: [],
            buttons: [
              { label: 'Approve', name: 'decision', value: 'approve', primary: true, no_validate: false },
              { label: 'Deny', name: 'decision', value: 'deny', primary: false, no_validate: false },
            ],
          },
        ],
      },
    },
    {
      pageType: 'error',
      url: `/browser/error?code=access_denied&return_to=${encodeURIComponent(returnTo)}`,
      heading: 'Access was declined',
    },
    {
      pageType: 'info',
      url: `/browser/info?code=reset_sent&return_to=${encodeURIComponent(returnTo)}`,
      heading: 'Check your email',
    },
    {
      pageType: 'update-profile',
      url: `/browser/required-actions?return_to=${encodeURIComponent(returnTo)}`,
      heading: 'Update profile',
      screen: {
        title: 'Update profile',
        page_type: 'update-profile',
        blocks: [
          { kind: 'text', text: 'Please review your profile.' },
          {
            kind: 'form',
            action: '/browser/required-actions',
            method: 'post',
            hidden: [
              ['csrf', csrf],
              ['action', 'UPDATE_PROFILE'],
            ],
            fields: [
              { name: 'email', label: 'Email', kind: 'email', required: true, value: 'jordan@example.test' },
              { name: 'first_name', label: 'First name', kind: 'text', required: false, value: 'Jordan' },
              { name: 'last_name', label: 'Last name', kind: 'text', required: false, value: 'Lee' },
            ],
            buttons: [{ label: 'Save', primary: true, no_validate: false }],
          },
        ],
      },
    },
    {
      pageType: 'terms',
      url: `/browser/required-actions?return_to=${encodeURIComponent(returnTo)}`,
      heading: 'Terms and conditions',
      screen: {
        title: 'Terms and conditions',
        page_type: 'terms',
        blocks: [
          { kind: 'text', text: 'You must accept the terms and conditions of this service to continue.' },
          {
            kind: 'form',
            action: '/browser/required-actions',
            method: 'post',
            hidden: [
              ['csrf', csrf],
              ['action', 'TERMS_AND_CONDITIONS'],
            ],
            fields: [],
            buttons: [
              { label: 'Accept', name: 'decision', value: 'accept', primary: true, no_validate: false },
              { label: 'Decline', name: 'decision', value: 'decline', primary: false, no_validate: false },
            ],
          },
        ],
      },
    },
  ];

  for (const item of cases) {
    currentScreen = item.screen ?? null;
    await page.goto(item.url);
    const root = page.locator(`main.pf-v5-c-login.kc-login[data-kc-page="${item.pageType}"]`);
    await expect(root, item.pageType).toBeVisible();
    await expect(page.locator('.pf-v5-c-login__main.login-main.kc-login-card'), item.pageType).toBeVisible();
    await expect(page.getByRole('heading', { name: item.heading }), item.pageType).toBeVisible();

    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(axe.violations.map((v) => v.id), `a11y on ${item.pageType}`).toEqual([]);

    await expect(root).toHaveScreenshot(`kc-login-v2-${item.pageType}.png`, {
      caret: 'initial',
      animations: 'disabled',
    });
  }
});

test('installed theme styles protocol screens (consent, otp, update-profile, terms, error)', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });

  let screenBody = null;
  let screenStatus = 200;
  await page.route(
    (url) => url.pathname === '/api-backend/browser/consent' || url.pathname === '/api-backend/browser/required-actions',
    (route) =>
      route.fulfill({
        status: screenStatus,
        contentType: typeof screenBody === 'string' ? 'text/plain' : 'application/json',
        body: typeof screenBody === 'string' ? screenBody : JSON.stringify(screenBody),
      }),
  );
  await page.route(
    (url) => url.pathname === '/api-backend/browser/theme-context',
    (route) =>
      route.fulfill({
        status: 200,
        json: {
          resolved: true,
          realm_id: realm,
          theme_layout: themedPayload.layout,
          branding: themedPayload.branding,
          branding_scope: 'realm',
          messages: themedPayload.messages,
        },
      }),
  );

  for (const spec of [
    {
      path: `/browser/consent?return_to=${encodeURIComponent(`/realms/${realm}/protocol/openid-connect/auth?client_id=demo-app`)}`,
      pageType: 'consent',
      expectedTitle: 'Grant Acme Cloud access',
      body: {
        title: 'Authorize demo-app',
        page_type: 'consent',
        theme: themedPayload,
        blocks: [
          { kind: 'text', text: 'Requested scope: openid' },
          {
            kind: 'form',
            action: '/browser/consent',
            method: 'post',
            hidden: [['csrf', csrf]],
            fields: [],
            buttons: [{ label: 'Approve', name: 'decision', value: 'approve', primary: true, no_validate: false }],
          },
        ],
      },
    },
    {
      path: `/browser/required-actions?return_to=${encodeURIComponent(returnTo)}`,
      pageType: 'terms',
      expectedTitle: 'Acme Cloud Terms of Service',
      body: {
        title: 'Terms and conditions',
        page_type: 'terms',
        theme: themedPayload,
        blocks: [
          { kind: 'text', text: 'Accept to continue.' },
          {
            kind: 'form',
            action: '/browser/required-actions',
            method: 'post',
            hidden: [['csrf', csrf], ['action', 'TERMS_AND_CONDITIONS']],
            fields: [],
            buttons: [{ label: 'Accept', name: 'decision', value: 'accept', primary: true, no_validate: false }],
          },
        ],
      },
    },
    {
      path: `/browser/required-actions?return_to=${encodeURIComponent(returnTo)}`,
      pageType: 'update-profile',
      expectedTitle: 'Complete your Acme Cloud profile',
      body: {
        title: 'Update profile',
        page_type: 'update-profile',
        theme: themedPayload,
        blocks: [
          { kind: 'text', text: 'Please review your profile.' },
          {
            kind: 'form',
            action: '/browser/required-actions',
            method: 'post',
            hidden: [['csrf', csrf], ['action', 'UPDATE_PROFILE']],
            fields: [{ name: 'email', label: 'Email', kind: 'email', required: true, value: 'a@b.test' }],
            buttons: [{ label: 'Save', primary: true, no_validate: false }],
          },
        ],
      },
    },
    {
      path: `/browser/required-actions?return_to=${encodeURIComponent(returnTo)}`,
      pageType: 'otp',
      expectedTitle: 'Configure Acme Authenticator',
      body: {
        title: 'Set up two-factor authentication',
        page_type: 'otp',
        theme: themedPayload,
        blocks: [
          { kind: 'text', text: 'Enter code.' },
          {
            kind: 'form',
            action: '/browser/required-actions',
            method: 'post',
            hidden: [['csrf', csrf], ['action', 'CONFIGURE_TOTP']],
            fields: [{ name: 'code', label: 'Code', kind: 'text', required: true }],
            buttons: [{ label: 'Verify', primary: true, no_validate: false }],
          },
        ],
      },
    },
  ]) {
    screenStatus = 200;
    screenBody = spec.body;
    await page.goto(spec.path);
    const root = page.locator(`main.pf-v5-c-login.kc-login[data-kc-page="${spec.pageType}"]`);
    await expect(root).toBeVisible();
    await expect(page.getByRole('heading', { name: spec.expectedTitle })).toBeVisible();
    const styles = await page.evaluate(() => {
      const main = document.querySelector('main.kc-login');
      const card = document.querySelector('.kc-login-card');
      const btn = document.querySelector('.kc-login-card .MuiButton-contained');
      return {
        canvasBg: main ? getComputedStyle(main).backgroundColor : '',
        cardRadius: card ? getComputedStyle(card).borderRadius : '',
        cardTop: card ? getComputedStyle(card).borderTopColor : '',
        btnBg: btn ? getComputedStyle(btn).backgroundColor : '',
      };
    });
    expect(styles.canvasBg).toBe('rgb(244, 246, 249)');
    expect(styles.cardRadius).toBe('14px');
    expect(styles.cardTop).toBe('rgb(0, 102, 204)');
    expect(styles.btnBg).toBe('rgb(0, 102, 204)');
  }

  // Fallback theme resolution on API refusal (error screen)
  screenStatus = 401;
  screenBody = 'session expired';
  await page.goto(`/browser/consent?return_to=${encodeURIComponent(returnTo)}`);
  await expect(page.locator('main.kc-login[data-kc-page="error"]')).toBeVisible();
  const errStyles = await page.evaluate(() => ({
    canvasBg: getComputedStyle(document.querySelector('main.kc-login')).backgroundColor,
    cardRadius: getComputedStyle(document.querySelector('.kc-login-card')).borderRadius,
  }));
  expect(errStyles.canvasBg).toBe('rgb(244, 246, 249)');
  expect(errStyles.cardRadius).toBe('14px');
});

test('error and info pages never reflect untrusted codes or external return URLs', async ({ page }) => {
  for (const base of ['/browser/error', '/browser/info']) {
    await page.goto(`${base}?code=${encodeURIComponent('<img src=x onerror=alert(1)>')}&return_to=${encodeURIComponent('//evil.example/phish')}`);
    await expect(page.locator('img[src="x"]')).toHaveCount(0);
    await expect(page.getByText('<img')).toHaveCount(0);
    await expect(page.locator('a[href*="evil.example"]')).toHaveCount(0);

    await page.goto(`${base}?code=unknown_code&return_to=${encodeURIComponent('https://evil.example/phish')}`);
    await expect(page.locator('a[href*="evil.example"]')).toHaveCount(0);
  }
});
