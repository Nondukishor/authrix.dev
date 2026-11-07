import { identityColors } from "../../design-tokens";
import { Box } from "@mui/material";
import type { Metadata } from "next";
import { AuthShell } from "@/app/components/auth-shell";
import { BrowserForm } from "@/app/components/browser-form";

export const metadata: Metadata = { title: "Verify email" };

type Props = {
  searchParams: Promise<{ key?: string | string[] }>;
};

export default async function VerifyEmailPage({ searchParams }: Props) {
  const query = await searchParams;
  const key = typeof query.key === "string" ? query.key : "";
  const valid = /^[0-9a-f]{64}$/.test(key);

  return (
    <AuthShell
      eyebrow="ACCOUNT VERIFICATION"
      title="Confirm your email"
      description="Confirm that you control the email address linked to your identity account."
    >
      {valid ? (
        <BrowserForm action="/browser/verify-email" submitLabel="Verify email">
          <input type="hidden" name="key" value={key} />
          <Box component="p" sx={{"fontSize":"1rem","lineHeight":"1.75rem","color":identityColors.muted}}>
            This verification link can be used once. If it has expired, request a new one from your
            account page.
          </Box>
        </BrowserForm>
      ) : (
        <Box component="p" sx={{"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.error,"backgroundColor":identityColors.errorLight,"p":2,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.error}} role="alert">
          This verification link is invalid or has expired.
        </Box>
      )}
    </AuthShell>
  );
}
