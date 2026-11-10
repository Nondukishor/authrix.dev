import { test, expect } from "@playwright/test";

const dashboard = new URL(process.env.NEXT_PUBLIC_DASHBOARD_URL || "http://localhost:3000").origin;
const routes = ["/", "/pricing", "/docs", "/docs/quickstart", "/docs/oidc", "/docs/saml"];

function contrastRatio(foreground, background) {
  const luminance = (color) => {
    const [red, green, blue] = color
      .match(/[\d.]+/g)
      .slice(0, 3)
      .map(Number)
      .map((value) => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const first = luminance(foreground);
  const second = luminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

test("public home explains the buyer path and links to pricing and dashboard sign-in", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: /Every sign-in. Every user. One identity platform./i }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Connect your product to identity" })).toBeVisible();
  await expect(page.getByText("Authorization Code + PKCE", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Start building", exact: true })).toHaveAttribute(
    "href",
    "/pricing",
  );
  await page.locator('summary[aria-label="Open navigation"]').click();
  await expect(
    page
      .getByRole("navigation", { name: "Mobile navigation" })
      .getByRole("link", { name: "Log in", exact: true }),
  ).toHaveAttribute("href", `${dashboard}/login`);
  await expect(page.getByRole("link", { name: "Operator setup" })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});

test("pricing lists every tier and starts signup in the dashboard", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/pricing");
  await expect(page.getByRole("heading", { name: "Plans for your product." })).toBeVisible();
  await expect(page.getByRole("note")).toContainText("Checkout setup is incomplete");
  await expect(page.getByRole("heading", { name: "What the dashboard can manage" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Language" })).toBeVisible();
  await expect(page.getByText("🇺🇸", { exact: true })).toBeVisible();
  await expect(page.getByText("Language", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "Language preference" })).toHaveCount(0);
  await expect(page.locator(".MuiAppBar-root")).toHaveCount(1);
  for (const tier of ["Free", "Essentials", "Professional", "Enterprise"]) {
    await expect(page.getByRole("link", { name: `Select ${tier}` })).toHaveAttribute(
      "href",
      `${dashboard}/signup/owner?plan=${tier.toLowerCase()}`,
    );
  }
  const signupContrast = await page
    .getByRole("link", { name: "Sign up", exact: true })
    .evaluate((button) => ({
      foreground: getComputedStyle(button).color,
      background: getComputedStyle(button).backgroundColor,
    }));
  expect(contrastRatio(signupContrast.foreground, signupContrast.background)).toBeGreaterThanOrEqual(4.5);
  const planContrasts = await page.locator('a[href*="/signup/owner?plan="]').evaluateAll((buttons) =>
    buttons.map((button) => {
      const background = getComputedStyle(button).backgroundColor;
      const cardBackground = getComputedStyle(button.closest(".MuiCard-root")).backgroundColor;
      return {
        foreground: getComputedStyle(button).color,
        background: background === "rgba(0, 0, 0, 0)" ? cardBackground : background,
      };
    }),
  );
  expect(planContrasts).toHaveLength(4);
  for (const colors of planContrasts) {
    expect(contrastRatio(colors.foreground, colors.background)).toBeGreaterThanOrEqual(4.5);
  }

  await page.setViewportSize({ width: 1280, height: 900 });
  const planGrid = page.getByRole("region", { name: "Available workspace plans" });
  const columns = await planGrid.evaluate(
    (grid) => getComputedStyle(grid).gridTemplateColumns.split(" ").length,
  );
  const planLefts = await planGrid
    .locator(".MuiCard-root")
    .evaluateAll((cards) => cards.map((card) => card.getBoundingClientRect().left));
  const planTops = await planGrid
    .locator(".MuiCard-root")
    .evaluateAll((cards) => cards.map((card) => card.getBoundingClientRect().top));
  expect(columns).toBe(4);
  expect(planLefts).toHaveLength(4);
  expect(planLefts).toEqual([...planLefts].sort((a, b) => a - b));
  expect(Math.max(...planTops) - Math.min(...planTops)).toBeLessThan(1);

  await page.setViewportSize({ width: 1024, height: 900 });
  expect(
    await planGrid.evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(" ").length),
  ).toBe(2);

  await expect(page.getByText(/\$35/).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in to your workspace" })).toHaveAttribute(
    "href",
    `${dashboard}/login`,
  );
});

test("marketing navigation changes locale from its flag-only language selector", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/pricing");
  await page.getByRole("combobox", { name: "Language" }).click();
  await page.getByRole("option", { name: "বাংলা", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "bn");
  await expect(page.getByRole("combobox", { name: "ভাষা" }).getByText("🇧🇩")).toBeVisible();
  const cookie = (await context.cookies()).find((item) => item.name === "identity_locale");
  expect(cookie?.value).toBe("bn");
});

test("legacy /plans redirects to /pricing", async ({ request }) => {
  const response = await request.get("/plans", { maxRedirects: 0 });
  expect(response.status()).toBe(308);
  expect(response.headers().location).toBe("/pricing");
});

test("documentation navigation marks the current page and unknown pages 404", async ({ page }) => {
  await page.goto("/docs");
  await expect(page.getByRole("heading", { level: 1, name: "Build with Identity" })).toBeVisible();
  await page
    .getByRole("navigation", { name: "Documentation" })
    .getByRole("link", { name: "Quickstart" })
    .click();
  await expect(page).toHaveURL(/\/docs\/quickstart$/);
  await expect(page.getByRole("heading", { level: 1, name: "Quickstart" })).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Documentation" }).getByRole("link", { name: "Quickstart" }),
  ).toHaveAttribute("aria-current", "page");
  const missing = await page.goto("/docs/does-not-exist");
  expect(missing?.status()).toBe(404);
});

test("security headers are set on landing pages", async ({ request }) => {
  const response = await request.get("/pricing");
  const headers = response.headers();
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(headers["content-security-policy"]).toMatch(/script-src 'self' 'nonce-/);
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["x-powered-by"]).toBeUndefined();
});

for (const locale of ["en", "bn"]) {
  test(`landing routes keep the shared theme and fit mobile and desktop in ${locale}`, async ({
    page,
    context,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    await context.addCookies([{ name: "identity_locale", value: locale, url: baseURL }]);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error" && /MISSING_MESSAGE|INVALID_MESSAGE|hydration/i.test(message.text()))
        errors.push(message.text());
    });
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      for (const route of routes) {
        const response = await page.goto(route);
        expect(response?.status(), route).toBe(200);
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
        await expect(page.locator("h1").first(), route).toBeVisible();
        await expect(
          page.getByRole("combobox", { name: locale === "bn" ? "ভাষা" : "Language" }),
        ).toBeVisible();
        await expect(
          page
            .getByRole("combobox", { name: locale === "bn" ? "ভাষা" : "Language" })
            .getByText(locale === "bn" ? "🇧🇩" : "🇺🇸"),
        ).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth), route).toBeLessThanOrEqual(
          width,
        );
        const primary = await page.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue("--mui-palette-primary-main").trim(),
        );
        expect(primary.toUpperCase(), route).toBe("#087A4E");
      }
    }
    expect(errors).toEqual([]);
  });
}
