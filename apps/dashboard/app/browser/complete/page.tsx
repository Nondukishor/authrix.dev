import { getText } from "@identity/i18n/server";
import { withOverrides } from "@identity/i18n/text";
import { identityColors } from "@identity/ui/tokens";
import { Box } from "@mui/material";
import type { Metadata } from "next";
import { AuthShell } from "@/app/components/auth-shell";
import { resolveBrowserTheme, type ThemeSearchParams } from "@/lib/browser-theme";

export const metadata: Metadata = { title: "Request complete" };

// Fixed copy keyed by result; nothing from the request is reflected into the page.
const RESULTS: Record<string, { eyebrow: string; title: string; description: string }> = {
  device_approved: {
    eyebrow: "DEVICE SIGN-IN",
    title: "Request approved",
    description: "Return to your device to continue. You can close this page.",
  },
  device_denied: {
    eyebrow: "DEVICE SIGN-IN",
    title: "Request denied",
    description: "No access was granted. You can close this page.",
  },
  still_signed_in: {
    eyebrow: "SIGN OUT",
    title: "Still signed in",
    description: "Your session is unchanged.",
  },
  signed_out: {
    eyebrow: "SIGN OUT",
    title: "Signed out",
    description: "Your session has ended. You can close this page.",
  },
};

type Props = {
  searchParams: Promise<ThemeSearchParams & { result?: string | string[] }>;
};

export default async function CompletePage({ searchParams }: Props) {
  const baseText = await getText();
  const query = await searchParams;
  const theme = await resolveBrowserTheme(query);
  const tx = withOverrides(baseText, theme.messages);
  const { result } = query;
  const copy = (typeof result === "string" && Object.hasOwn(RESULTS, result) ? RESULTS[result] : undefined) ?? {
    eyebrow: "IDENTITY",
    title: "Request complete",
    description: "You can close this page.",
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
      <Box component="p" sx={{ fontSize: "0.875rem", lineHeight: "1.5rem", color: identityColors.muted }}>
        {tx("If you did not expect this, sign in and review your active sessions.")}
      </Box>
    </AuthShell>
  );
}
