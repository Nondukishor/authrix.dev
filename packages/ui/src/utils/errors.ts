export type ErrorSeverity = "error" | "warning" | "info";

export type NormalizedError = {
  /** Short, user-facing headline (e.g. "Session expired"). */
  title: string;
  /** Clear, actionable explanation safe to render in the UI. */
  message: string;
  /** HTTP status code when known (0 for network/offline errors). */
  status: number;
  /** Machine-readable error code when supplied by the API or inferred. */
  code: string;
  /** Whether retrying the same request is likely to help. */
  retryable: boolean;
  /** Optional server request or trace identifier for support/debugging. */
  requestId?: string;
};

type ApiErrorBody = {
  error?: unknown;
  error_description?: unknown;
  message?: unknown;
  detail?: unknown;
  code?: unknown;
  request_id?: unknown;
  requestId?: unknown;
};

const KNOWN_ERROR_CODES: Record<string, { title: string; message: string; retryable?: boolean }> = {
  unauthorized: {
    title: "Sign in required",
    message: "Your session has expired or is missing. Sign in again to continue.",
  },
  session_expired: {
    title: "Session expired",
    message: "Your sign-in session is no longer active. Sign in again to continue.",
  },
  forbidden: {
    title: "Access denied",
    message: "Your account does not have permission to perform this action.",
  },
  access_denied: {
    title: "Access denied",
    message: "Access was declined or your account lacks the required permission.",
  },
  not_found: {
    title: "Resource not found",
    message: "The requested workspace, application, or record could not be found.",
  },
  conflict: {
    title: "Conflict detected",
    message: "This record already exists or was modified by another request. Refresh and try again.",
    retryable: true,
  },
  stale_revision: {
    title: "Outdated version",
    message: "This item was updated elsewhere. Reload the page before saving your changes.",
    retryable: true,
  },
  invalid_request: {
    title: "Invalid request",
    message: "Check the submitted fields and try again.",
  },
  validation_error: {
    title: "Validation failed",
    message: "One or more fields contain invalid values. Review the highlighted inputs.",
  },
  rate_limited: {
    title: "Too many requests",
    message: "You have reached the request limit. Wait a moment before trying again.",
    retryable: true,
  },
  too_many_requests: {
    title: "Too many requests",
    message: "You have reached the request limit. Wait a moment before trying again.",
    retryable: true,
  },
  csrf_invalid: {
    title: "Security token expired",
    message: "Refresh the page and submit the form again.",
    retryable: true,
  },
  account_locked: {
    title: "Account temporarily locked",
    message: "Too many failed sign-in attempts. Wait before trying again or contact an administrator.",
  },
  temporarily_unavailable: {
    title: "Service temporarily unavailable",
    message: "The identity service is temporarily unavailable. Wait a moment and try again.",
    retryable: true,
  },
  network_error: {
    title: "Connection failed",
    message: "Unable to reach the identity service. Check your network connection and try again.",
    retryable: true,
  },
  timeout: {
    title: "Request timed out",
    message: "The server took too long to respond. Try the request again.",
    retryable: true,
  },
};

