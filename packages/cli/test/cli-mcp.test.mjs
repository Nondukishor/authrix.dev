import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../..");
const cliBin = path.join(repoRoot, "packages/cli/bin/isauthrisk.mjs");
const mcpBin = path.join(repoRoot, "packages/mcp/bin/isauthrisk-mcp.mjs");
const pluginDir = path.join(repoRoot, "plugins/isauthrisk");

test("CLI prints help and generates Next.js PKCE S256 integration JSON", () => {
  const help = execFileSync(process.execPath, [cliBin, "--help"], { encoding: "utf8" });
  assert.match(help, /isauthrisk — Developer CLI for isauthrisk.com Identity/);
  assert.match(help, /login \[--email/);
  assert.match(help, /projects create --name/);
  assert.match(help, /settings branding set/);

  const raw = execFileSync(
    process.execPath,
    [cliBin, "init", "--framework", "nextjs", "--realm", "demo-realm", "--client-id", "web-app", "--json"],
    { encoding: "utf8" },
  );
  const parsed = JSON.parse(raw);
  assert.equal(parsed.framework, "nextjs");
  assert.equal(parsed.issuer, "http://127.0.0.1:8080/realms/demo-realm");
  assert.match(parsed.codeContent, /code_challenge_method", "S256"/);
  assert.match(parsed.envContent, /ISAUTHRISK_CLIENT_ID=web-app/);
});

test("CLI fails cleanly without leaking secrets when unauthenticated", () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "isauthrisk-noauth-"));
  let failed = false;
  try {
    execFileSync(process.execPath, [cliBin, "projects", "list"], {
      encoding: "utf8",
      env: { ...process.env, ISAUTHRISK_API_TOKEN: "", HOME: tmpHome },
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (err) {
    failed = true;
    assert.match(String(err.stderr), /\[missing_session · HTTP 401\]/);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
  assert.equal(failed, true);
});

test("CLI login persists session cookies (0600), creates projects, auto-refreshes expired session, updates settings, and logs out", async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "isauthrisk-sess-"));
  const realmId = "11111111-1111-1111-1111-111111111111";
  let branding = {
    brand_name: "isauthrisk.com",
    welcome_message: "Welcome",
    primary_color: "#1A4BE0",
    background_color: null,
    custom_css: null,
  };
  let refreshedOnce = false;
  let validSessionToken = "sess-v1";

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const bodyStr = Buffer.concat(chunks).toString("utf8");
    const cookie = req.headers.cookie || "";

    if (req.method === "POST" && req.url === "/browser/buyer-login") {
      assert.equal(req.headers.origin, "http://localhost:3000");
      const form = new URLSearchParams(bodyStr);
      if (form.get("email") !== "owner@acme.example" || form.get("password") !== "correct-horse-battery") {
        res.writeHead(401, { "Content-Type": "text/plain" });
        res.end("invalid credentials");
        return;
      }
      res.writeHead(303, {
        Location: "/workspaces",
        "Set-Cookie": [
          `identity_session=${validSessionToken}; Path=/; HttpOnly; SameSite=Lax`,
          "identity_refresh=ref-v1; Path=/browser/session/refresh; HttpOnly; SameSite=Lax",
        ],
      });
      res.end();
      return;
    }

    if (req.method === "POST" && req.url === "/browser/session/refresh") {
      assert.match(cookie, /identity_refresh=ref-v1/);
      validSessionToken = "sess-v2";
      refreshedOnce = true;
      res.writeHead(204, {
        "Set-Cookie": [
          "identity_session=sess-v2; Path=/; HttpOnly; SameSite=Lax",
          "identity_refresh=ref-v2; Path=/browser/session/refresh; HttpOnly; SameSite=Lax",
        ],
      });
      res.end();
      return;
    }

    if (req.method === "POST" && req.url === "/browser/logout") {
      res.writeHead(204, { "Set-Cookie": "identity_session=; Max-Age=0; Path=/" });
      res.end();
      return;
    }

    if (!cookie.includes(`identity_session=${validSessionToken}`)) {
      res.writeHead(401, { "Content-Type": "text/plain" });
      res.end("session expired");
      return;
    }

    if (req.method === "GET" && req.url === "/buyer-api/workspaces") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          workspaces: [
            {
              id: "22222222-2222-2222-2222-222222222222",
              name: "Default Project",
              environments: [{ realm_id: realmId, environment: "development" }],
            },
          ],
        }),
      );
      return;
    }

    if (req.method === "POST" && req.url === `/realms/${realmId}/buyer-api/workspaces`) {
      const payload = JSON.parse(bodyStr);
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          id: "33333333-3333-3333-3333-333333333333",
          name: payload.name,
          environments: [{ realm_id: "44444444-4444-4444-4444-444444444444", environment: "development" }],
        }),
      );
      return;
    }

    if (req.method === "GET" && req.url === `/realms/${realmId}/buyer-api/branding`) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(branding));
      return;
    }

    if (req.method === "PUT" && req.url === `/realms/${realmId}/buyer-api/branding`) {
      branding = JSON.parse(bodyStr);
      res.writeHead(204);
      res.end();
      return;
    }

    res.writeHead(404);
    res.end("not found");
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const env = { ...process.env, HOME: tmpHome, ISAUTHRISK_URL: baseUrl, ISAUTHRISK_API_TOKEN: "", ISAUTHRISK_REALM: "" };

  const runCli = async (args) => {
    const { stdout } = await execFileAsync(process.execPath, [cliBin, ...args], { encoding: "utf8", env });
    return JSON.parse(stdout);
  };

  try {
    // 1. Login as registered user
    const loginOut = await runCli([
      "login",
      "--email",
      "owner@acme.example",
      "--password",
      "correct-horse-battery",
    ]);
    assert.equal(loginOut.authenticated, true);
    assert.equal(loginOut.defaultRealm, realmId);

    // Config file is chmod 0600
    const cfgPath = path.join(tmpHome, ".isauthrisk", "config.json");
    assert.equal(fs.statSync(cfgPath).mode & 0o777, 0o600);

    // 2. Create project workspace using saved user session
    const created = await runCli(["projects", "create", "--name", "Billing Portal"]);
    assert.equal(created.name, "Billing Portal");

    // 3. Force session expiry on server -> CLI auto-refreshes via /browser/session/refresh and updates branding
    validSessionToken = "sess-expired-trigger";
    const updatedBranding = await runCli([
      "settings",
      "branding",
      "set",
      "--brand-name",
      "Acme Auth",
      "--primary-color",
      "#0F766E",
    ]);
    assert.equal(refreshedOnce, true);
    assert.equal(updatedBranding.brand_name, "Acme Auth");
    assert.equal(updatedBranding.primary_color, "#0F766E");

    // 4. Logout clears session
    const logoutOut = await runCli(["logout"]);
    assert.equal(logoutOut.loggedOut, true);
    const whoamiOut = await runCli(["whoami"]);
    assert.equal(whoamiOut.authenticated, false);
  } finally {
    server.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("MCP server completes stdio JSON-RPC initialize, lists all 21 tools/resources/prompts, and handles positive + negative calls", async () => {
  const child = spawn(process.execPath, [mcpBin], {
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, ISAUTHRISK_URL: "http://127.0.0.1:8080", ISAUTHRISK_API_TOKEN: "" },
  });

  const responses = new Map();
  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      if (msg.id !== undefined) responses.set(msg.id, msg);
    }
  });

  const sendReq = (id, method, params = {}) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timeout waiting for MCP response ${id} (${method})`)), 5000);
      const check = setInterval(() => {
        if (responses.has(id)) {
          clearInterval(check);
          clearTimeout(timer);
          resolve(responses.get(id));
        }
      }, 15);
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });

  try {
    const init = await sendReq(1, "initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "test-client", version: "1.0.0" },
    });
    assert.equal(init.result.serverInfo.name, "isauthrisk-identity");

    const toolsRes = await sendReq(2, "tools/list");
    assert.equal(toolsRes.result.tools.length, 21);
    assert.ok(toolsRes.result.tools.some((t) => t.name === "isauthrisk_create_project"));
    assert.ok(toolsRes.result.tools.some((t) => t.name === "isauthrisk_update_settings"));

    const resList = await sendReq(3, "resources/list");
    assert.equal(resList.result.resources.length, 2);

    const resRead = await sendReq(4, "resources/read", { uri: "isauthrisk://docs/integration-guide" });
    assert.match(resRead.result.contents[0].text, /PKCE S256/);

    const promptList = await sendReq(5, "prompts/list");
    assert.equal(promptList.result.prompts.length, 2);

    const genCall = await sendReq(6, "tools/call", {
      name: "isauthrisk_generate_integration",
      arguments: { framework: "express", realm: "acme", clientId: "api-svc" },
    });
    assert.equal(genCall.result.isError, false);
    const generated = JSON.parse(genCall.result.content[0].text);
    assert.equal(generated.framework, "express");
    assert.match(generated.codeContent, /createRemoteJWKSet/);

    const badCall = await sendReq(7, "tools/call", { name: "isauthrisk_nonexistent", arguments: {} });
    assert.equal(badCall.result.isError, true);
    assert.match(badCall.result.content[0].text, /unknown_tool/);
  } finally {
    child.kill();
  }
});

test("AI agent plugin bundle manifest and assets conform to Antigravity plugin schema", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(pluginDir, "plugin.json"), "utf8"));
  assert.equal(manifest.name, "isauthrisk");
  assert.equal(manifest.suggestedPrompts.length, 3);
  assert.ok(fs.existsSync(path.join(pluginDir, manifest.logo)));

  const mcpCfg = JSON.parse(fs.readFileSync(path.join(pluginDir, "mcp_config.json"), "utf8"));
  assert.ok(mcpCfg.mcpServers["isauthrisk-identity"]);

  assert.ok(fs.existsSync(path.join(pluginDir, "skills/isauthrisk-integrate/SKILL.md")));
  assert.ok(fs.existsSync(path.join(pluginDir, "agents/isauthrisk-integrator.md")));
  assert.ok(fs.existsSync(path.join(pluginDir, "rules/AGENTS.md")));
});
