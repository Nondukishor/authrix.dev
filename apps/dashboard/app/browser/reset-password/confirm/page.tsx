import { identityColors } from "../../../design-tokens";
import { Box, TextField } from "@mui/material";
import type { Metadata } from "next";
import { AuthShell } from "@/app/components/auth-shell";
import { BrowserForm } from "@/app/components/browser-form";

export const metadata: Metadata = { title: "Choose a new password" };

type Props = {
  searchParams: Promise<{ key?: string | string[] }>;
};

export default async function ResetConfirmPage({ searchParams }: Props) {
  const query = await searchParams;
  const key = typeof query.key === "string" ? query.key : "";
  const valid = /^[0-9a-f]{64}$/.test(key);

  return (
    <AuthShell
      eyebrow="ACCOUNT RECOVERY"
      title="Choose a new password"
      description="Use a unique passphrase that is at least 12 characters long."
    >
      {valid ? (
        <BrowserForm action="/browser/reset-password/confirm" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":2.5}}} submitLabel="Set password">
          <input type="hidden" name="key" value={key} />
          <TextField id="new-password" label="New password" autoComplete="new-password" fullWidth slotProps={{ htmlInput: { maxLength: 1024, minLength: 12 } }} name="password" required type="password" />
          <TextField id="confirm-password" label="Confirm password" autoComplete="new-password" fullWidth slotProps={{ htmlInput: { maxLength: 1024, minLength: 12 } }} name="password_confirm" required type="password" />
        </BrowserForm>
      ) : (
        <Box component="div" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":2}}}>
          <Box component="p" sx={{"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.error,"backgroundColor":identityColors.errorLight,"p":2,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.error}} role="alert">
            This reset link is invalid or has expired.
          </Box>
          <Box component="a"
            sx={{"display":"inline-flex","minHeight":5.5,"alignItems":"center","fontWeight":600,"color":identityColors.primary,"textUnderlineOffset":"4px","&:hover":{"textDecoration":"underline"}}}
            href="/browser/login"
          >
            Return to sign in
          </Box>
        </Box>
      )}
    </AuthShell>
  );
}
