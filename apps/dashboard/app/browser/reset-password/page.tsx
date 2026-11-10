import { getText } from "@identity/i18n/server";
import { identityColors } from "@identity/ui/tokens";
import { Box, TextField } from "@mui/material";
import type { Metadata } from "next";
import { AuthShell } from "@/app/components/auth-shell";
import { BrowserForm } from "@/app/components/browser-form";

export const metadata: Metadata = { title: "Reset password" };

type Props = {
  searchParams: Promise<{ return_to?: string | string[] }>;
};

export default async function ResetPasswordPage({ searchParams }: Props) {
  const tx = await getText();

  const query = await searchParams;
  const returnTo = typeof query.return_to === "string" ? query.return_to : "";

  return (
    <AuthShell
      eyebrow={tx("ACCOUNT RECOVERY")}
      title={tx("Forgot your password?")}
      description={tx("If an account matches, we will send a time-limited password reset link.")}
    >
      {returnTo ? (
        <BrowserForm action="/browser/reset-password" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":2.5}}} submitLabel={tx("Send reset link")}>
          <input type="hidden" name="return_to" value={returnTo} />
          <TextField id="reset-username" label={tx("Username or email")} autoComplete="username" fullWidth slotProps={{ htmlInput: { maxLength: 254, autoCapitalize: "none", spellCheck: false } }} name="username" required />
          <Box component="p" sx={{"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.muted}}>
            {tx("For privacy, the confirmation message does not reveal whether an account exists.")}</Box>
        </BrowserForm>
      ) : (
        <Box component="p" sx={{"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.warning,"backgroundColor":identityColors.warningLight,"p":2,"fontSize":"0.875rem","color":identityColors.warning}} role="alert">
          {tx("This reset request is missing its organization return address.")}</Box>
      )}
      <Box component="p" sx={{"mt":3,"borderTopWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"pt":2.5,"textAlign":"center","fontSize":"0.875rem","color":identityColors.muted}}>
        <Box component="a"
          sx={{"fontWeight":600,"color":identityColors.primary,"textUnderlineOffset":"4px","&:hover":{"textDecoration":"underline"}}}
          href={`/browser/login?${new URLSearchParams({ return_to: returnTo })}`}
        >
          {tx("Back to sign in")}</Box>
      </Box>
    </AuthShell>
  );
}
