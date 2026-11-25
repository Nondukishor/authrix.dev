import { getText } from "@identity/i18n/server";
import { withOverrides } from "@identity/i18n/text";
import { Alert, Box, Button } from "@mui/material";
import type { Metadata } from "next";
import { AuthShell } from "@/app/components/auth-shell";
import { resolveBrowserTheme, singleParam, type ThemeSearchParams } from "@/lib/browser-theme";

export const metadata: Metadata = { title: "Authentication error" };

// Fixed error catalog keyed by code; untrusted query values are never reflected.
const ERRORS: Record<string, { title: string; description: string; detail: string }> = {
  access_denied: {
    title: "Access was declined",
    description: "You chose not to grant this application access.",
    detail: "No authorization code or session was issued.",
  },
  expired_code: {
    title: "This link or code has expired",
    description: "Authentication links and verification codes are valid for a short time.",
    detail: "Start again from the application to request a fresh sign-in.",
  },
  session_expired: {
    title: "Your sign-in session expired",
    description: "Complete authentication again to continue.",
    detail: "Return to your application and start a new sign-in request.",
  },
  federation_failed: {
    title: "External sign-in could not be completed",
    description: "The identity provider response could not be verified.",
    detail: "Try signing in again or contact your organization administrator.",
  },
  temporarily_unavailable: {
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
    title: "We are sorry…",
    description: "An unexpected authentication error occurred.",
    detail: "Start again from the application that sent you here.",
  };

  return (
    <AuthShell
      eyebrow="AUTHENTICATION ERROR"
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
          >
            {tx("Back to sign in")}
          </Button>
        </Box>
      ) : null}
    </AuthShell>
  );
}
