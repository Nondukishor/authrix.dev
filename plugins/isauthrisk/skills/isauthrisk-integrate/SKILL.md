---
name: isauthrisk-integrate
description: Integrate isauthrisk.com Identity (OAuth 2.0, OIDC PKCE S256, SAML 2.0, passkeys, SCIM 2.0, and N-level organizations) into an application using the isauthrisk.com CLI (`isauthrisk`) and `isauthrisk-identity` MCP tools.
---

# isauthrisk.com Integration Skill

Use this skill when a developer asks to add authentication, authorization, multi-tenant organizations, or SSO to an application backed by isauthrisk.com Identity.

## Workflow

1. **Authenticate & verify connectivity**:
   - Have the developer sign in once via `pnpm isauthrisk login --email <email>` (persists session cookies at `~/.isauthrisk/config.json`, chmod `600`, with automatic refresh) or set `ISAUTHRISK_API_TOKEN`.
   - Call `isauthrisk_health` and `isauthrisk_list_projects` to inspect available project workspaces and environments.
2. **Create projects & manage settings (user session)**:
   - Create a project workspace with `isauthrisk_create_project` (or `pnpm isauthrisk projects create --name "<name>"`) and add environments with `isauthrisk_create_environment`.
   - Read or update authentication policy, security policy, branding, domains, connections, hooks, streams, and email provider with `isauthrisk_get_settings` / `isauthrisk_update_settings` (or `pnpm isauthrisk settings <section> get|set`).
3. **Inspect realm metadata**: Call `isauthrisk_oidc_discovery` (or `isauthrisk discovery --realm <id>`) to read the live `issuer`, `authorization_endpoint`, `token_endpoint`, `userinfo_endpoint`, and `jwks_uri`.
4. **Register the OAuth 2.0 / OIDC application**:
   - Use `isauthrisk_create_application` (user session) or `isauthrisk_create_client` (Admin API) with exact `redirect_uris`.
5. **Scaffold application code**:
   - Call `isauthrisk_generate_integration` (or `pnpm isauthrisk init --framework <nextjs|express|react|python|rust> --realm <id> --client-id <cid> --write`).
6. **Model N-level organizations & roles (when multi-tenant)**:
   - Create root and nested customer org nodes via `isauthrisk_create_organization` (passing `parent_id` for arbitrary depth).
7. **Verify end-to-end**:
   - Confirm positive login/token validation AND negative checks (invalid state, wrong redirect URI, expired/tampered JWT rejected).

## Security Guardrails

- Always require Authorization Code + PKCE `S256` for browser/native sign-in.
- Never register wildcard redirect URIs or bypass state/nonce/issuer/audience/JWKS checks.
- Never auto-link federated external accounts by email alone.
- Never print, log, or commit `ISAUTHRISK_API_TOKEN`, client secrets, private keys, or session cookies.
