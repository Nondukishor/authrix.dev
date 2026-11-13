import { sessionFetch } from "@/lib/session-fetch";

/** An identity-service response that was not successful. `message` is the service's text. */
export class DashboardError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** JSON call to the identity service through the same-origin `/api-backend` proxy. */
export async function api<T>(path: string, options: RequestInit = {}, signal?: AbortSignal): Promise<T> {
  const response = await sessionFetch(`/api-backend${path}`, {
    cache: "no-store",
    credentials: "same-origin",
    ...options,
    signal,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const text = response.status === 204 ? "" : await response.text();
  if (!response.ok)
    throw new DashboardError(text || `Identity service returned ${response.status}`, response.status);
  return (text ? JSON.parse(text) : null) as T;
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
