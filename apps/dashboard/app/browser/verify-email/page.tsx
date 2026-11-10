import { getText } from "@identity/i18n/server";
import { identityColors } from "@identity/ui/tokens";
import { Box } from "@mui/material";
import type { Metadata } from "next";
import { AuthShell } from "@/app/components/auth-shell";
import { BrowserForm } from "@/app/components/browser-form";

export const metadata: Metadata = { title: "Verify email" };

type Props = {
  searchParams: Promise<{ key?: string | string[] }>;
};

export default async function VerifyEmailPage({ searchParams }: Props) {
  const tx = await getText();

  const query = await searchParams;
  const key = typeof query.key === "string" ? query.key : "";
  const valid = /^[0-9a-f]{64}$/.test(key);

  return (
    <AuthShell
      eyebrow={tx("ACCOUNT VERIFICATION")}
      title={tx("Confirm your email")}
      description={tx("Confirm that you control the email address linked to your identity account.")}
    >
      {valid ? (
        <BrowserForm action="/browser/verify-email" submitLabel={tx("Verify email")}>
          <input type="hidden" name="key" value={key} />
          <Box component="p" sx={{"fontSize":"1rem","lineHeight":"1.75rem","color":identityColors.muted}}>
            {tx("This verification link can be used once. If it has expired, request a new one from your account page.")}</Box>
        </BrowserForm>
      ) : (
        <Box component="p" sx={{"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.error,"backgroundColor":identityColors.errorLight,"p":2,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.error}} role="alert">
          {tx("This verification link is invalid or has expired.")}</Box>
      )}
    </AuthShell>
  );
}
