import { getText } from "@identity/i18n/server";
import { withOverrides } from "@identity/i18n/text";
import { identityColors } from "@identity/ui/tokens";
import { Box, TextField } from "@mui/material";
import type { Metadata } from "next";
import { AuthShell } from "@/app/components/auth-shell";
import { BrowserForm } from "@/app/components/browser-form";
import { EmailCodeButton } from "@/app/components/email-code-button";
import { resolveBrowserTheme, type ThemeSearchParams } from "@/lib/browser-theme";

export const metadata: Metadata = { title: "Verification code" };

type Props = {
  searchParams: Promise<ThemeSearchParams>;
};

export default async function MfaPage({ searchParams }: Props) {
  const baseText = await getText();
  const query = await searchParams;
  const theme = await resolveBrowserTheme(query);
  const tx = withOverrides(baseText, theme.messages);

  return (
    <AuthShell
      eyebrow="ADDITIONAL VERIFICATION"
      title="Enter your verification code"
      description="Enter the six-digit code from your authenticator app or email, or one of your recovery codes."
      pageType="otp"
      layout={theme.theme_layout}
      branding={theme.branding}
      textOverrides={theme.messages}
    >
      <BrowserForm action="/browser/mfa" submitLabel={tx("Verify and continue")} messages={theme.messages}>
        <TextField
          id="mfa-code"
          label={tx("Verification or recovery code")}
          autoComplete="one-time-code"
          fullWidth
          slotProps={{ htmlInput: { maxLength: 19, autoCapitalize: "characters", spellCheck: false } }}
          name="code"
          required
          sx={{ "& input": { textAlign: "center", fontFamily: "monospace", fontSize: "1.5rem", letterSpacing: ".35em" } }}
        />
        <Box component="p" sx={{ mt: 1.5, fontSize: "0.875rem", lineHeight: "1.5rem", color: identityColors.muted }}>
          {tx("Codes expire quickly. You can paste a code from your password manager.")}
        </Box>
      </BrowserForm>
      <EmailCodeButton messages={theme.messages} />
    </AuthShell>
  );
}
