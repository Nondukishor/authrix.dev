import { identityColors } from "../../design-tokens";
import { Box, TextField } from "@mui/material";
import type { Metadata } from "next";
import { AuthShell } from "@/app/components/auth-shell";
import { BrowserForm } from "@/app/components/browser-form";

export const metadata: Metadata = { title: "Verification code" };

export default function MfaPage() {
  return (
    <AuthShell
      eyebrow="ADDITIONAL VERIFICATION"
      title="Enter your verification code"
      description="Enter the current six-digit code from your authenticator app."
    >
      <BrowserForm action="/browser/mfa" submitLabel="Verify and continue">
        <TextField id="mfa-code" label="6-digit code" autoComplete="one-time-code" fullWidth slotProps={{ htmlInput: { inputMode: "numeric", maxLength: 6, pattern: "[0-9]{6}" } }} name="code" required sx={{ "& input": { textAlign: "center", fontFamily: "monospace", fontSize: "1.5rem", letterSpacing: ".35em" } }} />
        <Box component="p" sx={{"mt":1.5,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.muted}}>
          Codes expire quickly. You can paste a code from your password manager.
        </Box>
      </BrowserForm>
    </AuthShell>
  );
}
