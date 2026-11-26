// KC-PASSKEYS-CONDITIONAL-UI-AUTHENTICATOR: verifies conditional passkey mediation
// (`autocomplete="username webauthn"`, `PublicKeyCredential.isConditionalMediationAvailable()`,
// `navigator.credentials.get({ mediation: "conditional" })`) and graceful fallback.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const REALM = "11111111-2222-4333-8444-555555555555";
const TENANT = "22222222-3333-4444-8555-666666666666";
const PASSKEY_JS = fs.readFileSync(
  path.resolve(process.cwd(), "../../backend/crates/identity-api/src/passkey-browser.js"),
  "utf8",
);

test("Conditional passkey UI invokes conditional mediation on login and falls back cleanly", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.__conditionalCalls = [];
    window.PublicKeyCredential = window.PublicKeyCredential || function () {};
    window.PublicKeyCredential.isConditionalMediationAvailable = async () => true;
    const origGet = navigator.credentials?.get?.bind(navigator.credentials);
    Object.defineProperty(navigator, "credentials", {
      configurable: true,
      value: {
        get: async (opts) => {
          window.__conditionalCalls.push({ mediation: opts?.mediation ?? null });
          if (opts?.mediation === "conditional") {
            return new Promise(() => {});
          }
          return origGet ? origGet(opts) : null;
        },
      },
    });
  });

  await page.route("**/browser/passkey.js", (route) =>
    route.fulfill({ contentType: "application/javascript", body: PASSKEY_JS }),
  );
  await page.route("**/v1/passkeys/login/start", (route) =>
    route.fulfill({
      json: {
        ceremony_id: "ceremony-1",
        options: {
          publicKey: {
            challenge: "dGVzdC1jaGFsbGVuZ2U",
            rpId: "127.0.0.1",
            timeout: 60000,
            userVerification: "preferred",
            allowCredentials: [],
          },
        },
      },
    }),
  );

  await page.route("**/conditional-passkey-harness", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html>
<html>
  <body>
    <div id="passkey-config" data-tenant-id="${TENANT}" data-return-to="/realms/${REALM}/console/account" hidden></div>
    <input id="pk-user" autocomplete="username webauthn" />
    <button id="pk-signin" type="button">Use passkey</button>
    <p id="pk-message" role="alert"></p>
    <script type="module" src="/browser/passkey.js"></script>
  </body>
</html>`,
    }),
  );

  await page.goto("/conditional-passkey-harness");
  await expect(page.locator("#pk-user")).toHaveAttribute("autocomplete", "username webauthn");
  await page.locator("#pk-user").fill("alice");
  await page.locator("#pk-user").dispatchEvent("change");
  await expect
    .poll(async () => page.evaluate(() => window.__conditionalCalls.length))
    .toBeGreaterThan(0);
  const calls = await page.evaluate(() => window.__conditionalCalls);
  expect(calls[0].mediation).toBe("conditional");
  // Explicit passkey button stays enabled for fallback
  await expect(page.locator("#pk-signin")).toBeEnabled();
});
