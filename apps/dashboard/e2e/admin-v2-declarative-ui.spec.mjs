// KC-ADMIN-V2 & KC-DECLARATIVE-UI: Admin Console v2 uses only /admin/realms/{realm} REST endpoints
// and renders declarative provider forms from JSON schemas with zero custom provider code.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const REALM = "11111111-2222-4333-8444-555555555555";
const BASE = `/realms/${REALM}/admin-v2`;

test("Admin Console v2 uses only /admin/realms API, renders declarative UI forms, and passes axe-core", async ({
  page,
}) => {
  const apiPaths = [];
  const users = [
    { id: "u-1", username: "alice", email: "alice@example.test", enabled: true },
  ];
  const schemas = [
    {
      id: "schema-1",
      providerType: "identity-provider",
      name: "acme-oidc",
      title: "Acme OIDC Connector",
      description: "Data-declared provider configuration form.",
      fields: [
        { name: "issuerUrl", label: "Issuer URL", kind: "url", required: true },
        { name: "syncMode", label: "Sync Mode", kind: "select", required: true, options: ["IMPORT", "FORCE"] },
        { name: "apiSecret", label: "API Secret", kind: "password", required: true },
        { name: "strictTls", label: "Strict TLS", kind: "boolean" },
      ],
      values: { issuerUrl: "https://idp.acme.test", syncMode: "IMPORT", apiSecret: "********", strictTls: true },
    },
  ];
  let savedValues = null;

  await page.route("**/api-backend/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    apiPaths.push(`${req.method()} ${url.pathname}`);
    if (!url.pathname.startsWith(`/api-backend/admin/realms/${REALM}`)) {
      return route.fulfill({ status: 403, json: { error: "non-admin-api path forbidden" } });
    }
    const sub = url.pathname.slice(`/api-backend/admin/realms/${REALM}`.length) || "/";
    if (req.method() === "GET" && sub === "/") {
      return route.fulfill({ json: { id: REALM, realm: "demo", enabled: true, displayName: "Demo Realm" } });
    }
    if (req.method() === "GET" && sub === "/users") {
      return route.fulfill({ json: users });
    }
    if (req.method() === "POST" && sub === "/users") {
      const body = JSON.parse(req.postData() ?? "{}");
      users.push({ id: "u-2", username: body.username, email: body.email, enabled: true });
      return route.fulfill({ status: 201, json: { id: "u-2" } });
    }
    if (req.method() === "GET" && sub === "/ui-schemas") {
      return route.fulfill({ json: schemas });
    }
    if (req.method() === "PUT" && sub === "/ui-schemas/schema-1/values") {
      savedValues = JSON.parse(req.postData() ?? "{}");
      return route.fulfill({ json: { ...savedValues, apiSecret: "********" } });
    }
    if (req.method() === "GET" && sub === "/clients") {
      return route.fulfill({ json: [{ id: "c-1", clientId: "web-app", enabled: true, publicClient: true, standardFlowEnabled: true }] });
    }
    return route.fulfill({ json: [] });
  });

  await page.goto(BASE);
  await expect(page.getByRole("heading", { name: "Admin Console v2" })).toBeVisible();
  await expect(page.getByText("alice@example.test")).toBeVisible();

  // Create user through Admin REST API
  await page.getByLabel("Username").fill("bob");
  await page.getByLabel("Email").fill("bob@example.test");
  await page.getByRole("button", { name: "Add user" }).click();
  await expect(page.getByText("bob@example.test")).toBeVisible();

  // Accessibility check on Users tab
  const axeUsers = await new AxeBuilder({ page }).disableRules(["color-contrast"]).analyze();
  expect(axeUsers.violations.filter((v) => ["critical", "serious"].includes(v.impact ?? ""))).toEqual([]);

  // Switch to Declarative UI tab and submit data-declared form
  await page.getByRole("tab", { name: "Declarative UI" }).click();
  await expect(page.getByRole("heading", { name: "Acme OIDC Connector" })).toBeVisible();
  await page.getByLabel("Issuer URL").fill("https://idp2.acme.test");
  await page.getByRole("button", { name: "Save Acme OIDC Connector" }).click();
  await expect(page.getByText("Saved Acme OIDC Connector configuration.")).toBeVisible();
  expect(savedValues?.issuerUrl).toBe("https://idp2.acme.test");

  // Accessibility check on Declarative UI tab
  const axeDecl = await new AxeBuilder({ page }).disableRules(["color-contrast"]).analyze();
  expect(axeDecl.violations.filter((v) => ["critical", "serious"].includes(v.impact ?? ""))).toEqual([]);

  // Strictly assert ZERO calls went outside /api-backend/admin/realms/{REALM}
  expect(apiPaths.length).toBeGreaterThan(0);
  for (const call of apiPaths) {
    expect(call).toContain(`/api-backend/admin/realms/${REALM}`);
  }
});
