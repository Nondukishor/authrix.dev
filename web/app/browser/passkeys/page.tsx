import { identityColors } from "../../design-tokens";
import { Button, Box } from "@mui/material";
import type { Metadata } from "next";
import Script from "next/script";
import { AuthShell } from "@/app/components/auth-shell";

export const metadata: Metadata = { title: "Manage passkeys" };

export default function PasskeysPage() {
  return (
    <AuthShell
      eyebrow="SIGN-IN METHODS"
      title="Add a passkey"
      description="Use your device's screen lock or security key for phishing-resistant sign-in."
    >
      <Box component="p" sx={{"fontSize":"1rem","lineHeight":"1.75rem","color":identityColors.muted}}>
        Your passkey stays protected by your authenticator. The identity service stores only the
        public credential needed to verify future sign-ins.
      </Box>
      <Button 
         sx={{ "mt":3, "display":"inline-flex", "width":"100%" }}
        id="pk-enroll"
        type="button"
       variant="text">
        Create passkey
      </Button>
      <Box component="p" sx={{"mt":2,"fontSize":"0.875rem","color":identityColors.error}} id="pk-message" role="alert" />
      <Box component="p" sx={{"mt":3,"borderTopWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"pt":2.5,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.muted}}>
        Passkey enrollment requires an active browser session.{" "}
        <Box component="a" sx={{"fontWeight":600,"color":identityColors.primary,"textUnderlineOffset":"4px","&:hover":{"textDecoration":"underline"}}} href="/">
          Return to Identity
        </Box>
      </Box>
      <Script src="/browser/passkey.js" strategy="afterInteractive" />
    </AuthShell>
  );
}
