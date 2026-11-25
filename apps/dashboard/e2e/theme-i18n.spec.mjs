import { test, expect } from "@playwright/test";

const realm = "11111111-2222-4333-8444-555555555555";
const routes = [
  "/login",
  "/buyer-login",
  "/signup/owner?plan=essentials",
  "/workspaces",
  `/workspaces/${realm}`,
  "/dashboard",
  "/dashboard/test-login",
  "/tenant-setup",
  "/email-verified",
  "/browser/login",
  "/browser/signup",
  "/browser/reset-password",
  "/browser/reset-password/confirm",
  "/browser/verify-email",
  "/browser/mfa",
  "/browser/passkeys",
  "/browser/denied",
  "/browser/error",
  "/browser/info",
  `/realms/${realm}/console/account`,
  `/realms/${realm}/console/admin`,
];

for (const locale of ["en", "bn"]) {
  test(`all frontend routes retain the green theme and fit mobile and desktop in ${locale}`, async ({
    page,
    context,
    baseURL,
  }, testInfo) => {
    test.setTimeout(120000);
    await context.addCookies([{ name: "identity_locale", value: locale, url: baseURL }]);
    await page.route("**/api-backend/**", (route) =>
      route.fulfill({ status: 401, body: "Sign in required." }),
    );
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (
        message.type() === "error" &&
        /MISSING_MESSAGE|INVALID_MESSAGE|Hydration|hydration/i.test(message.text())
      )
        errors.push(message.text());
    });
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      for (const [index, route] of routes.entries()) {
        const response = await page.goto(route);
        expect(response?.status(), route).toBe(200);
        await page.waitForLoadState("networkidle");
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
        await expect(page.locator("h1").first(), route).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth), route).toBeLessThanOrEqual(
          width,
        );
        const primary = await page.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue("--mui-palette-primary-main").trim(),
        );
        expect(primary.toUpperCase(), route).toBe("#087A4E");
        // caret: 'initial' keeps Playwright from injecting caret-color styles before React hydrates.
        await page.screenshot({
          path: testInfo.outputPath(`${locale}-${width}-${index}.png`),
          fullPage: true,
          caret: "initial",
        });
      }
    }
    expect(errors).toEqual([]);
  });
}

test("language changes persist across navigation and reload without changing form input or callback URLs", async ({
  page,
  context,
}) => {
  await page.goto("/login");
  await expect(page.locator("#language-label")).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Language" }).getByText("🇺🇸")).toBeVisible();
  await page.getByRole("textbox", { name: "Work email", exact: true }).fill("locale-check@example.test");
  await page.getByRole("combobox", { name: "Language", exact: true }).click();
  await page.getByRole("option", { name: "বাংলা", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "bn");
  await expect(page.getByRole("heading", { name: "আপনার ওয়ার্কস্পেসে সাইন ইন করুন" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "কর্মস্থলের ইমেইল", exact: true })).toHaveValue(
    "locale-check@example.test",
  );
  await expect(page.locator("form")).toHaveAttribute("action", "/browser/buyer-login");
  const cookie = (await context.cookies()).find((item) => item.name === "identity_locale");
  expect(cookie?.value).toBe("bn");
  expect(cookie?.sameSite).toBe("Lax");
  await page.reload();
  await expect(page.getByRole("textbox", { name: "কর্মস্থলের ইমেইল", exact: true })).toBeVisible();
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "আপনার ওয়ার্কস্পেস বেছে নিন" })).toBeVisible();
  await page.getByRole("combobox", { name: "ভাষা", exact: true }).click();
  await page.getByRole("option", { name: "English", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByRole("heading", { name: "Choose your workspace" })).toBeVisible();
});

test("unsupported locale falls back to English on the server", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "identity_locale", value: "unsupported-locale", url: baseURL }]);
  const response = await page.goto("/buyer-login");
  expect(response?.status()).toBe(200);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByRole("textbox", { name: "Work email", exact: true })).toBeVisible();
});
