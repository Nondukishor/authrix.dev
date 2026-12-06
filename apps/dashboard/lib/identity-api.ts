import { parseApiErrorResponse } from "@identity/ui/utils/errors";

export type LoginBrandingShape = {
  brand_name: string;
  welcome_message: string;
  primary_color: string;
  logo_url: string | null;
  favicon_url?: string | null;
  background_color?: string | null;
  custom_css?: string | null;
};

export type LoginConfig = {
  tenant_id: string;
  signup_enabled: boolean;
  password_reset_allowed: boolean;
  /** The realm allows passwordless email sign-in and this request is eligible for it. */
  passwordless_email: boolean;
  theme_layout?: "keycloak.v2" | "split";
  branding: LoginBrandingShape;
  branding_scope: "realm" | "application" | "organization";
  /** Login-page text overrides from the realm's installed theme, by locale. */
  messages?: Record<string, Record<string, string>>;
};

export type ThemeContext = {
  resolved: boolean;
  realm_id: string | null;
  theme_layout: "keycloak.v2" | "split";
  branding: LoginBrandingShape | null;
  branding_scope: "realm" | "application" | "organization" | null;
  messages?: Record<string, Record<string, string>>;
};

function apiOrigin(): URL {
  const configured = process.env.IDENTITY_API_ORIGIN ?? "http://127.0.0.1:8080";
  const origin = new URL(configured);
  if (
    !["http:", "https:"].includes(origin.protocol) ||
    origin.username ||
    origin.password ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash
  ) {
    throw new Error("IDENTITY_API_ORIGIN must be an HTTP(S) origin without credentials or a path");
  }
  return origin;
}

export async function getLoginConfig(returnTo: string): Promise<LoginConfig> {
  const url = new URL("/browser/login-config", apiOrigin());
  url.searchParams.set("return_to", returnTo);
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) {
    const body = await response.text();
    const parsed = parseApiErrorResponse(response.status, body, response.headers.get("x-request-id"));
    throw new Error(parsed.message);
  }
  return (await response.json()) as LoginConfig;
}

export async function getThemeContext(options: {
  returnTo?: string;
  realmId?: string;
  key?: string;
  cookieHeader?: string;
} = {}): Promise<ThemeContext> {
  const fallback: ThemeContext = {
    resolved: false,
    realm_id: null,
    theme_layout: "keycloak.v2",
    branding: null,
    branding_scope: null,
    messages: {},
  };
  try {
    const url = new URL("/browser/theme-context", apiOrigin());
    if (options.returnTo) url.searchParams.set("return_to", options.returnTo);
    if (options.realmId) url.searchParams.set("realm_id", options.realmId);
    if (options.key) url.searchParams.set("key", options.key);
    const headers: Record<string, string> = {};
    if (options.cookieHeader) headers.cookie = options.cookieHeader;
    const response = await fetch(url, { headers, cache: "no-store" });
    if (!response.ok) return fallback;
    return (await response.json()) as ThemeContext;
  } catch {
    return fallback;
  }
}
