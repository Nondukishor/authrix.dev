"use client";
import { useText } from "@identity/i18n/text";


import { identityColors } from "@identity/ui/tokens";


import { Alert, Button, Box, TextField } from "@mui/material";
import { useState, type FormEvent } from "react";

export function OwnerSignupForm({ plan, planName }: { plan: string; planName: string }) {
  const tx = useText();

  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [verificationRealm, setVerificationRealm] = useState("");
  const [verificationEmail, setVerificationEmail] = useState("");
  const [resendNotice, setResendNotice] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice("");
    const formData = new FormData(event.currentTarget);
    if (formData.get("password") !== formData.get("password_confirm")) {
      setNotice("Passwords do not match. Check both fields and try again.");
      return;
    }
    setPending(true);
    try {
      const response = await fetch("/api-backend/v1/public/onboarding", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          plan,
          workspace_name: formData.get("workspace_name"),
          owner_name: formData.get("owner_name"),
          email: formData.get("email"),
          password: formData.get("password"),
          password_confirm: formData.get("password_confirm"),
        }),
        cache: "no-store",
      });
      if (!response.ok) {
        const detail = await response.text();
        throw new Error(detail || `Signup failed (${response.status})`);
      }
      const result: { realm_id: string } = await response.json();
      setVerificationRealm(result.realm_id);
      setVerificationEmail(String(formData.get("email") ?? "").trim());
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The identity service could not complete signup.");
    } finally {
      setPending(false);
    }
  }

  async function resendVerification() {
    setResendNotice("");
    setPending(true);
    try {
      const response = await fetch("/api-backend/v1/public/onboarding/resend", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: verificationEmail }),
        cache: "no-store",
      });
      if (!response.ok) {
        const detail = await response.text();
        throw new Error(detail || "The verification email could not be resent.");
      }
      setResendNotice("If this signup is still pending, a fresh verification link has been sent. Previous links no longer work.");
    } catch (error) {
      setResendNotice(error instanceof Error ? error.message : "The verification email could not be resent.");
    } finally {
      setPending(false);
    }
  }

  if (verificationRealm) {
    const returnTo = `/dashboard?realm=${verificationRealm}`;
    return (
      <Box component="section" aria-labelledby="verification-title" sx={{"mt":3.5,"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":{xs:2.5,sm:3},"boxShadow":"0 1px 2px 0 rgb(0 0 0 / .05)"}}>
        <Box component="p" sx={{"fontSize":"0.875rem","fontWeight":600,"textTransform":"uppercase","letterSpacing":".025em","color":identityColors.primaryDark}}>{tx("One more step")}</Box>
        <Box component="h3" sx={{"mt":1,"fontSize":"1.5rem","fontWeight":600,"color":identityColors.ink}} id="verification-title">{tx("Verify your email")}</Box>
        <Box component="p" sx={{"mt":1.5,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.muted}}>
          {tx("We sent a verification link to the address you entered. Verify it before signing in to manage your workspace.")}</Box>
        <Box sx={{ mt: 2.5, display: "flex", flexDirection: { xs: "column", sm: "row" }, gap: 1.25, alignItems: "stretch" }}>
          <Button href={`/browser/login?${new URLSearchParams({ return_to: returnTo })}`} variant="contained" sx={{ flex: 1, minHeight: 42 }}>
            {tx("Continue to sign in")}</Button>
          <Button disabled={pending} onClick={resendVerification} type="button" variant="outlined" sx={{ flex: 1, minHeight: 42 }}>
            {pending ? tx("Sending…") : tx("Resend verification link")}
          </Button>
        </Box>
        {resendNotice ? <Alert severity="success" role="status" sx={{ mt: 1.5 }}>{resendNotice}</Alert> : null}
        <Box component="p" sx={{"mt":2,"fontSize":"0.75rem","lineHeight":"1.25rem","color":identityColors.muted}}>
          {tx("No payment was taken. The selected package is saved for reference only; pricing and plan limits are not configured.")}</Box>
      </Box>
    );
  }

  return (
    <>
    <Alert severity="info" variant="outlined" role="note" sx={{ mt: 3.5 }}>
      {tx("Verify your email after signup. No payment is taken, and package prices and entitlements are not active yet.")}</Alert>
    <Box component="form" sx={{"mt":2.5,"& > :not([hidden]) ~ :not([hidden])":{"marginTop":2.5}}} onSubmit={submit}>
      {notice ? <Box component="p" sx={{"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.error,"backgroundColor":identityColors.errorLight,"px":2,"py":1.5,"fontSize":"0.875rem","color":identityColors.error}} role="alert">{notice}</Box> : null}
      <TextField id="owner-name" label={tx("Your name")} name="owner_name" autoComplete="off" placeholder={tx("e.g. Alex Morgan")} required fullWidth slotProps={{ htmlInput: { maxLength: 120 } }} />
      <TextField id="owner-email" label={tx("Work email")} name="email" type="email" autoComplete="off" placeholder={tx("you@company.example")} required fullWidth slotProps={{ htmlInput: { maxLength: 254 } }} />
      <TextField id="workspace-name" label={tx("Workspace name")} name="workspace_name" autoComplete="off" placeholder={tx("e.g. Acme")} required fullWidth slotProps={{ htmlInput: { maxLength: 100 } }} />
      <div>
        <TextField id="owner-password" label={tx("Create a password")} name="password" type="password" autoComplete="new-password" required fullWidth slotProps={{ htmlInput: { maxLength: 1024, minLength: 12 } }} />
        <Box component="p" sx={{"mt":1,"fontSize":"0.75rem","lineHeight":"1.25rem","color":identityColors.muted}}>{tx("Use at least 12 characters. You will need to verify your email before signing in.")}</Box>
      </div>
      <TextField id="owner-password-confirm" label={tx("Confirm password")} name="password_confirm" type="password" autoComplete="new-password" required fullWidth slotProps={{ htmlInput: { maxLength: 1024, minLength: 12 } }} />
      <Box component="div" sx={{"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.background,"p":2}}>
        <Box component="p" sx={{"fontSize":"0.875rem","fontWeight":500,"color":identityColors.ink}}>{tx("Selected plan")}</Box>
        <Box component="p" sx={{"mt":0.5,"fontSize":"0.875rem","color":identityColors.muted}}>{planName} {tx("· example package")}</Box>
        <input name="plan" type="hidden" value={plan} />
      </Box>
      <Button
        disabled={pending}
        type="submit"
        variant="contained"
        size="large"
        fullWidth>
        {pending ? tx("Creating workspace…") : tx("Create workspace")}
      </Button>
      <Box component="p" sx={{"textAlign":"center","fontSize":"0.75rem","lineHeight":"1.25rem","color":identityColors.muted}}>
        {tx("This creates a workspace and owner account after email verification. No payment or application is created.")}</Box>
    </Box>
    </>
  );
}
