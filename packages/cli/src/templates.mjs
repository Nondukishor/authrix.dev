/**
 * Generates copy-paste OAuth 2.0 + OIDC PKCE S256 integration templates
 * bound to a real isauthrisk.com realm issuer and endpoints.
 */
export function generateIntegration({
  framework = "nextjs",
  baseUrl = "http://127.0.0.1:8080",
  realm = "<your-realm-id>",
  clientId = "<your-client-id>",
  redirectUri = "http://localhost:3000/api/auth/callback",
} = {}) {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const issuer = `${cleanBase}/realms/${realm}`;
  const discoveryUrl = `${issuer}/.well-known/openid-configuration`;

  const envBlock = [
    `ISAUTHRISK_ISSUER=${issuer}`,
    `ISAUTHRISK_DISCOVERY_URL=${discoveryUrl}`,
    `ISAUTHRISK_CLIENT_ID=${clientId}`,
    `ISAUTHRISK_REDIRECT_URI=${redirectUri}`,
    `# Only for confidential server-side clients (never expose in browser):`,
    `# ISAUTHRISK_CLIENT_SECRET=<your-client-secret>`,
  ].join("\n");

  const fw = String(framework).toLowerCase();

  if (fw === "nextjs") {
    return {
      framework: "nextjs",
      issuer,
      discoveryUrl,
      envFile: ".env.isauthrisk.example",
      envContent: `${envBlock}\n`,
      codeFile: "lib/isauthrisk-oidc.ts",
      codeContent: `import crypto from "node:crypto";

const ISSUER = process.env.ISAUTHRISK_ISSUER!;
const CLIENT_ID = process.env.ISAUTHRISK_CLIENT_ID!;
const REDIRECT_URI = process.env.ISAUTHRISK_REDIRECT_URI!;

export function createPkcePair() {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const state = crypto.randomBytes(16).toString("base64url");
  const nonce = crypto.randomBytes(16).toString("base64url");
  return { verifier, challenge, state, nonce };
}

export async function buildAuthorizeUrl() {
  const res = await fetch(\`\${ISSUER}/.well-known/openid-configuration\`);
  if (!res.ok) throw new Error(\`OIDC discovery failed: \${res.status}\`);
  const meta = (await res.json()) as { authorization_endpoint: string };
  const pkce = createPkcePair();
  const url = new URL(meta.authorization_endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", CLIENT_ID);
  url.searchParams.set("redirect_uri", REDIRECT_URI);
  url.searchParams.set("scope", "openid profile email");
  url.searchParams.set("code_challenge", pkce.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", pkce.state);
  url.searchParams.set("nonce", pkce.nonce);
  return { url: url.toString(), ...pkce };
}

export async function exchangeCode(code: string, codeVerifier: string) {
  const res = await fetch(\`\${ISSUER}/.well-known/openid-configuration\`);
  if (!res.ok) throw new Error(\`OIDC discovery failed: \${res.status}\`);
  const meta = (await res.json()) as { token_endpoint: string };
  const form = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    code,
    code_verifier: codeVerifier,
  });
  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded" };
  if (process.env.ISAUTHRISK_CLIENT_SECRET) {
    headers.Authorization = \`Basic \${Buffer.from(\`\${CLIENT_ID}:\${process.env.ISAUTHRISK_CLIENT_SECRET}\`).toString("base64")}\`;
  }
  const tokenRes = await fetch(meta.token_endpoint, { method: "POST", headers, body: form });
  if (!tokenRes.ok) throw new Error(\`Token exchange failed: \${tokenRes.status}\`);
  return tokenRes.json();
}
`,
    };
  }

  if (fw === "express" || fw === "node") {
    return {
      framework: "express",
      issuer,
      discoveryUrl,
      envFile: ".env.isauthrisk.example",
      envContent: `${envBlock}\n`,
      codeFile: "isauthrisk-middleware.mjs",
      codeContent: `import { createRemoteJWKSet, jwtVerify } from "jose";

const ISSUER = process.env.ISAUTHRISK_ISSUER;
const CLIENT_ID = process.env.ISAUTHRISK_CLIENT_ID;
const JWKS = createRemoteJWKSet(new URL(\`\${ISSUER}/protocol/openid-connect/certs\`));

export async function requireIsauthriskToken(req, res, next) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) {
    return res.status(401).json({ error: "unauthorized", message: "Missing bearer token" });
  }
  try {
    const { payload } = await jwtVerify(header.slice(7), JWKS, {
      issuer: ISSUER,
      audience: CLIENT_ID,
    });
    req.auth = payload;
    return next();
  } catch {
    return res.status(401).json({ error: "invalid_token", message: "Token verification failed" });
  }
}
`,
    };
  }

  if (fw === "python") {
    return {
      framework: "python",
      issuer,
      discoveryUrl,
      envFile: ".env.isauthrisk.example",
      envContent: `${envBlock}\n`,
      codeFile: "isauthrisk_oidc.py",
      codeContent: `import os
import jwt
from jwt import PyJWKClient

ISSUER = os.environ["ISAUTHRISK_ISSUER"].rstrip("/")
CLIENT_ID = os.environ["ISAUTHRISK_CLIENT_ID"]
JWKS_CLIENT = PyJWKClient(f"{ISSUER}/protocol/openid-connect/certs")


def verify_id_token(token: str, expected_nonce: str) -> dict:
    signing_key = JWKS_CLIENT.get_signing_key_from_jwt(token)
    claims = jwt.decode(
        token,
        signing_key.key,
        algorithms=["RS256"],
        issuer=ISSUER,
        audience=CLIENT_ID,
    )
    if claims.get("nonce") != expected_nonce:
        raise ValueError("ID token nonce mismatch")
    return claims
`,
    };
  }

  if (fw === "rust") {
    return {
      framework: "rust",
      issuer,
      discoveryUrl,
      envFile: ".env.isauthrisk.example",
      envContent: `${envBlock}\n`,
      codeFile: "src/isauthrisk.rs",
      codeContent: `// isauthrisk.com OIDC discovery + PKCE S256 configuration
pub struct IsauthriskConfig {
    pub issuer: String,
    pub client_id: String,
    pub redirect_uri: String,
}

impl IsauthriskConfig {
    pub fn from_env() -> Result<Self, std::env::VarError> {
        Ok(Self {
            issuer: std::env::var("ISAUTHRISK_ISSUER")?,
            client_id: std::env::var("ISAUTHRISK_CLIENT_ID")?,
            redirect_uri: std::env::var("ISAUTHRISK_REDIRECT_URI")?,
        })
    }

    pub fn discovery_url(&self) -> String {
        format!("{}/.well-known/openid-configuration", self.issuer.trim_end_matches('/'))
    }
}
`,
    };
  }

  // Default: React / SPA PKCE S256
  return {
    framework: "react",
    issuer,
    discoveryUrl,
    envFile: ".env.isauthrisk.example",
    envContent: `${envBlock}\n`,
    codeFile: "src/isauthrisk-spa.ts",
    codeContent: `const ISSUER = import.meta.env.VITE_ISAUTHRISK_ISSUER as string;
const CLIENT_ID = import.meta.env.VITE_ISAUTHRISK_CLIENT_ID as string;
const REDIRECT_URI = import.meta.env.VITE_ISAUTHRISK_REDIRECT_URI as string;

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
}

export async function startIsauthriskLogin() {
  const verifierBytes = crypto.getRandomValues(new Uint8Array(32));
  const verifier = base64Url(verifierBytes);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = base64Url(new Uint8Array(digest));
  const state = base64Url(crypto.getRandomValues(new Uint8Array(16)));
  const nonce = base64Url(crypto.getRandomValues(new Uint8Array(16)));

  sessionStorage.setItem("isauthrisk_pkce_verifier", verifier);
  sessionStorage.setItem("isauthrisk_state", state);
  sessionStorage.setItem("isauthrisk_nonce", nonce);

  const meta = await fetch(\`\${ISSUER}/.well-known/openid-configuration\`).then((r) => r.json());
  const url = new URL(meta.authorization_endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", CLIENT_ID);
  url.searchParams.set("redirect_uri", REDIRECT_URI);
  url.searchParams.set("scope", "openid profile email");
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", state);
  url.searchParams.set("nonce", nonce);
  window.location.assign(url.toString());
}
`,
  };
}
