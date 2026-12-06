/**
 * Product documentation content. Paths below mirror the Rust backend routes
 * (`backend/crates/identity-api/src/main.rs`); update both together.
 */
export type DocBlock =
  | { kind: "p"; text: string }
  | { kind: "h"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "code"; language: string; title?: string; code: string }
  | { kind: "note"; text: string };

export type DocPage = { slug: string; title: string; description: string; blocks: DocBlock[] };
export type DocSection = { title: string; pages: DocPage[] };

const base = "https://{your-identity-host}/realms/{realm_id}";

export const docSections: DocSection[] = [
  {
    title: "Get started",
    pages: [
      {
        slug: "quickstart",
        title: "Quickstart",
        description: "Create a workspace, register an application and sign a user in with Authorization Code + PKCE.",
        blocks: [
          { kind: "h", text: "1. Create a workspace" },
          { kind: "p", text: "Choose a plan on the pricing page and verify your email. Each workspace starts with a Development environment; add Stage, UAT or Production later." },
          { kind: "h", text: "2. Register an application" },
          { kind: "p", text: "In the dashboard open Applications and register a public (SPA/native) or confidential (server) client. Add exact redirect URIs. A confidential client secret is shown once; store it on your server." },
          { kind: "h", text: "3. Discover endpoints" },
          { kind: "code", language: "bash", code: `curl ${base}/.well-known/openid-configuration` },
          { kind: "h", text: "4. Start the authorization request" },
          { kind: "code", language: "text", title: "Authorization URL", code: `${base}/protocol/openid-connect/auth\n  ?response_type=code\n  &client_id={client_id}\n  &redirect_uri={exact_redirect_uri}\n  &scope=openid%20profile%20email\n  &state={random_state}\n  &nonce={random_nonce}\n  &code_challenge={S256_challenge}\n  &code_challenge_method=S256` },
          { kind: "h", text: "5. Exchange the code" },
          { kind: "code", language: "bash", code: `curl -X POST ${base}/protocol/openid-connect/token \\\n  -d grant_type=authorization_code \\\n  -d code={code} \\\n  -d redirect_uri={exact_redirect_uri} \\\n  -d client_id={client_id} \\\n  -d code_verifier={verifier}` },
          { kind: "note", text: "Validate the ID token signature against the JWKS, plus iss, aud, exp and nonce, before trusting any claim." },
        ],
      },
      {
        slug: "concepts",
        title: "Core concepts",
        description: "Tenants, workspaces, environments, realms and organizations.",
        blocks: [
          { kind: "list", items: [
            "Tenant — your isolated account. Users, organizations, roles and memberships are tenant-wide.",
            "Workspace — a project that groups environments.",
            "Environment — Development, Stage, UAT or Production. Each is a separate realm with its own issuer, applications and sign-in settings.",
            "Organization — a node in an unlimited-depth tree. Roles can apply to one node or its whole subtree.",
            "Application — an OAuth/OIDC client registered in one environment.",
          ] },
          { kind: "p", text: "Promoting configuration to Production requires the admin:environments:promote permission and is audited." },
        ],
      },
    ],
  },
  {
    title: "Protocols",
    pages: [
      {
        slug: "oidc",
        title: "OpenID Connect & OAuth 2.0",
        description: "Endpoints, supported grants and token handling.",
        blocks: [
          { kind: "h", text: "Endpoints" },
          { kind: "list", items: [
            "Discovery: /realms/{realm_id}/.well-known/openid-configuration",
            "Authorize: /realms/{realm_id}/protocol/openid-connect/auth",
            "Token: /realms/{realm_id}/protocol/openid-connect/token",
            "UserInfo: /realms/{realm_id}/protocol/openid-connect/userinfo",
            "JWKS: /realms/{realm_id}/protocol/openid-connect/certs",
            "Introspection: /realms/{realm_id}/protocol/openid-connect/token/introspect",
            "Revocation: /realms/{realm_id}/protocol/openid-connect/revoke",
            "Logout: /realms/{realm_id}/protocol/openid-connect/logout",
          ] },
          { kind: "h", text: "Security defaults" },
          { kind: "list", items: [
            "PKCE with S256 is required for the authorization code flow.",
            "Redirect URIs must match exactly.",
            "Refresh tokens rotate; reusing an old one revokes the token family.",
            "Signing keys roll over with an overlap window published in the JWKS.",
          ] },
        ],
      },
      {
        slug: "advanced-oauth",
        title: "Advanced OAuth",
        description: "PAR, DPoP, device authorization, CIBA and token exchange.",
        blocks: [
          { kind: "list", items: [
            "Pushed Authorization Requests: POST /realms/{realm_id}/protocol/openid-connect/ext/par/request, then pass the returned request_uri to the authorize endpoint.",
            "DPoP: send a DPoP proof (ES256) with token and UserInfo requests to receive sender-constrained tokens.",
            "Device authorization: POST /realms/{realm_id}/protocol/openid-connect/auth/device; the user approves at /realms/{realm_id}/device. The client must opt in.",
            "CIBA (poll mode): POST /realms/{realm_id}/protocol/openid-connect/ext/ciba/auth.",
            "Token exchange (RFC 8693): one hop between allowlisted confidential clients in the same realm.",
          ] },
          { kind: "note", text: "Signed request objects (JAR) and mTLS-bound tokens are not supported yet." },
        ],
      },
      {
        slug: "saml",
        title: "SAML federation",
        description: "Sign users in through an external SAML identity provider.",
        blocks: [
          { kind: "p", text: "Identity acts as a SAML service provider. Configure an upstream IdP alias, then share the SP metadata with that IdP." },
          { kind: "list", items: [
            "Metadata: /realms/{realm_id}/broker/{alias}/saml/metadata",
            "Assertion Consumer Service (HTTP-POST): /realms/{realm_id}/broker/{alias}/saml/acs",
            "Single logout: /realms/{realm_id}/broker/{alias}/saml/slo",
          ] },
          { kind: "p", text: "Assertions must be signed; encrypted assertions are supported. Replay and XML signature wrapping are rejected. Accounts are never linked on email alone." },
        ],
      },
    ],
  },
  {
    title: "Manage",
    pages: [
      {
        slug: "organizations",
        title: "Organizations & roles",
        description: "Model customers and teams as an unlimited-depth hierarchy.",
        blocks: [
          { kind: "p", text: "Create organizations under your tenant and nest them as deep as you need. Grant roles on a single organization or on its entire subtree." },
          { kind: "list", items: [
            "Groups form a tree; roles may be composite.",
            "Team role presets: workspace owner, user administrator, directory viewer.",
            "Every administrative change records the acting user in the audit log.",
          ] },
        ],
      },
      {
        slug: "scim",
        title: "SCIM provisioning",
        description: "Provision users and groups from your HR system or IdP.",
        blocks: [
          { kind: "p", text: "SCIM 2.0 endpoints live under /realms/{realm_id}/scim/v2 and require a bearer token with provisioning permission." },
          { kind: "code", language: "bash", code: `curl ${base}/scim/v2/Users \\\n  -H "Authorization: Bearer {provisioning_token}"` },
          { kind: "list", items: ["Users, Groups, Bulk", "ServiceProviderConfig, Schemas, ResourceTypes"] },
        ],
      },
      {
        slug: "branding",
        title: "Branding & custom domains",
        description: "Customize the hosted sign-in page per workspace, application or organization.",
        blocks: [
          { kind: "p", text: "Set a brand name, welcome message, primary color and PNG logo. The most specific scope wins: organization, then application, then workspace." },
          { kind: "p", text: "Verify a custom domain by serving the one-time HTTPS challenge from it. Verification does not provision ingress or certificates." },
        ],
      },
    ],
  },
  {
    title: "Security",
    pages: [
      {
        slug: "mfa",
        title: "MFA & passkeys",
        description: "TOTP, WebAuthn passkeys and step-up authentication.",
        blocks: [
          { kind: "list", items: [
            "TOTP authenticator apps.",
            "Passkeys and security keys (WebAuthn) for sign-in or as a second factor.",
            "Role-based MFA requirements per workspace.",
            "Step-up raises acr to loa:2 and binds it to the browser session.",
          ] },
        ],
      },
      {
        slug: "sessions",
        title: "Sessions & policy",
        description: "Session lifetime, lockout and logout.",
        blocks: [
          { kind: "list", items: [
            "Password minimum length (12–128 bytes) per tenant.",
            "Session lifetime and failed-login lockout per tenant.",
            "RP-initiated logout and SAML single logout.",
            "Administrators can revoke a user's browser sessions.",
          ] },
        ],
      },
    ],
  },
  {
    title: "Developer Tools & AI",
    pages: [
      {
        slug: "cli",
        title: "CLI Setup & Usage",
        description: "Install the isauthrisk.com CLI, sign in with your registered user session, create projects, manage all settings and scaffold OIDC PKCE integrations.",
        blocks: [
          { kind: "h", text: "1. Prerequisites & Installation" },
          { kind: "p", text: "The isauthrisk.com CLI (@isauthrisk/cli) runs on Node.js 22+ with zero external runtime dependencies. Run it directly from this workspace or link the binary globally on your machine." },
          {
            kind: "code",
            language: "bash",
            title: "Run from workspace or install globally",
            code: `# Run directly in the isauthrisk.com repository\npnpm isauthrisk --help\n\n# Or link globally so you can run \`isauthrisk\` from any project directory\ncd packages/cli && npm link\nisauthrisk --help`,
          },
          { kind: "h", text: "2. Sign in with your registered user session" },
          { kind: "p", text: "Authenticate with your verified workspace account email and password. The CLI stores your session cookies with chmod 0600 in ~/.isauthrisk/config.json, automatically discovers your workspaces and default realm, and transparently refreshes expired sessions on 401." },
          {
            kind: "code",
            language: "bash",
            title: "User session login, status and logout",
            code: `# Point CLI at your isauthrisk.com API and sign in (prompts securely for password)\nisauthrisk login --url http://127.0.0.1:8080 --email you@company.com\n\n# Check active user session, default realm and workspaces\nisauthrisk whoami\n\n# Revoke session and clear local cookies when finished\nisauthrisk logout`,
          },
          { kind: "h", text: "3. Create projects, environments & applications" },
          {
            kind: "code",
            language: "bash",
            title: "Projects, environments and OAuth/OIDC apps",
            code: `# List your project workspaces and environment realm IDs\nisauthrisk projects list\n\n# Create a new project workspace\nisauthrisk projects create --name "Billing Portal"\n\n# Add a Stage or UAT environment to an existing workspace\nisauthrisk projects env-create --workspace <workspace-id> --env stage\n\n# Switch the active project environment realm\nisauthrisk projects use --realm <realm-id>\n\n# Register an OAuth/OIDC application in the active environment\nisauthrisk apps create \\\n  --name "Billing Web App" \\\n  --type spa \\\n  --redirect-uri http://localhost:3000/api/auth/callback`,
          },
          { kind: "h", text: "4. Manage all workspace settings" },
          { kind: "p", text: "Every update command fetches your current settings first and merges only the fields you pass, so existing configuration is never accidentally overwritten." },
          {
            kind: "code",
            language: "bash",
            title: "Branding, security, auth policy, domains, webhooks and export",
            code: `# Universal login branding\nisauthrisk settings branding set --brand-name "Billing Portal" --primary-color "#1A4BE0"\n\n# Tenant security policy (password length, session lifetime, lockout)\nisauthrisk settings security set --min-password-length 12 --session-lifetime-minutes 60\n\n# Authentication policy (self-signup, passwordless email, password reset)\nisauthrisk settings auth set --signup true --passwordless-email true\n\n# Custom domains, connections, webhooks, streams and email templates\nisauthrisk settings domains add --hostname auth.company.com\nisauthrisk settings hooks list\nisauthrisk settings streams list\nisauthrisk settings templates list\n\n# Export and import full realm configuration\nisauthrisk settings export --out realm-backup.json\nisauthrisk settings import --file realm-backup.json`,
          },
          { kind: "h", text: "5. Scaffold OIDC PKCE S256 code in your app" },
          {
            kind: "code",
            language: "bash",
            title: "Generate starter files for Next.js, Express, React, Python or Rust",
            code: `isauthrisk init \\\n  --framework nextjs \\\n  --realm <realm-id> \\\n  --client-id <client-id> \\\n  --redirect-uri http://localhost:3000/api/auth/callback \\\n  --write`,
          },
          { kind: "note", text: "Never commit ~/.isauthrisk/config.json, ISAUTHRISK_API_TOKEN or confidential client secrets to version control." },
        ],
      },
      {
        slug: "mcp",
        title: "MCP Server Setup",
        description: "Connect Antigravity, Claude Code, Cursor or Windsurf to isauthrisk.com via the Model Context Protocol (MCP) stdio server.",
        blocks: [
          { kind: "h", text: "Overview" },
          { kind: "p", text: "The isauthrisk.com MCP server (@isauthrisk/mcp) runs over JSON-RPC 2.0 stdio with Node.js 22+ and zero external dependencies. It automatically reuses your active user session from `isauthrisk login` (with automatic cookie refresh) or an optional ISAUTHRISK_API_TOKEN." },
          { kind: "h", text: "1. Authenticate once with the CLI" },
          {
            kind: "code",
            language: "bash",
            title: "Sign in so MCP tools inherit your user session",
            code: `pnpm isauthrisk login --url http://127.0.0.1:8080 --email you@company.com`,
          },
          { kind: "h", text: "2. Configure your AI IDE or MCP client" },
          { kind: "p", text: "Add the `isauthrisk-identity` server entry to your Antigravity, Claude Code, Cursor or Windsurf MCP configuration file, replacing `/absolute/path/to/isauthrisk.com` with your local checkout path." },
          {
            kind: "code",
            language: "json",
            title: "mcp_config.json (Antigravity / Cursor / Claude Code / Windsurf)",
            code: `{\n  "mcpServers": {\n    "isauthrisk-identity": {\n      "command": "node",\n      "args": ["/absolute/path/to/isauthrisk.com/packages/mcp/bin/isauthrisk-mcp.mjs"],\n      "env": {\n        "ISAUTHRISK_URL": "http://127.0.0.1:8080",\n        "ISAUTHRISK_ORIGIN": "http://localhost:3000"\n      }\n    }\n  }\n}`,
          },
          { kind: "p", text: "You can also launch the MCP server directly through the CLI binary with `isauthrisk mcp` (or `pnpm isauthrisk:mcp`)." },
          { kind: "h", text: "3. Available MCP Tools (21)" },
          {
            kind: "list",
            items: [
              "Projects & environments (user session): isauthrisk_list_projects, isauthrisk_create_project, isauthrisk_create_environment, isauthrisk_project_summary",
              "Applications (user session): isauthrisk_list_applications, isauthrisk_create_application",
              "Settings (user session): isauthrisk_get_settings, isauthrisk_update_settings (auth, security, branding, domains, connections, hooks, streams, email-provider, email-templates, export)",
              "Discovery & health: isauthrisk_health, isauthrisk_oidc_discovery",
              "Admin REST & orgs: isauthrisk_get_realm, isauthrisk_list_clients, isauthrisk_create_client, isauthrisk_list_users, isauthrisk_create_user, isauthrisk_list_groups, isauthrisk_list_roles, isauthrisk_create_role, isauthrisk_create_organization, isauthrisk_list_events",
              "Code scaffolding: isauthrisk_generate_integration (nextjs, express, react, python, rust)",
            ],
          },
          { kind: "h", text: "4. Resources & Guided Prompts" },
          {
            kind: "list",
            items: [
              "Resources: isauthrisk://docs/integration-guide and isauthrisk://docs/api-endpoints",
              "Prompts: integrate-isauthrisk (step-by-step PKCE S256 setup) and design-org-hierarchy (N-level customer org modeling)",
            ],
          },
        ],
      },
      {
        slug: "ai-skills",
        title: "AI Agent Plugin & Skills",
        description: "Install the isauthrisk.com AI agent plugin bundle (MCP server, integration skill, specialist subagent and security rules) into Antigravity or compatible agents.",
        blocks: [
          { kind: "h", text: "What the plugin bundle includes" },
          { kind: "p", text: "The repository ships a complete plugin bundle at plugins/isauthrisk that packages the MCP server, developer skill, specialist integrator subagent and always-on OAuth/OIDC security rules into a single toggleable unit." },
          {
            kind: "list",
            items: [
              "plugins/isauthrisk/plugin.json — Plugin manifest with metadata, logo and starter prompts",
              "plugins/isauthrisk/mcp_config.json — Registers the isauthrisk-identity stdio MCP server",
              "plugins/isauthrisk/skills/isauthrisk-integrate/SKILL.md — Step-by-step integration skill for AI agents",
              "plugins/isauthrisk/agents/isauthrisk-integrator.md — Dedicated isauthrisk.com integration subagent",
              "plugins/isauthrisk/rules/AGENTS.md — Always-on PKCE S256, redirect URI and secret-handling guardrails",
            ],
          },
          { kind: "h", text: "Install in Antigravity" },
          { kind: "p", text: "Copy or symlink plugins/isauthrisk into your global Antigravity plugins directory, update the node script path in mcp_config.json to an absolute path, and enable isauthrisk.com Identity in the Plugins Manager." },
          {
            kind: "code",
            language: "bash",
            title: "Install isauthrisk.com plugin locally for Antigravity",
            code: `# 1. Copy the plugin bundle into your Antigravity config directory\nmkdir -p ~/.gemini/config/plugins\ncp -R plugins/isauthrisk ~/.gemini/config/plugins/isauthrisk\n\n# 2. Point mcp_config.json at your absolute checkout path\nREPO_PATH="$(pwd)"\nnode -e "\nconst fs = require('fs');\nconst p = process.env.HOME + '/.gemini/config/plugins/isauthrisk/mcp_config.json';\nconst cfg = JSON.parse(fs.readFileSync(p, 'utf8'));\ncfg.mcpServers['isauthrisk-identity'].args = ['$REPO_PATH/packages/mcp/bin/isauthrisk-mcp.mjs'];\nfs.writeFileSync(p, JSON.stringify(cfg, null, 2) + '\\n');\n"\n\n# 3. Sign in once so the plugin's MCP tools can manage your projects and settings\npnpm isauthrisk login --email you@company.com`,
          },
          { kind: "h", text: "Install the Skill standalone (Claude Code / Cursor / Codex)" },
          {
            kind: "code",
            language: "bash",
            title: "Copy the integration skill into any project",
            code: `mkdir -p .agents/skills/isauthrisk-integrate\ncp plugins/isauthrisk/skills/isauthrisk-integrate/SKILL.md .agents/skills/isauthrisk-integrate/SKILL.md`,
          },
          { kind: "h", text: "Example prompts to try with your AI agent" },
          {
            kind: "list",
            items: [
              "\"Create a new isauthrisk.com project named Billing Portal, register a Next.js SPA app, and scaffold OIDC PKCE S256 login.\"",
              "\"Update my isauthrisk.com realm branding to Acme Cloud with primary color #1A4BE0 and require 12-character passwords.\"",
              "\"Model a 3-level customer organization hierarchy (Region -> Company -> Team) and roles in my isauthrisk.com realm.\"",
            ],
          },
          { kind: "note", text: "The bundled rules enforce PKCE S256, exact redirect URI matching, no email-only account auto-linking and zero secret printing across every agent action." },
        ],
      },
    ],
  },
];

export const allDocs = docSections.flatMap((section) => section.pages);
export const findDoc = (slug: string) => allDocs.find((page) => page.slug === slug);
