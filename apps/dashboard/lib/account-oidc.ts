/**
 * OIDC authorization code flow with PKCE for the built-in `account-console` client.
 *
 * The account console is a public client, as Keycloak's account console is. It signs in through
 * the realm's authorization endpoint (the browser session cookie answers it) and calls the
 * Account REST API with the bearer token. Tokens stay in memory only; the PKCE verifier and
 * state live in sessionStorage for the one redirect round trip and are removed when used.
 */
export const ACCOUNT_CLIENT_ID = "account-console";
const PENDING_KEY = "account-console.pending";

type Pending = { state: string; verifier: string; nonce: string; returnTo: string };
type Tokens = { access: string; refresh: string | null };

export class AccountApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown = null,
  ) {
    super(message);
  }
}

function random(bytes: number): string {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return base64url(data);
}

function base64url(data: Uint8Array): string {
  return btoa(String.fromCharCode(...data)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function consoleBase(realm: string): string {
  return `/realms/${realm}/account`;
}

/** The registered redirect URI: the console root, resolved against this origin. */
function redirectUri(realm: string): string {
  return `${window.location.origin}${consoleBase(realm)}/`;
}

/** Only in-console paths are kept as the place to return to after sign-in. */
function safeReturn(realm: string, path: string): string {
  const base = consoleBase(realm);
  return path === base || path.startsWith(`${base}/`) ? path : base;
}

async function challenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

/** Leaves the page for the authorization endpoint. */
export async function signIn(realm: string, returnTo: string): Promise<void> {
  const pending: Pending = {
    state: random(24),
    verifier: random(48),
    nonce: random(18),
    returnTo: safeReturn(realm, returnTo),
  };
  sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  const query = new URLSearchParams({
    client_id: ACCOUNT_CLIENT_ID,
    redirect_uri: redirectUri(realm),
    response_type: "code",
    scope: "openid account",
    state: pending.state,
    nonce: pending.nonce,
    code_challenge: await challenge(pending.verifier),
    code_challenge_method: "S256",
  });
  // The authorization endpoint is served by the identity API, not a Next.js page.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign(`/realms/${realm}/protocol/openid-connect/auth?${query}`);
}

function takePending(): Pending | null {
  const raw = sessionStorage.getItem(PENDING_KEY);
  sessionStorage.removeItem(PENDING_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Pending;
  } catch {
    return null;
  }
}

async function tokenRequest(realm: string, form: Record<string, string>): Promise<Tokens> {
  const response = await fetch(`/api-backend/realms/${realm}/protocol/openid-connect/token`, {
    method: "POST",
    credentials: "omit",
    cache: "no-store",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: ACCOUNT_CLIENT_ID, ...form }),
  });
  if (!response.ok) throw new AccountApiError("Sign-in could not be completed.", response.status);
  const body = (await response.json()) as { access_token: string; refresh_token?: string };
  return { access: body.access_token, refresh: body.refresh_token ?? null };
}

export type Callback =
  | { kind: "none" }
  | { kind: "error"; message: string }
  | { kind: "tokens"; tokens: Tokens; returnTo: string };

let completion: Promise<Callback> | null = null;

/**
 * Completes a redirect back from the authorization endpoint, if this page load is one. The code
 * and the pending state are single-use, so every caller during this page load shares one result.
 */
export function completeSignIn(realm: string): Promise<Callback> {
  completion ??= exchangeCallback(realm);
  return completion;
}

async function exchangeCallback(realm: string): Promise<Callback> {
  const params = new URLSearchParams(window.location.search);
  const code = params.get("code");
  const error = params.get("error");
  if (!code && !error) return { kind: "none" };
  const pending = takePending();
  // The query carries a one-time code; drop it from the address bar and history.
  window.history.replaceState(null, "", consoleBase(realm));
  if (!pending || params.get("state") !== pending.state) {
    return { kind: "error", message: "The sign-in response did not match this browser. Try again." };
  }
  if (error) return { kind: "error", message: `Sign-in was not completed (${error}).` };
  const tokens = await tokenRequest(realm, {
    grant_type: "authorization_code",
    code: code!,
    redirect_uri: redirectUri(realm),
    code_verifier: pending.verifier,
  });
  return { kind: "tokens", tokens, returnTo: pending.returnTo };
}

/** Account REST API client bound to one token pair. */
export class AccountClient {
  private refreshing: Promise<boolean> | null = null;

  constructor(
    readonly realm: string,
    private tokens: Tokens,
  ) {}

  private async refresh(): Promise<boolean> {
    const refresh = this.tokens.refresh;
    if (!refresh) return false;
    this.refreshing ??= tokenRequest(this.realm, { grant_type: "refresh_token", refresh_token: refresh })
      .then((tokens) => {
        this.tokens = tokens;
        return true;
      })
      .catch(() => false)
      .finally(() => {
        this.refreshing = null;
      });
    return this.refreshing;
  }

  async call<T>(path: string, method = "GET", body?: unknown): Promise<T> {
    const send = () =>
      fetch(`/api-backend${consoleBase(this.realm)}${path}`, {
        method,
        credentials: "omit",
        cache: "no-store",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${this.tokens.access}`,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    let response = await send();
    if (response.status === 401 && (await this.refresh())) response = await send();
    const text = response.status === 204 ? "" : await response.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    if (!response.ok) {
      const fields = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
      const message =
        (typeof fields.errorMessage === "string" && fields.errorMessage) ||
        (typeof fields.error === "string" && fields.error) ||
        (typeof parsed === "string" && parsed) ||
        `Request failed (${response.status})`;
      throw new AccountApiError(message, response.status, parsed);
    }
    return parsed as T;
  }
}
