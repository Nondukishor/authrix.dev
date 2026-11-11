import { getText } from "@identity/i18n/server";
import { Box, Button, TextField } from "@mui/material";
import type { Metadata } from "next";
import { AuthShell } from "@/app/components/auth-shell";

export const metadata: Metadata = { title: "Check your email" };

// Submits natively: a successful code continues the authorization request, which may
// redirect to the application's own origin.
export default async function PasswordlessCodePage() {
  const tx = await getText();
  return (
    <AuthShell
      eyebrow={tx("PASSWORDLESS SIGN-IN")}
      title="Check your email"
      description="If an account uses that address, we sent it a 6-digit code and a sign-in link. They expire in 5 minutes and work only in this browser."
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
