import { type NextRequest, NextResponse } from "next/server";

function isNextPage(pathname: string, method: string): boolean {
  if (method !== "GET" && method !== "HEAD") return false;
  if (
    pathname === "/tenant-setup" ||
    pathname === "/signup/owner" ||
    pathname === "/login" ||
    pathname === "/buyer-login" ||
    pathname === "/workspaces" ||
    pathname === "/dashboard" ||
    pathname === "/dashboard/test-login" ||
    pathname === "/email-verified"
  ) {
    return true;
  }
  if (/^\/workspaces\/[0-9a-f-]{36}$/i.test(pathname)) return true;
  if (
    /^\/browser\/(login|signup|reset-password(?:\/confirm)?|verify-email|mfa|passkeys|denied|error|info|complete|consent|required-actions|first-broker-login|passwordless(?:\/code|\/link)?)$/.test(
      pathname,
    )
  ) {
    return true;
  }
  // Protocol screens: the identity API still owns their checks and serves their data.
  return /^\/realms\/[0-9a-f-]{36}\/(?:admin-v2|console\/(?:account|admin)|device|ciba|protocol\/openid-connect\/logout)$/i.test(
    pathname,
  );
}

function apiDestination(request: NextRequest): URL {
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

  const pathname = request.nextUrl.pathname.startsWith("/api-backend/")
    ? request.nextUrl.pathname.slice("/api-backend".length)
    : request.nextUrl.pathname;
  origin.pathname = pathname;
  origin.search = request.nextUrl.search;
  return origin;
}

/**
 * Pages whose native form submission continues an OAuth/OIDC protocol flow. Browsers enforce
 * `form-action` on every redirect after submission, so it would block the final hop to the
 * application's registered redirect URI; the API validates that URI.
 */
function continuesProtocolFlow(pathname: string): boolean {
  return (
    /^\/browser\/(consent|required-actions|first-broker-login|passwordless\/(?:code|link))$/.test(pathname) ||
    /^\/realms\/[0-9a-f-]{36}\/(?:device|protocol\/openid-connect\/logout)$/i.test(pathname)
  );
}

function pageResponse(request: NextRequest): NextResponse {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  const nonce = btoa(String.fromCharCode(...bytes));
  const scriptPolicy = [
    "script-src 'self'",
    `'nonce-${nonce}'`,
    "'strict-dynamic'",
    ...(process.env.NODE_ENV === "development" ? ["'unsafe-eval'"] : []),
  ].join(" ");
  const csp = [
    "default-src 'self'",
    scriptPolicy,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "connect-src 'self'",
    ...(continuesProtocolFlow(request.nextUrl.pathname) ? [] : ["form-action 'self'"]),
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "object-src 'none'",
  ].join("; ");
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", request.nextUrl.pathname === "/dashboard/test-login" ? "no-referrer" : "same-origin");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  return response;
}

/**
 * Account Console v3 pages share `/realms/{realm}/account/...` with the Account REST API, as in
 * Keycloak. A browser navigation (HTML, no bearer token) gets the page; anything else reaches
 * the API.
 */
function isAccountConsolePage(request: NextRequest): boolean {
  return (
    (request.method === "GET" || request.method === "HEAD") &&
    !request.headers.has("authorization") &&
    (request.headers.get("accept") ?? "").includes("text/html") &&
    /^\/realms\/[0-9a-f-]{36}\/account(?:\/(?:personal-info|applications|account-security\/(?:signing-in|device-activity|linked-accounts)))?\/?$/i.test(
      request.nextUrl.pathname,
    )
  );
}

export function proxy(request: NextRequest): NextResponse {
  if (isNextPage(request.nextUrl.pathname, request.method) || isAccountConsolePage(request)) {
    return pageResponse(request);
  }
  return NextResponse.rewrite(apiDestination(request));
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
