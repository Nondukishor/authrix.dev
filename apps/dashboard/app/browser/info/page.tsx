import { getText } from "@identity/i18n/server";
import { withOverrides } from "@identity/i18n/text";
import { Alert, Box, Button } from "@mui/material";
import type { Metadata } from "next";
import { AuthShell } from "@/app/components/auth-shell";
import { resolveBrowserTheme, singleParam, type ThemeSearchParams } from "@/lib/browser-theme";

export const metadata: Metadata = { title: "Information" };

// Fixed notice catalog keyed by code; untrusted query values are never reflected.
const NOTICES: Record<string, { eyebrow: string; title: string; description: string; detail: string }> = {
  reset_sent: {
    eyebrow: "ACCOUNT RECOVERY",
    title: "Check your email",
    description: "If a matching account has an email address, a password reset link is on its way.",
    detail: "The link expires in 30 minutes and can be used once.",
  },
  email_verified: {
    eyebrow: "ACCOUNT VERIFICATION",
    title: "Email address verified",
    description: "Your email address has been confirmed.",
    detail: "You can now continue to your application.",
  },
  password_updated: {
    eyebrow: "ACCOUNT SECURITY",
    title: "Password updated",
    description: "Your new password is active and other sessions have been signed out.",
    detail: "Sign in with your new password to continue.",
  },
  account_created: {
    eyebrow: "ACCOUNT ACCESS",
    title: "Account created",
    description: "Your account is ready to sign in.",
    detail: "Continue to sign in with your credentials.",
  },
  action_completed: {
    eyebrow: "ACCOUNT NOTICE",
    title: "Action completed",
    description: "Your account update was saved.",
    detail: "You may continue to your application or close this window.",
  },
};

function safeReturnPath(value: string): string {
  if (!value || value.length > 2048 || /[\r\n\0]/.test(value)) return "";
  return /^\/(?![/\\])/.test(value) ? value : "";
}

type Props = {
  searchParams: Promise<ThemeSearchParams & { code?: string | string[] }>;
};

export default async function InfoPage({ searchParams }: Props) {
  const baseText = await getText();
  const query = await searchParams;
  const theme = await resolveBrowserTheme(query);
  const tx = withOverrides(baseText, theme.messages);
  const code = singleParam(query.code);
  const returnTo = safeReturnPath(singleParam(query.return_to));
  const copy = (Object.hasOwn(NOTICES, code) ? NOTICES[code] : undefined) ?? {
    eyebrow: "IDENTITY NOTICE",
    title: "Information",
    description: "Review the status of your authentication request below.",
    detail: "You may close this page or return to your application.",
  };

  return (
    <AuthShell
      eyebrow={copy.eyebrow}
      title={copy.title}
      description={copy.description}
      pageType="info"
      layout={theme.theme_layout}
      branding={theme.branding}
      textOverrides={theme.messages}
    >
      <Alert severity="info" role="status">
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
            {tx("Continue to sign in")}
          </Button>
        </Box>
      ) : null}
    </AuthShell>
  );
}
