import { useText } from "@identity/i18n/text";
import { identityColors } from "@identity/ui/tokens";
import { Box, TextField } from "@mui/material";
import type { Metadata } from "next";
import { AuthShell } from "@/app/components/auth-shell";
import { BrowserForm } from "@/app/components/browser-form";
import { EmailCodeButton } from "@/app/components/email-code-button";

export const metadata: Metadata = { title: "Verification code" };

export default function MfaPage() {
  const tx = useText();

  return (
    <AuthShell
      eyebrow={tx("ADDITIONAL VERIFICATION")}
      title={tx("Enter your verification code")}
      description={tx("Enter the six-digit code from your authenticator app or email, or one of your recovery codes.")}
    >
      <BrowserForm action="/browser/mfa" submitLabel={tx("Verify and continue")}>
        <TextField id="mfa-code" label={tx("Verification or recovery code")} autoComplete="one-time-code" fullWidth slotProps={{ htmlInput: { maxLength: 19, autoCapitalize: "characters", spellCheck: false } }} name="code" required sx={{ "& input": { textAlign: "center", fontFamily: "monospace", fontSize: "1.5rem", letterSpacing: ".35em" } }} />
        <Box component="p" sx={{"mt":1.5,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.muted}}>
          {tx("Codes expire quickly. You can paste a code from your password manager.")}</Box>
      </BrowserForm>
      <EmailCodeButton />
    </AuthShell>
  );
}
