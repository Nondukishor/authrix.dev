/**
 * Public origins of the two frontends. Values are inlined at build time by Next.js.
 * Defaults match local development: dashboard on :3000 (same origin as the API proxy), landing on :3001.
 */
function origin(value: string | undefined, fallback: string): string {
  const url = new URL(value || fallback);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("Site URLs must be HTTP(S) origins without credentials");
  }
  return url.origin;
}

export const siteUrls = {
  landing: origin(process.env.NEXT_PUBLIC_LANDING_URL, "http://localhost:3001"),
  dashboard: origin(process.env.NEXT_PUBLIC_DASHBOARD_URL, "http://localhost:3000"),
} as const;

export const landingUrl = (path = "/") => new URL(path, siteUrls.landing).toString();
export const dashboardUrl = (path = "/") => new URL(path, siteUrls.dashboard).toString();
