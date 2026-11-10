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
];

export const allDocs = docSections.flatMap((section) => section.pages);
export const findDoc = (slug: string) => allDocs.find((page) => page.slug === slug);
