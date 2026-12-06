#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { IsauthriskApiError, IsauthriskClient, loadConfig, saveConfig } from "../src/client.mjs";
import { generateIntegration } from "../src/templates.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith("--")) {
          flags[key] = next;
          i += 1;
        } else {
          flags[key] = true;
        }
      }
    } else if (arg === "-h") {
      flags.help = true;
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags };
}

function promptInput(label, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr, terminal: true });
    if (hidden) {
      const origWrite = rl._writeToOutput;
      rl._writeToOutput = (str) => {
        if (str.includes(label) || str === "\n" || str === "\r\n") origWrite.call(rl, str);
      };
    }
    rl.question(label, (answer) => {
      rl.close();
      if (hidden) process.stderr.write("\n");
      resolve(answer);
    });
  });
}

function parseJsonBody(flags) {
  if (typeof flags["json-body"] === "string") {
    try {
      return JSON.parse(flags["json-body"]);
    } catch {
      throw new IsauthriskApiError("--json-body must be valid JSON.", { status: 400, code: "invalid_json" });
    }
  }
  if (typeof flags.file === "string") {
    try {
      return JSON.parse(fs.readFileSync(flags.file, "utf8"));
    } catch {
      throw new IsauthriskApiError(`Could not read valid JSON from ${flags.file}.`, {
        status: 400,
        code: "invalid_file",
      });
    }
  }
  return null;
}

function parseBool(val) {
  if (typeof val === "boolean") return val;
  if (val === "true" || val === "1") return true;
  if (val === "false" || val === "0") return false;
  return undefined;
}

function printHelp() {
  console.log(`isauthrisk — Developer CLI for isauthrisk.com Identity

Usage:
  isauthrisk <command> [subcommand] [options]

Authentication (registered user session):
  login [--email <e>] [--password <p>]    Sign in as a registered user and persist session cookies (chmod 600)
  logout                                  Revoke active user session and clear local cookies
  whoami                                  Show active session, email, default realm, and projects

Projects (Workspaces) & Environments (user session):
  projects list                           List all project workspaces and environments
  projects create --name <name> [--realm <id>]
                                          Create a new project workspace
  projects env-create --workspace <id> --env <development|stage|uat|production> [--realm <id>]
                                          Add an environment to a project workspace
  projects use --realm <id>               Set default active project environment realm
  projects summary [--realm <id>]         Show workspace summary (plan, MAU, apps, orgs)

Applications (user session):
  apps list [--realm <id>]                List applications in the active project environment
  apps create --name <n> --type <spa|regular_web|native|machine_to_machine> [--redirect-uri <uri>]
                                          Register an application in the active project
  apps update --id <app-id> --json-body '<json>'
                                          Update application settings

Settings Management (user session):
  settings auth get                       Read realm authentication policy
  settings auth set [--json-body '<json>'] [--signup true|false] [--password-reset true|false] [--passwordless-email true|false]
                                          Update authentication policy (merges onto current policy)
  settings security get                   Read tenant security policy
  settings security set [--json-body '<json>'] [--min-password-length <n>] [--session-lifetime-minutes <n>] [--lockout-threshold <n>]
                                          Update security policy (merges onto current policy)
  settings branding get                   Read universal login branding
  settings branding set [--brand-name <n>] [--welcome <msg>] [--primary-color <#hex>] [--background-color <#hex>] [--custom-css <css>]
                                          Update login branding (merges onto current branding)
  settings domains list|add|verify|delete Manage custom domains (--hostname / --id)
  settings connections list|create        Manage OIDC/social connections (--json-body)
  settings hooks list|create|delete       Manage signed webhook hooks (--json-body / --id)
  settings streams list|create|delete     Manage log/event streams (--json-body / --id)
  settings email get|set                  Manage tenant email provider (--json-body)
  settings templates list                 List tenant email templates
  settings export [--out <file.json>]     Export realm configuration
  settings import --file <file.json>      Import realm configuration

Discovery, Admin & Scaffolding:
  health                                  Check isauthrisk.com API health
  config show|set [--url] [--origin] [--realm] [--token]
  discovery [--realm <id>]                Fetch OIDC discovery metadata and JWKS summary
  clients list|create                     Manage OAuth clients via Admin REST API
  users list|create                       Manage users via Admin REST API
  roles list|create                       Manage roles via Admin REST API
  orgs create --tenant <id> --name <n> [--parent <org-id>]
  events list [--realm <id>]              List redacted realm audit events
  init [--framework nextjs|express|react|python|rust] [--realm <id>] [--client-id <cid>] [--write]
                                          Scaffold OIDC PKCE S256 integration code
  mcp                                     Launch the isauthrisk.com stdio MCP server for AI agents

Global options:
  --url <url>        Override ISAUTHRISK_URL (default: http://127.0.0.1:8080)
  --origin <url>     Override ISAUTHRISK_ORIGIN (default: http://localhost:3000)
  --realm <id>       Override ISAUTHRISK_REALM
  --token <token>    Override ISAUTHRISK_API_TOKEN
  --json             Print raw JSON output
  -h, --help         Show this help
`);
}

