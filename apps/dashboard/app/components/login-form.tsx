"use client";

import { useText, withOverrides } from "@identity/i18n/text";


import { identityColors } from "@identity/ui/tokens";


import { Button, Box, TextField } from "@mui/material";
import Script from "next/script";
import type { LoginConfig } from "@/lib/identity-api";
import { BrowserForm } from "./browser-form";
import { PasswordField } from "./password-field";

export function LoginForm({
  returnTo,
  config,
}: {
  returnTo: string;
  config: LoginConfig;
}) {
  const tx = withOverrides(useText(), config.messages);

  return (
    <>
      <BrowserForm action="/browser/login" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":2.5}}} submitLabel={tx("Sign in")} messages={config.messages}>
        <input type="hidden" name="return_to" value={returnTo} />
        <TextField id="login-username" label={tx("Username")} name="username" required fullWidth autoComplete="username" slotProps={{ htmlInput: { maxLength: 200, autoCapitalize: "none", spellCheck: false } }} />
        <div>
          <Box component="div" sx={{"mb":1,"display":"flex","alignItems":"center","justifyContent":"space-between","gap":2}}>
            <Box component="label" sx={{"display":"block","fontSize":"0.875rem","fontWeight":500,"color":identityColors.ink}} htmlFor="login-password">
              {tx("Password")}</Box>
            {config.password_reset_allowed ? (
              <Box component="a"
                sx={{"borderRadius":"4px","fontSize":"0.875rem","fontWeight":500,"color":identityColors.primary,"textUnderlineOffset":"4px","&:hover":{"textDecoration":"underline"}}}
                href={`/browser/reset-password?${new URLSearchParams({ return_to: returnTo })}`}
              >
                {tx("Forgot password?")}</Box>
            ) : null}
          </Box>
          <PasswordField autoComplete="current-password" id="login-password" label={tx("Password")} name="password" required fullWidth />
        </div>
      </BrowserForm>

      <Box component="div" sx={{"my":3.5,"display":"flex","alignItems":"center","gap":2}} aria-hidden="true">
        <Box component="span" sx={{"height":"1px","flex":"1 1 0%","backgroundColor":identityColors.border}} />
        <Box component="span" sx={{"fontSize":"0.75rem","fontWeight":500,"textTransform":"uppercase","letterSpacing":"0.16em","color":identityColors.muted}}>{tx("Or")}</Box>
        <Box component="span" sx={{"height":"1px","flex":"1 1 0%","backgroundColor":identityColors.border}} />
      </Box>

      <div id="passkey-config" data-tenant-id={config.tenant_id} data-return-to={returnTo} hidden />
      <section aria-labelledby="passkey-title">
        <Box component="h3" sx={{"fontSize":"1rem","fontWeight":600,"color":identityColors.ink}} id="passkey-title">
          {tx("Sign in with a passkey")}</Box>
        <TextField id="pk-user" label={tx("Username for passkey")} autoComplete="username webauthn" fullWidth slotProps={{ htmlInput: { maxLength: 200, autoCapitalize: "none", spellCheck: false } }} sx={{ mt: 2 }} />
        <Button 
           sx={{ "mt":2, "display":"inline-flex", "width":"100%" }}
          id="pk-signin"
          type="button"
         variant="text">
          {tx("Use passkey")}</Button>
        <Box component="p" sx={{"mt":1.5,"fontSize":"0.875rem","color":identityColors.error}} id="pk-message" role="alert" />
      </section>
      <Script src="/browser/passkey.js" strategy="afterInteractive" />

      {config.passwordless_email ? (
        <Button
          component="a"
          href={`/browser/passwordless?${new URLSearchParams({ return_to: returnTo })}`}
          sx={{ mt: 2, display: "inline-flex", width: "100%" }}
          variant="text"
        >
          {tx("Email me a sign-in code")}
        </Button>
      ) : null}

      {config.signup_enabled ? (
        <Box component="p" sx={{"mt":3.5,"borderTopWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"pt":3,"textAlign":"center","fontSize":"0.875rem","color":identityColors.muted}}>
          {tx("New to your organization?")}{tx(" ")}
          <Box component="a"
            sx={{"fontWeight":600,"color":identityColors.primary,"textUnderlineOffset":"4px","&:hover":{"textDecoration":"underline"}}}
            href={`/browser/signup?${new URLSearchParams({ return_to: returnTo })}`}
          >
            {tx("Create an account")}</Box>
        </Box>
      ) : null}
    </>
  );
}
