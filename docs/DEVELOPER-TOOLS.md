# isauthrisk.com Developer Tools (CLI, MCP Server & AI Agent Plugin)

Developers and AI coding agents can integrate isauthrisk.com Identity using three coordinated tools in this repository:

1. **Developer CLI (`packages/cli`)** — `pnpm isauthrisk <command>`
   - `login [--email <email>]`, `logout`, `whoami` — sign in with a registered user session (cookie-backed in `~/.isauthrisk/config.json` mode `0600`, auto-refreshed on `401` via `/browser/session/refresh`)
   - `projects list|create|env-create|use|summary` — create project workspaces, add environments (`development|stage|uat|production`), and switch active realm
   - `apps list|create|update` — manage OAuth/OIDC applications in the active project
   - `settings <auth|security|branding|domains|connections|hooks|streams|email|templates|export|import>` — manage all workspace settings from the CLI
   - `health`, `config show|set`, `discovery`, `tenants`, `realms`, `clients`, `orgs`, `users`, `roles`, `events`
   - `init --framework <nextjs|express|react|python|rust> [--write]` — scaffold OIDC PKCE S256 starter code and `.env.isauthrisk.example`
   - `mcp` — launch the stdio MCP server

2. **MCP Server (`packages/mcp`)** — `pnpm isauthrisk:mcp`
   - Pure Node 22+ JSON-RPC 2.0 over stdio (`isauthrisk-identity`)
   - Automatically uses the signed-in user session cookies (with refresh) or `ISAUTHRISK_API_TOKEN`.
   - Exposes **21 tools** (projects, environments, applications, settings get/update, discovery, clients, users, groups, roles, N-level orgs, audit events, and OIDC code generation), 2 documentation resources, and 2 guided prompts.

3. **AI Agent Plugin (`plugins/isauthrisk`)**
   - Valid plugin bundle (`plugin.json`, `mcp_config.json`, `assets/logo.svg`, `skills/isauthrisk-integrate/SKILL.md`, `agents/isauthrisk-integrator.md`, `rules/AGENTS.md`).
   - Ready to install in Antigravity (`~/.gemini/config/plugins/isauthrisk`) or wire into Claude Code, Cursor, or Windsurf.