function output(data, asJson) {
  if (asJson || typeof data === "object") {
    console.log(JSON.stringify(data, null, 2));
  } else {
    console.log(String(data));
  }
}

async function run() {
  const { positionals, flags } = parseArgs(process.argv.slice(2));
  const [cmd, sub, action] = positionals;

  if (!cmd || flags.help || cmd === "help") {
    printHelp();
    return;
  }

  if (cmd === "mcp") {
    const mcpEntry = path.resolve(__dirname, "../../mcp/bin/isauthrisk-mcp.mjs");
    if (!fs.existsSync(mcpEntry)) {
      console.error(`Error: MCP server entrypoint not found at ${mcpEntry}`);
      process.exit(1);
    }
    const child = spawn(process.execPath, [mcpEntry], { stdio: "inherit", env: process.env });
    child.on("exit", (code) => process.exit(code ?? 0));
    return;
  }

  if (cmd === "config") {
    if (sub === "show" || !sub) {
      const cfg = loadConfig();
      output(
        {
          baseUrl: cfg.baseUrl,
          origin: cfg.origin,
          realm: cfg.realm || null,
          email: cfg.email || null,
          sessionActive: Object.keys(cfg.cookies).length > 0,
          tokenConfigured: Boolean(cfg.token),
          configPath: cfg.configPath,
        },
        true,
      );
      return;
    }
    if (sub === "set") {
      const saved = saveConfig({
        baseUrl: typeof flags.url === "string" ? flags.url : undefined,
        origin: typeof flags.origin === "string" ? flags.origin : undefined,
        realm: typeof flags.realm === "string" ? flags.realm : undefined,
        token: typeof flags.token === "string" ? flags.token : undefined,
      });
      output({ saved: true, ...saved }, true);
      return;
    }
    throw new IsauthriskApiError(`Unknown config subcommand: ${sub}`, { status: 400, code: "invalid_args" });
  }

  const client = new IsauthriskClient({
    baseUrl: typeof flags.url === "string" ? flags.url : undefined,
    origin: typeof flags.origin === "string" ? flags.origin : undefined,
    token: typeof flags.token === "string" ? flags.token : undefined,
    realm: typeof flags.realm === "string" ? flags.realm : undefined,
  });

  if (cmd === "login") {
    let email = typeof flags.email === "string" ? flags.email : "";
    let password = typeof flags.password === "string" ? flags.password : "";
    if (!email && process.stdin.isTTY) email = (await promptInput("Email: ")).trim();
    if (!password && process.stdin.isTTY) password = await promptInput("Password: ", { hidden: true });
    const result = await client.login({ email, password });
    output(result, true);
    return;
  }

  if (cmd === "logout") {
    output(await client.logout(), true);
    return;
  }

  if (cmd === "whoami") {
    const cfg = loadConfig();
    if (!client.hasSession()) {
      output(
        {
          authenticated: false,
          baseUrl: cfg.baseUrl,
          tokenConfigured: Boolean(cfg.token),
          hint: "Run `isauthrisk login --email <email>` to sign in with a registered user session.",
        },
        true,
      );
      return;
    }
    const projects = await client.listProjects();
    output(
      {
        authenticated: true,
        email: cfg.email || null,
        baseUrl: cfg.baseUrl,
        defaultRealm: cfg.realm || null,
        workspaces: projects?.workspaces ?? [],
      },
      true,
    );
    return;
  }

  if (cmd === "projects") {
    if (sub === "list" || !sub) {
      output(await client.listProjects(), true);
      return;
    }
    if (sub === "create") {
      if (typeof flags.name !== "string" || !flags.name.trim()) {
        throw new IsauthriskApiError("Usage: isauthrisk projects create --name <project-name> [--realm <id>]", {
          status: 400,
          code: "invalid_args",
        });
      }
      output(await client.createProject(flags.name.trim(), typeof flags.realm === "string" ? flags.realm : undefined), true);
      return;
    }
    if (sub === "env-create") {
      if (typeof flags.workspace !== "string" || typeof flags.env !== "string") {
        throw new IsauthriskApiError(
          "Usage: isauthrisk projects env-create --workspace <workspace-id> --env <development|stage|uat|production>",
          { status: 400, code: "invalid_args" },
        );
      }
      output(
        await client.createEnvironment(
          flags.workspace,
          flags.env,
          typeof flags.realm === "string" ? flags.realm : undefined,
        ),
        true,
      );
      return;
    }
    if (sub === "use") {
      if (typeof flags.realm !== "string" || !flags.realm.trim()) {
        throw new IsauthriskApiError("Usage: isauthrisk projects use --realm <realm-id>", {
          status: 400,
          code: "invalid_args",
        });
      }
      const saved = saveConfig({ realm: flags.realm.trim() });
      output({ activeRealm: saved.realm }, true);
      return;
    }
    if (sub === "summary") {
      output(await client.projectSummary(typeof flags.realm === "string" ? flags.realm : undefined), true);
      return;
    }
  }

  if (cmd === "apps") {
    const realm = typeof flags.realm === "string" ? flags.realm : undefined;
    if (sub === "list" || !sub) {
      output(await client.listApplications(realm), true);
      return;
    }
    if (sub === "create") {
      const jsonBody = parseJsonBody(flags);
      const payload = jsonBody || {
        name: typeof flags.name === "string" ? flags.name : "",
        application_type: typeof flags.type === "string" ? flags.type : "spa",
        redirect_uris: typeof flags["redirect-uri"] === "string" ? [flags["redirect-uri"]] : [],
      };
      if (!payload.name) {
        throw new IsauthriskApiError(
          "Usage: isauthrisk apps create --name <name> --type <spa|regular_web|native|machine_to_machine> [--redirect-uri <uri>]",
          { status: 400, code: "invalid_args" },
        );
      }
      output(await client.createApplication(payload, realm), true);
      return;
    }
    if (sub === "update") {
      const body = parseJsonBody(flags);
      if (typeof flags.id !== "string" || !body) {
        throw new IsauthriskApiError("Usage: isauthrisk apps update --id <app-id> --json-body '<json>'", {
          status: 400,
          code: "invalid_args",
        });
      }
      output(await client.updateApplication(flags.id, body, realm), true);
      return;
    }
  }

  if (cmd === "settings") {
    const realm = typeof flags.realm === "string" ? flags.realm : undefined;
    if (sub === "auth") {
      if (action === "get" || !action) {
        output(await client.getAuthPolicy(realm), true);
        return;
      }
      if (action === "set") {
        const patch = { ...(parseJsonBody(flags) || {}) };
        const signup = parseBool(flags.signup);
        const reset = parseBool(flags["password-reset"]);
        const passwordless = parseBool(flags["passwordless-email"]);
        if (signup !== undefined) patch.self_signup_enabled = signup;
        if (reset !== undefined) patch.password_reset_allowed = reset;
        if (passwordless !== undefined) patch.passwordless_email_enabled = passwordless;
        output(await client.updateAuthPolicy(patch, realm), true);
        return;
      }
    }
    if (sub === "security") {
      if (action === "get" || !action) {
        output(await client.getSecurityPolicy(realm), true);
        return;
      }
      if (action === "set") {
        const patch = { ...(parseJsonBody(flags) || {}) };
        if (typeof flags["min-password-length"] === "string") {
          patch.password_min_length = Number(flags["min-password-length"]);
        }
        if (typeof flags["session-lifetime-minutes"] === "string") {
          patch.session_lifetime_minutes = Number(flags["session-lifetime-minutes"]);
        }
        if (typeof flags["lockout-threshold"] === "string") {
          patch.lockout_threshold = Number(flags["lockout-threshold"]);
        }
        output(await client.updateSecurityPolicy(patch, realm), true);
        return;
      }
    }
    if (sub === "branding") {
      if (action === "get" || !action) {
        output(await client.getBranding(realm), true);
        return;
      }
      if (action === "set") {
        const patch = { ...(parseJsonBody(flags) || {}) };
        if (typeof flags["brand-name"] === "string") patch.brand_name = flags["brand-name"];
        if (typeof flags.welcome === "string") patch.welcome_message = flags.welcome;
        if (typeof flags["primary-color"] === "string") patch.primary_color = flags["primary-color"];
        if (typeof flags["background-color"] === "string") patch.background_color = flags["background-color"];
        if (typeof flags["custom-css"] === "string") patch.custom_css = flags["custom-css"];
        output(await client.updateBranding(patch, realm), true);
        return;
      }
    }
    if (sub === "domains") {
      if (action === "list" || !action) {
        output(await client.listDomains(realm), true);
        return;
      }
      if (action === "add") {
        if (typeof flags.hostname !== "string") {
          throw new IsauthriskApiError("Usage: isauthrisk settings domains add --hostname <domain>", {
            status: 400,
            code: "invalid_args",
          });
        }
        output(await client.createDomain(flags.hostname, realm), true);
        return;
      }
      if (action === "verify" && typeof flags.id === "string") {
        output(await client.verifyDomain(flags.id, realm), true);
        return;
      }
      if (action === "delete" && typeof flags.id === "string") {
        output(await client.deleteDomain(flags.id, realm), true);
        return;
      }
    }
    if (sub === "connections") {
      if (action === "list" || !action) {
        output(await client.listConnections(realm), true);
        return;
      }
      if (action === "create") {
        const body = parseJsonBody(flags);
        if (!body) throw new IsauthriskApiError("Pass --json-body or --file for connection payload.", { status: 400 });
        output(await client.createConnection(body, realm), true);
        return;
      }
    }
    if (sub === "hooks") {
      if (action === "list" || !action) {
        output(await client.listHooks(realm), true);
        return;
      }
      if (action === "create") {
        const body = parseJsonBody(flags);
        if (!body) throw new IsauthriskApiError("Pass --json-body or --file for hook payload.", { status: 400 });
        output(await client.createHook(body, realm), true);
        return;
      }
      if (action === "delete" && typeof flags.id === "string") {
        output(await client.deleteHook(flags.id, realm), true);
        return;
      }
    }
    if (sub === "streams") {
      if (action === "list" || !action) {
        output(await client.listStreams(realm), true);
        return;
      }
      if (action === "create") {
        const body = parseJsonBody(flags);
        if (!body) throw new IsauthriskApiError("Pass --json-body or --file for stream payload.", { status: 400 });
        output(await client.createStream(body, realm), true);
        return;
      }
      if (action === "delete" && typeof flags.id === "string") {
        output(await client.deleteStream(flags.id, realm), true);
        return;
      }
    }
    if (sub === "email") {
      if (action === "get" || !action) {
        output(await client.getEmailProvider(realm), true);
        return;
      }
      if (action === "set") {
        const body = parseJsonBody(flags);
        if (!body) throw new IsauthriskApiError("Pass --json-body or --file for email provider.", { status: 400 });
        output(await client.updateEmailProvider(body, realm), true);
        return;
      }
    }
    if (sub === "templates" && (action === "list" || !action)) {
      output(await client.listEmailTemplates(realm), true);
      return;
    }
    if (sub === "export") {
      const exported = await client.exportRealm(realm);
      if (typeof flags.out === "string") {
        fs.writeFileSync(flags.out, `${JSON.stringify(exported, null, 2)}\n`, "utf8");
        output({ exported: flags.out }, true);
        return;
      }
      output(exported, true);
      return;
    }
    if (sub === "import") {
      const body = parseJsonBody(flags);
      if (!body) throw new IsauthriskApiError("Usage: isauthrisk settings import --file <export.json>", { status: 400 });
      output(await client.importRealm(body, realm), true);
      return;
    }
  }

  if (cmd === "health") {
    const res = await client.health();
    output({ ok: true, baseUrl: client.baseUrl, response: res }, Boolean(flags.json));
    return;
  }

  if (cmd === "discovery") {
    const realmArg = typeof flags.realm === "string" ? flags.realm : sub;
    const res = await client.discovery(realmArg);
    output(
      {
        issuer: res.oidc?.issuer,
        authorization_endpoint: res.oidc?.authorization_endpoint,
        token_endpoint: res.oidc?.token_endpoint,
        userinfo_endpoint: res.oidc?.userinfo_endpoint,
        jwks_uri: res.oidc?.jwks_uri,
        jwks_key_count: Array.isArray(res.jwks?.keys) ? res.jwks.keys.length : 0,
      },
      true,
    );
    return;
  }

  if (cmd === "init") {
    const generated = generateIntegration({
      framework: typeof flags.framework === "string" ? flags.framework : "nextjs",
      baseUrl: client.baseUrl,
      realm: client.realm || "<your-realm-id>",
      clientId: typeof flags["client-id"] === "string" ? flags["client-id"] : "<your-client-id>",
      redirectUri:
        typeof flags["redirect-uri"] === "string"
          ? flags["redirect-uri"]
          : "http://localhost:3000/api/auth/callback",
    });

    if (flags.write) {
      const envPath = path.resolve(process.cwd(), generated.envFile);
      const codePath = path.resolve(process.cwd(), generated.codeFile);
      fs.mkdirSync(path.dirname(codePath), { recursive: true });
      fs.writeFileSync(envPath, generated.envContent, "utf8");
      fs.writeFileSync(codePath, generated.codeContent, "utf8");
      output({ written: [generated.envFile, generated.codeFile], issuer: generated.issuer }, true);
      return;
    }

    if (flags.json) {
      output(generated, true);
      return;
    }

    console.log(`# isauthrisk.com ${generated.framework} OIDC + PKCE S256 Integration`);
    console.log(`# Issuer: ${generated.issuer}`);
    console.log(`\n--- ${generated.envFile} ---\n${generated.envContent}`);
    console.log(`--- ${generated.codeFile} ---\n${generated.codeContent}`);
    console.log(`Tip: re-run with --write to write these files to disk.`);
    return;
  }

  if (cmd === "tenants" && sub === "create") {
    if (typeof flags.name !== "string" || typeof flags.slug !== "string") {
      throw new IsauthriskApiError("Usage: isauthrisk tenants create --name <name> --slug <slug>", {
        status: 400,
        code: "invalid_args",
      });
    }
    output(await client.createTenant({ name: flags.name, slug: flags.slug }), true);
    return;
  }

  if (cmd === "realms") {
    if (sub === "get") {
      output(await client.getRealm(typeof flags.realm === "string" ? flags.realm : undefined), true);
      return;
    }
    if (sub === "create") {
      if (typeof flags.tenant !== "string" || typeof flags.name !== "string" || typeof flags.slug !== "string") {
        throw new IsauthriskApiError("Usage: isauthrisk realms create --tenant <id> --name <n> --slug <s>", {
          status: 400,
          code: "invalid_args",
        });
      }
      output(
        await client.createRealm({
          tenant_id: flags.tenant,
          name: flags.name,
          slug: flags.slug,
          issuer: typeof flags.issuer === "string" ? flags.issuer : undefined,
        }),
        true,
      );
      return;
    }
  }

  if (cmd === "clients") {
    if (sub === "list") {
      output(await client.listClients(typeof flags.realm === "string" ? flags.realm : undefined), true);
      return;
    }
    if (sub === "create") {
      if (typeof flags["client-id"] !== "string" || typeof flags["redirect-uri"] !== "string") {
        throw new IsauthriskApiError(
          "Usage: isauthrisk clients create --realm <id> --client-id <cid> --redirect-uri <uri> [--confidential]",
          { status: 400, code: "invalid_args" },
        );
      }
      const res = await client.createRealmClient(
        typeof flags.realm === "string" ? flags.realm : undefined,
        {
          clientId: flags["client-id"],
          publicClient: !flags.confidential,
          redirectUris: [flags["redirect-uri"]],
          enabled: true,
        },
      );
      output(res, true);
      return;
    }
  }

  if (cmd === "orgs" && sub === "create") {
    if (typeof flags.tenant !== "string" || typeof flags.name !== "string") {
      throw new IsauthriskApiError(
        "Usage: isauthrisk orgs create --tenant <id> --name <name> [--realm <id>] [--parent <org-id>]",
        { status: 400, code: "invalid_args" },
      );
    }
    output(
      await client.createOrganization({
        tenant_id: flags.tenant,
        realm_id: typeof flags.realm === "string" ? flags.realm : undefined,
        name: flags.name,
        parent_id: typeof flags.parent === "string" ? flags.parent : undefined,
      }),
      true,
    );
    return;
  }

  if (cmd === "users") {
    if (sub === "list") {
      output(await client.listUsers(typeof flags.realm === "string" ? flags.realm : undefined), true);
      return;
    }
    if (sub === "create") {
      if (typeof flags.email !== "string") {
        throw new IsauthriskApiError("Usage: isauthrisk users create --realm <id> --email <email> [--username <u>]", {
          status: 400,
          code: "invalid_args",
        });
      }
      output(
        await client.createRealmUser(typeof flags.realm === "string" ? flags.realm : undefined, {
          email: flags.email,
          username: typeof flags.username === "string" ? flags.username : flags.email,
          enabled: true,
        }),
        true,
      );
      return;
    }
  }

  if (cmd === "roles") {
    if (sub === "list") {
      output(await client.listRoles(typeof flags.realm === "string" ? flags.realm : undefined), true);
      return;
    }
    if (sub === "create") {
      if (typeof flags.name !== "string") {
        throw new IsauthriskApiError("Usage: isauthrisk roles create --realm <id> --name <name> [--description <d>]", {
          status: 400,
          code: "invalid_args",
        });
      }
      output(
        await client.createRealmRole(typeof flags.realm === "string" ? flags.realm : undefined, {
          name: flags.name,
          description: typeof flags.description === "string" ? flags.description : "",
        }),
        true,
      );
      return;
    }
  }

  if (cmd === "events" && sub === "list") {
    output(await client.listEvents(typeof flags.realm === "string" ? flags.realm : undefined), true);
    return;
  }

  throw new IsauthriskApiError(`Unknown command: ${[cmd, sub, action].filter(Boolean).join(" ")}. Run \`isauthrisk --help\`.`, {
    status: 400,
    code: "unknown_command",
  });
}

run().catch((err) => {
  if (err instanceof IsauthriskApiError) {
    console.error(`[${err.code}${err.status ? ` · HTTP ${err.status}` : ""}] ${err.message}`);
    if (err.requestId) console.error(`Reference: ${err.requestId}`);
  } else {
    console.error(err instanceof Error ? err.message : String(err));
  }
  process.exit(1);
});
