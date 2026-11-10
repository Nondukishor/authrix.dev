/**
 * Same-origin fetch that keeps the browser session alive.
 *
 * The session cookie is HttpOnly and rotates on every refresh; this code never reads it. When an
 * API call returns 401 (the short access window closed), it asks the server to refresh the session
 * once and retries. If the refresh is refused (logout, revoked, or past the 7-day cap), the original
 * 401 is returned so the caller can send the user to sign in.
 */
const REFRESH_PATH = "/api-backend/browser/session/refresh";

let refreshing: Promise<boolean> | null = null;

/** One refresh at a time: concurrent 401s share the same request. */
export function refreshSession(): Promise<boolean> {
  refreshing ??= fetch(REFRESH_PATH, {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
  })
    .then((response) => response.ok)
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

export async function sessionFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const request: RequestInit = { credentials: "same-origin", cache: "no-store", ...init };
  const response = await fetch(input, request);
  // Only retry requests whose body can be sent again.
  const replayable = init.body === undefined || typeof init.body === "string";
  if (response.status !== 401 || !replayable || init.signal?.aborted) return response;
  if (!(await refreshSession())) return response;
  return fetch(input, request);
}
