import { getText } from "@identity/i18n/server";
import { withOverrides } from "@identity/i18n/text";
import { Box, Button, TextField } from "@mui/material";
import type { Metadata } from "next";
import { AuthShell } from "@/app/components/auth-shell";
import { resolveBrowserTheme, type ThemeSearchParams } from "@/lib/browser-theme";

export const metadata: Metadata = { title: "Check your email" };

type Props = { searchParams: Promise<ThemeSearchParams> };

// Submits natively: a successful code continues the authorization request, which may
// redirect to the application's own origin.
export default async function PasswordlessCodePage({ searchParams }: Props) {
  const baseText = await getText();
  const query = await searchParams;
  const theme = await resolveBrowserTheme(query);
  const tx = withOverrides(baseText, theme.messages);
  return (
    <AuthShell
      eyebrow="PASSWORDLESS SIGN-IN"
      title="Check your email"
      description="If an account uses that address, we sent it a 6-digit code and a sign-in link. They expire in 5 minutes and work only in this browser."
      pageType="otp"
      layout={theme.theme_layout}
      branding={theme.branding}
      textOverrides={theme.messages}
    >
      <Box component="form" method="post" action="/browser/passwordless/code" sx={{ display: "grid", gap: 2.5 }}>
        <TextField
          id="passwordless-code"
          name="code"
          label={tx("Sign-in code")}
          required
          fullWidth
          autoComplete="one-time-code"
          slotProps={{ htmlInput: { inputMode: "numeric", pattern: "[0-9]{6}", maxLength: 6 } }}
        />
        <Button type="submit" variant="contained" fullWidth>
          {tx("Sign in")}
        </Button>
      </Box>
    </AuthShell>
  );
}
