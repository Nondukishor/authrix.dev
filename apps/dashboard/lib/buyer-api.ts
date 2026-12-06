import { normalizeClientError, parseApiErrorResponse, type NormalizedError } from "@identity/ui/utils/errors";
import { sessionFetch } from "@/lib/session-fetch";

/** An identity-service response that was not successful, normalized for UI display. */
export class DashboardError extends Error {
  readonly code: string;
  readonly title: string;
  readonly retryable: boolean;
  readonly requestId?: string;

  constructor(
    message: string,
    readonly status: number,
    details?: Partial<Pick<NormalizedError, "code" | "title" | "retryable" | "requestId">>,
  ) {
    super(message);
    this.name = "DashboardError";
    this.code = details?.code ?? (status === 401 ? "unauthorized" : status === 403 ? "forbidden" : "request_failed");
    this.title = details?.title ?? "Request failed";
    this.retryable = details?.retryable ?? (status === 0 || status === 408 || status === 429 || status >= 500);
    this.requestId = details?.requestId;
  }

  static fromNormalized(normalized: NormalizedError): DashboardError {
    return new DashboardError(normalized.message, normalized.status, normalized);
  }
}

/** JSON call to the identity service through the same-origin `/api-backend` proxy. */
export async function api<T>(path: string, options: RequestInit = {}, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await sessionFetch(`/api-backend${path}`, {
      cache: "no-store",
      credentials: "same-origin",
      ...options,
      signal,
      headers: { "Content-Type": "application/json", ...options.headers },
    });
  } catch (caught) {
    if (caught instanceof DOMException && caught.name === "AbortError") throw caught;
    throw DashboardError.fromNormalized(normalizeClientError(caught));
  }
  const text = response.status === 204 ? "" : await response.text();
  if (!response.ok) {
    const requestId = response.headers.get("x-request-id") ?? response.headers.get("x-correlation-id");
    throw DashboardError.fromNormalized(parseApiErrorResponse(response.status, text, requestId));
  }
  if (!text) return null as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new DashboardError("The identity service returned an invalid response format.", response.status, {
      code: "invalid_response",
      title: "Unexpected server response",
      retryable: true,
    });
  }
}

export type Summary = {
  selected_plan: string;
  effective_plan: string;
  subscription_state: string;
  mau: number;
  mau_quota: number;
  /** Live applications across every environment of the tenant. */
  applications: number;
  /** Plan limit on live applications; `null` is unlimited. */
  application_limit: number | null;
  /** End of an active trial (RFC 3339), or `null` when the account is not on a trial. */
  trial_ends_at: string | null;
  organizations: number;
  recent_security_events: number;
};

export type ApplicationType = "native" | "spa" | "regular_web" | "machine_to_machine";

export type Application = {
  id: string;
  name: string;
  application_type: ApplicationType;
  client_id: string;
  confidential: boolean;
  third_party: boolean;
  environment: string;
  enabled: boolean;
  revision: number;
  created_at: string;
  updated_at: string;
  scope_assignments: { scope_id: string; kind: string }[];
  redirect_uris: string[];
  post_logout_redirect_uris: string[];
  backchannel_logout_uri?: string | null;
  backchannel_logout_session_required?: boolean;
};
