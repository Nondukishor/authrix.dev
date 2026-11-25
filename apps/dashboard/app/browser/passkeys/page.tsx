import { getText } from "@identity/i18n/server";
import { withOverrides } from "@identity/i18n/text";
import { landingUrl } from "@identity/ui/utils/urls";
import { identityColors } from "@identity/ui/tokens";
import { Button, Box } from "@mui/material";
import type { Metadata } from "next";
import Script from "next/script";
import { AuthShell } from "@/app/components/auth-shell";
import { resolveBrowserTheme, type ThemeSearchParams } from "@/lib/browser-theme";

export const metadata: Metadata = { title: "Manage passkeys" };

type Props = {
  searchParams: Promise<ThemeSearchParams>;
};

export default async function PasskeysPage({ searchParams }: Props) {
  const baseText = await getText();
  const query = await searchParams;
  const theme = await resolveBrowserTheme(query);
  const tx = withOverrides(baseText, theme.messages);

  return (
    <AuthShell
      eyebrow="SIGN-IN METHODS"
      title="Add a passkey"
      description="Use your device's screen lock or security key for phishing-resistant sign-in."
      pageType="webauthn"
      layout={theme.theme_layout}
      branding={theme.branding}
      textOverrides={theme.messages}
    >
      <Box component="p" sx={{ fontSize: "1rem", lineHeight: "1.75rem", color: identityColors.muted }}>
        {tx("Your passkey stays protected by your authenticator. The identity service stores only the public credential needed to verify future sign-ins.")}
      </Box>
      <Button
        sx={{ mt: 3, display: "inline-flex", width: "100%", minHeight: 44 }}
        id="pk-enroll"
        type="button"
        variant="contained"
        disableElevation
      >
        {tx("Create passkey")}
      </Button>
      <Box component="p" sx={{ mt: 2, fontSize: "0.875rem", color: identityColors.error }} id="pk-message" role="alert" />
      <Box
        component="p"
        sx={{
          mt: 3,
          borderTopWidth: "1px",
          borderStyle: "solid",
          borderColor: identityColors.border,
          pt: 2.5,
          fontSize: "0.875rem",
          lineHeight: "1.5rem",
          color: identityColors.muted,
        }}
      >
        {tx("Passkey enrollment requires an active browser session with recent MFA verification (within 5 minutes).")}{tx(" ")}
        <Box
          component="a"
          sx={{
            fontWeight: 600,
            color: "var(--login-primary)",
            textUnderlineOffset: "4px",
            "&:hover": { textDecoration: "underline" },
          }}
          href="/browser/mfa"
        >
          {tx("Verify with MFA")}
        </Box>
        {" · "}
        <Box
          component="a"
          sx={{
            fontWeight: 600,
            color: "var(--login-primary)",
            textUnderlineOffset: "4px",
            "&:hover": { textDecoration: "underline" },
          }}
          href={landingUrl()}
        >
          {tx("Return to Identity")}
        </Box>
      </Box>
      <Script src="/browser/passkey.js" strategy="afterInteractive" />
    </AuthShell>
  );
}
