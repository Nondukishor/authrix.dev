# isauthrisk.com Identity Plugin (MCP + CLI + Skill)

Developer bundle for integrating **isauthrisk.com Identity** (OAuth 2.0, OIDC PKCE S256, SAML 2.0, SCIM 2.0, passkeys, and unlimited-depth organizations) into any codebase via AI agents and CLI.

## What's Included

- **CLI (`@isauthrisk/cli`)**: `isauthrisk` command for health checks, OIDC discovery, client/realm/user/role/organization management, OIDC starter scaffolding (`isauthrisk init`), and launching the MCP server (`isauthrisk mcp`).
- **MCP Server (`@isauthrisk/mcp`)**: Pure stdio JSON-RPC 2.0 server (`isauthrisk-mcp`) exposing 13 tools, 2 documentation resources, and 2 guided prompts.
- **Agent Skill (`skills/isauthrisk-integrate/SKILL.md`)**: Step-by-step integration workflow with security guardrails.
- **Subagent (`agents/isauthrisk-integrator.md`)** & **Rules (`rules/AGENTS.md`)**: Dedicated integration persona and always-on OAuth/OIDC security rules.

## Quick Setup

### 1. CLI
```bash
# Configure defaults (stored with chmod 600 in ~/.isauthrisk/config.json)
pnpm isauthrisk config set --url http://127.0.0.1:8080 --realm <your-realm-id>

# Verify API health
pnpm isauthrisk health

# Scaffold OIDC PKCE S256 integration for Next.js, Express, React, Python, or Rust
pnpm isauthrisk init --framework nextjs --realm <your-realm-id> --client-id my-app --write
```

### 2. Antigravity Plugin
Copy or symlink `plugins/isauthrisk` into `~/.gemini/config/plugins/isauthrisk` (updating `mcp_config.json` path to your absolute checkout path if running from source), then enable it in the Plugins Manager.

### 3. Claude Code / Cursor / Windsurf MCP Config
```json
{
  "mcpServers": {
    "isauthrisk-identity": {
      "command": "node",
      "args": ["/absolute/path/to/isauthrisk.com/packages/mcp/bin/isauthrisk-mcp.mjs"],
      "env": {
        "ISAUTHRISK_URL": "http://127.0.0.1:8080",
        "ISAUTHRISK_REALM": "<your-realm-id>",
        "ISAUTHRISK_API_TOKEN": "<your-token>"
      }
    }
  }
}
```
