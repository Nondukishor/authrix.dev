import { identityColors } from "../../design-tokens";
import { Box, TextField } from "@mui/material";
import type { Metadata } from "next";
import { AuthShell } from "@/app/components/auth-shell";
import { BrowserForm } from "@/app/components/browser-form";
import { getLoginConfig } from "@/lib/identity-api";

export const metadata: Metadata = { title: "Create an account" };

type Props = {
  searchParams: Promise<{ return_to?: string | string[] }>;
};

export default async function SignupPage({ searchParams }: Props) {
  const query = await searchParams;
  const returnTo = typeof query.return_to === "string" ? query.return_to : "";
  let enabled = false;
  let message = "Sign-up is unavailable for this organization.";

  if (returnTo) {
    try {
      enabled = (await getLoginConfig(returnTo)).signup_enabled;
    } catch (error) {
      message = error instanceof Error ? error.message : "Identity service is unavailable.";
    }
  }

  return (
    <AuthShell
      eyebrow="ACCOUNT ACCESS"
      title="Create an account"
      description="Choose a username and a strong password to get started."
    >
      {enabled ? (
        <>
          <BrowserForm action="/browser/signup" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":2.5}}} submitLabel="Create account">
            <input type="hidden" name="return_to" value={returnTo} />
            <TextField id="signup-name" label="Username" autoComplete="username" fullWidth slotProps={{ htmlInput: { maxLength: 200, autoCapitalize: "none", spellCheck: false } }} name="username" required />
            <div>
              <TextField id="signup-password" label="Password" autoComplete="new-password" fullWidth slotProps={{ htmlInput: { maxLength: 1024, minLength: 12 } }} name="password" required type="password" />
              <Box component="p" sx={{"mt":1,"fontSize":"0.875rem","color":identityColors.muted}}>Use at least 12 characters.</Box>
            </div>
            <TextField id="signup-confirm" label="Confirm password" autoComplete="new-password" fullWidth slotProps={{ htmlInput: { maxLength: 1024, minLength: 12 } }} name="password_confirm" required type="password" />
          </BrowserForm>
          <Box component="p" sx={{"mt":3,"borderTopWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"pt":2.5,"textAlign":"center","fontSize":"0.875rem","color":identityColors.muted}}>
            Already registered?{" "}
            <Box component="a"
              sx={{"fontWeight":600,"color":identityColors.primary,"textUnderlineOffset":"4px","&:hover":{"textDecoration":"underline"}}}
              href={`/browser/login?${new URLSearchParams({ return_to: returnTo })}`}
            >
              Sign in
            </Box>
          </Box>
        </>
      ) : (
        <Box component="div" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":2}}}>
          <Box component="p" sx={{"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.warning,"backgroundColor":identityColors.warningLight,"p":2,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.warning}} role="status">
            {message}
          </Box>
          {returnTo ? (
            <Box component="a"
              sx={{"display":"inline-flex","minHeight":5.5,"alignItems":"center","fontWeight":600,"color":identityColors.primary,"textUnderlineOffset":"4px","&:hover":{"textDecoration":"underline"}}}
              href={`/browser/login?${new URLSearchParams({ return_to: returnTo })}`}
            >
              Back to sign in
            </Box>
          ) : null}
        </Box>
      )}
    </AuthShell>
  );
}
