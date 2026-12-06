# isauthrisk.com Identity Rules

- Use the `isauthrisk-identity` MCP server or `isauthrisk` CLI to inspect discovery metadata, register OAuth clients, and manage realms/organizations instead of hardcoding endpoints.
- Enforce Authorization Code + PKCE `S256` for all interactive OAuth/OIDC integrations and verify `iss`, `aud`, `exp`, `nonce`, and JWKS signatures on every ID/access token.
- Register exact redirect URIs; never use wildcards or open redirect parameters.
- Never print, log, or commit `ISAUTHRISK_API_TOKEN`, client secrets, private keys, or session tokens.
- Never auto-link federated accounts on email address alone.
