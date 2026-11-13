export type LoginConfig = {
  tenant_id: string;
  signup_enabled: boolean;
  password_reset_allowed: boolean;
  /** The realm allows passwordless email sign-in and this request is eligible for it. */
  passwordless_email: boolean;
  branding: {
    brand_name: string;
    welcome_message: string;
    primary_color: string;
    logo_url: string | null;
    favicon_url?: string | null;
    background_color?: string | null;
    custom_css?: string | null;
  };
  branding_scope: "realm" | "application" | "organization";
  /** Login-page text overrides from the realm's installed theme, by locale. */
  messages?: Record<string, Record<string, string>>;
};

export async function getLoginConfig(returnTo: string): Promise<LoginConfig> {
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
  const url = new URL("/browser/login-config", origin);
  url.searchParams.set("return_to", returnTo);
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(body || `Identity API returned ${response.status}`);
  }
  return (await response.json()) as LoginConfig;
}
