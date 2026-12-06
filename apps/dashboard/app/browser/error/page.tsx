import { getText } from "@identity/i18n/server";
import { withOverrides } from "@identity/i18n/text";
import { Alert, Box, Button } from "@mui/material";
import type { Metadata } from "next";
import { AuthShell } from "@/app/components/auth-shell";
import { resolveBrowserTheme, singleParam, type ThemeSearchParams } from "@/lib/browser-theme";

export const metadata: Metadata = { title: "Authentication error" };

// Fixed error catalog keyed by code; untrusted query values are never reflected.
const ERRORS: Record<string, { badge: string; title: string; description: string; detail: string }> = {
  access_denied: {
    badge: "403 · ACCESS DENIED",
    title: "Access was declined",
    description: "You chose not to grant this application access.",
    detail: "No authorization code or session was issued.",
  },
  expired_code: {
    badge: "410 · LINK EXPIRED",
    title: "This link or code has expired",
    description: "Authentication links and verification codes are valid for a short time.",
    detail: "Start again from the application to request a fresh sign-in.",
  },
  session_expired: {
    badge: "401 · SESSION EXPIRED",
    title: "Your sign-in session expired",
    description: "Complete authentication again to continue.",
    detail: "Return to your application and start a new sign-in request.",
  },
  federation_failed: {
    badge: "502 · FEDERATION ERROR",
    title: "External sign-in could not be completed",
    description: "The identity provider response could not be verified.",
    detail: "Try signing in again or contact your organization administrator.",
  },
  invalid_request: {
    badge: "400 · INVALID REQUEST",
    title: "Sign-in request is invalid",
    description: "The application sent an incomplete or malformed authentication request.",
    detail: "Return to the application and start the sign-in flow again.",
  },
  unauthorized_client: {
    badge: "403 · UNAUTHORIZED CLIENT",
    title: "Application is not authorized",
    description: "This application is not permitted to use the requested authentication flow.",
    detail: "Contact your workspace administrator to verify the application configuration.",
  },
  invalid_scope: {
    badge: "400 · INVALID SCOPE",
    title: "Requested permissions are not allowed",
    description: "The application asked for a scope that is not enabled for this realm or client.",
    detail: "Contact your workspace administrator to review the client's assigned scopes.",
  },
  rate_limited: {
    badge: "429 · TOO MANY ATTEMPTS",
    title: "Too many sign-in attempts",
    description: "Requests from this account or browser have been temporarily slowed down.",
    detail: "Wait a short moment before trying again.",
  },
  account_locked: {
    badge: "423 · ACCOUNT LOCKED",
    title: "Account temporarily locked",
    description: "Too many failed sign-in attempts triggered account lockout protection.",
    detail: "Wait until the lockout period expires or contact your workspace administrator.",
  },
  csrf_invalid: {
    badge: "403 · SECURITY CHECK",
    title: "Security token expired",
    description: "The form submission could not be verified against your browser session.",
    detail: "Go back, refresh the sign-in page, and try again.",
  },
  email_unverified: {
    badge: "403 · EMAIL VERIFICATION",
    title: "Email verification required",
    description: "Verify your email address before signing in to this workspace.",
    detail: "Check your inbox for the verification link or request a new one from sign-in.",
  },
  server_error: {
    badge: "500 · SERVER ERROR",
    title: "Authentication service error",
    description: "An unexpected error occurred while processing your sign-in.",
    detail: "Wait a moment and try again. If the issue persists, contact your administrator.",
  },
  temporarily_unavailable: {
    badge: "503 · SERVICE UNAVAILABLE",
    title: "Service temporarily unavailable",
    description: "We could not complete your authentication request right now.",
    detail: "Wait a moment and try again.",
  },
};

function safeReturnPath(value: string): string {
  if (!value || value.length > 2048 || /[\r\n\0]/.test(value)) return "";
  return /^\/(?![/\\])/.test(value) ? value : "";
}

type Props = {
  searchParams: Promise<ThemeSearchParams & { code?: string | string[] }>;
};

export default async function ErrorPage({ searchParams }: Props) {
  const baseText = await getText();
  const query = await searchParams;
  const theme = await resolveBrowserTheme(query);
  const tx = withOverrides(baseText, theme.messages);
  const code = singleParam(query.code);
  const returnTo = safeReturnPath(singleParam(query.return_to));
  const copy = (Object.hasOwn(ERRORS, code) ? ERRORS[code] : undefined) ?? {
    badge: "AUTHENTICATION ERROR",
    title: "We are sorry…",
    description: "An unexpected authentication error occurred.",
    detail: "Start again from the application that sent you here.",
  };

  return (
    <AuthShell
      eyebrow={copy.badge}
      title={copy.title}
      description={copy.description}
      pageType="error"
      layout={theme.theme_layout}
      branding={theme.branding}
      textOverrides={theme.messages}
    >
      <Alert severity="error" role="alert">
        {tx(copy.detail)}
      </Alert>
      {returnTo ? (
        <Box sx={{ mt: 3 }}>
          <Button
            component="a"
            href={`/login?${new URLSearchParams({ return_to: returnTo })}`}
            variant="contained"
            fullWidth
            sx={{ minHeight: 44 }}
          >
            {tx("Back to sign in")}
          </Button>
        </Box>
      ) : (
        <Box sx={{ mt: 3 }}>
          <Button component="a" href="/login" variant="outlined" fullWidth sx={{ minHeight: 44 }}>
            {tx("Back to sign in")}
          </Button>
        </Box>
      )}
    </AuthShell>
  );
}