function sanitizeText(raw: string, maxLength = 280): string {
  let stripped = "";
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    stripped += code < 32 || code === 127 ? " " : raw[i];
  }
  const cleaned = stripped.replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, maxLength - 1).trimEnd()}…`;
}

function looksLikeHtml(raw: string): boolean {
  const trimmed = raw.trimStart().toLowerCase();
  return trimmed.startsWith("<!doctype") || trimmed.startsWith("<html") || trimmed.startsWith("<head");
}

function defaultForStatus(status: number): { title: string; message: string; code: string; retryable: boolean } {
  switch (status) {
    case 400:
      return {
        title: "Invalid request",
        message: "The request could not be processed. Check your input and try again.",
        code: "invalid_request",
        retryable: false,
      };
    case 401:
      return {
        title: "Sign in required",
        message: "Your session has expired or is missing. Sign in again to continue.",
        code: "unauthorized",
        retryable: false,
      };
    case 403:
      return {
        title: "Access denied",
        message: "Your account does not have permission to perform this action.",
        code: "forbidden",
        retryable: false,
      };
    case 404:
      return {
        title: "Resource not found",
        message: "The requested item could not be found or is no longer available.",
        code: "not_found",
        retryable: false,
      };
    case 408:
      return {
        title: "Request timed out",
        message: "The server took too long to respond. Try again in a moment.",
        code: "timeout",
        retryable: true,
      };
    case 409:
      return {
        title: "Conflict detected",
        message: "This change conflicts with the current state. Refresh and try again.",
        code: "conflict",
        retryable: true,
      };
    case 422:
      return {
        title: "Validation failed",
        message: "One or more fields are invalid. Review your input and try again.",
        code: "validation_error",
        retryable: false,
      };
    case 429:
      return {
        title: "Too many requests",
        message: "You have sent too many requests. Wait a moment before trying again.",
        code: "rate_limited",
        retryable: true,
      };
    case 502:
    case 503:
    case 504:
      return {
        title: "Service temporarily unavailable",
        message: "The identity service is temporarily unavailable. Wait a moment and try again.",
        code: "temporarily_unavailable",
        retryable: true,
      };
    default:
      if (status >= 500) {
        return {
          title: "Server error",
          message: "Something went wrong on the server. Try again, or contact support if the problem persists.",
          code: "server_error",
          retryable: true,
        };
      }
      return {
        title: "Request failed",
        message: `The service returned an unexpected status (${status || "unknown"}).`,
        code: "request_failed",
        retryable: status === 0,
      };
  }
}

/**
 * Parses an unsuccessful HTTP response body (JSON, plain text, or HTML proxy page)
 * into a clean, user-safe error structure without exposing raw HTML or stack traces.
 */
export function parseApiErrorResponse(
  status: number,
  rawBody: string,
  requestIdHeader?: string | null,
): NormalizedError {
  const fallback = defaultForStatus(status);
  const trimmed = rawBody.trim();
  let code = fallback.code;
  let detailMessage = "";
  let requestId = requestIdHeader ? sanitizeText(requestIdHeader, 80) : undefined;

  if (trimmed && !looksLikeHtml(trimmed)) {
    try {
      const parsed = JSON.parse(trimmed) as ApiErrorBody | string | null;
      if (typeof parsed === "string") {
        detailMessage = sanitizeText(parsed);
      } else if (parsed && typeof parsed === "object") {
        const rawCode =
          typeof parsed.code === "string"
            ? parsed.code
            : typeof parsed.error === "string" && /^[a-z0-9_.-]+$/i.test(parsed.error)
              ? parsed.error
              : undefined;
        if (rawCode) code = rawCode.toLowerCase();

        const candidate =
          (typeof parsed.error_description === "string" && parsed.error_description) ||
          (typeof parsed.message === "string" && parsed.message) ||
          (typeof parsed.detail === "string" && parsed.detail) ||
          (typeof parsed.error === "string" && !/^[a-z0-9_.-]+$/i.test(parsed.error) ? parsed.error : "");
        if (candidate) detailMessage = sanitizeText(candidate);

        const bodyReqId =
          (typeof parsed.request_id === "string" && parsed.request_id) ||
          (typeof parsed.requestId === "string" && parsed.requestId) ||
          undefined;
        if (bodyReqId && !requestId) requestId = sanitizeText(bodyReqId, 80);
      }
    } catch {
      // Plain-text error from the Rust API (e.g. Axum `(StatusCode, String)`).
      detailMessage = sanitizeText(trimmed);
    }
  }

  const known = KNOWN_ERROR_CODES[code];
  const title = known?.title ?? fallback.title;
  const message = detailMessage || known?.message || fallback.message;
  const retryable = known?.retryable ?? fallback.retryable;

  return {
    title,
    message,
    status,
    code,
    retryable,
    requestId,
  };
}

/** Normalizes thrown client exceptions (network errors, aborts, Error instances) for UI display. */
export function normalizeClientError(error: unknown): NormalizedError {
  if (error && typeof error === "object" && "status" in error && "message" in error) {
    const status = typeof (error as { status: unknown }).status === "number" ? (error as { status: number }).status : 0;
    const rawMsg = String((error as { message: unknown }).message || "");
    const existingCode =
      "code" in error && typeof (error as { code: unknown }).code === "string"
        ? (error as { code: string }).code
        : undefined;
    const existingTitle =
      "title" in error && typeof (error as { title: unknown }).title === "string"
        ? (error as { title: string }).title
        : undefined;
    const existingReqId =
      "requestId" in error && typeof (error as { requestId: unknown }).requestId === "string"
        ? (error as { requestId: string }).requestId
        : undefined;
    const parsed = parseApiErrorResponse(status, rawMsg, existingReqId);
    return {
      ...parsed,
      code: existingCode ?? parsed.code,
      title: existingTitle ?? parsed.title,
    };
  }

  if (error instanceof DOMException && error.name === "AbortError") {
    return {
      title: KNOWN_ERROR_CODES.timeout.title,
      message: KNOWN_ERROR_CODES.timeout.message,
      status: 408,
      code: "timeout",
      retryable: true,
    };
  }

  if (error instanceof TypeError && /fetch|network|load failed/i.test(error.message)) {
    return {
      title: KNOWN_ERROR_CODES.network_error.title,
      message: KNOWN_ERROR_CODES.network_error.message,
      status: 0,
      code: "network_error",
      retryable: true,
    };
  }

  if (error instanceof Error) {
    const msg = sanitizeText(error.message);
    return {
      title: "Something went wrong",
      message: msg || "An unexpected error occurred. Try again or refresh the page.",
      status: 0,
      code: "unexpected_error",
      retryable: true,
    };
  }

  return {
    title: "Something went wrong",
    message: "An unexpected error occurred. Try again or refresh the page.",
    status: 0,
    code: "unexpected_error",
    retryable: true,
  };
}
