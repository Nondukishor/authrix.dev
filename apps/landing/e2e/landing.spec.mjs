import { test, expect } from '@playwright/test';

const dashboard = new URL(process.env.NEXT_PUBLIC_DASHBOARD_URL || 'http://localhost:3000').origin;
const routes = ['/', '/pricing', '/docs', '/docs/quickstart', '/docs/oidc', '/docs/saml'];

test('public home explains the buyer path and links to pricing and dashboard sign-in', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Every sign-in. Every user. One identity platform./i })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Connect your product to identity' })).toBeVisible();
  await expect(page.getByText('Authorization Code + PKCE', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Start building', exact: true })).toHaveAttribute('href', '/pricing');
  await expect(page.getByRole('link', { name: 'Log in', exact: true })).toHaveAttribute('href', `${dashboard}/buyer-login`);
  await expect(page.getByRole('link', { name: 'Operator setup' })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});

test('pricing lists every tier and starts signup in the dashboard', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/pricing');
  await expect(page.getByRole('heading', { name: 'Plans for your product.' })).toBeVisible();
  await expect(page.getByRole('note')).toContainText('Checkout setup is incomplete');
  await expect(page.getByRole('heading', { name: 'What the dashboard can manage' })).toBeVisible();
  for (const tier of ['Free', 'Essentials', 'Professional', 'Enterprise']) {
    await expect(page.getByRole('link', { name: `Select ${tier}` })).toHaveAttribute(
      'href',
      `${dashboard}/signup/owner?plan=${tier.toLowerCase()}`,
    );
  }
  await expect(page.getByText(/\$35/).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in to your workspace' })).toHaveAttribute('href', `${dashboard}/buyer-login`);
});

test('legacy /plans redirects to /pricing', async ({ request }) => {
  const response = await request.get('/plans', { maxRedirects: 0 });
  expect(response.status()).toBe(308);
  expect(response.headers().location).toBe('/pricing');
});

test('documentation navigation marks the current page and unknown pages 404', async ({ page }) => {
  await page.goto('/docs');
  await expect(page.getByRole('heading', { level: 1, name: 'Build with Identity' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Documentation' }).getByRole('link', { name: 'Quickstart' }).click();
  await expect(page).toHaveURL(/\/docs\/quickstart$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Quickstart' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Documentation' }).getByRole('link', { name: 'Quickstart' })).toHaveAttribute('aria-current', 'page');
  const missing = await page.goto('/docs/does-not-exist');
  expect(missing?.status()).toBe(404);
});

test('security headers are set on landing pages', async ({ request }) => {
  const response = await request.get('/pricing');
  const headers = response.headers();
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers['content-security-policy']).toMatch(/script-src 'self' 'nonce-/);
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['x-powered-by']).toBeUndefined();
});

for (const locale of ['en', 'bn']) {
  test(`landing routes keep the shared theme and fit mobile and desktop in ${locale}`, async ({ page, context, baseURL }) => {
    test.setTimeout(90_000);
    await context.addCookies([{ name: 'identity_locale', value: locale, url: baseURL }]);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error' && /MISSING_MESSAGE|INVALID_MESSAGE|hydration/i.test(message.text())) errors.push(message.text());
    });
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      for (const route of routes) {
        const response = await page.goto(route);
        expect(response?.status(), route).toBe(200);
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        await expect(page.locator('h1').first(), route).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth), route).toBeLessThanOrEqual(width);
        const primary = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--mui-palette-primary-main').trim());
        expect(primary.toUpperCase(), route).toBe('#087A4E');
      }
    }
    expect(errors).toEqual([]);
  });
}
