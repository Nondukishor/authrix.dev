import { getText } from "@identity/i18n/server";
import { withOverrides } from "@identity/i18n/text";
import { identityColors } from "@identity/ui/tokens";
import { Box } from "@mui/material";
import type { Metadata } from "next";
import { AuthShell } from "@/app/components/auth-shell";
import { BrowserForm } from "@/app/components/browser-form";
import { resolveBrowserTheme, type ThemeSearchParams } from "@/lib/browser-theme";

export const metadata: Metadata = { title: "Verify email" };

type Props = {
  searchParams: Promise<ThemeSearchParams>;
};

export default async function VerifyEmailPage({ searchParams }: Props) {
  const baseText = await getText();
  const query = await searchParams;
  const key = typeof query.key === "string" ? query.key : "";
  const valid = /^[0-9a-f]{64}$/.test(key);
  const theme = await resolveBrowserTheme(query);
  const tx = withOverrides(baseText, theme.messages);

  return (
    <AuthShell
      eyebrow="ACCOUNT VERIFICATION"
      title="Confirm your email"
      description="Confirm that you control the email address linked to your identity account."
      pageType="info"
      layout={theme.theme_layout}
      branding={theme.branding}
      textOverrides={theme.messages}
    >
      {valid ? (
        <BrowserForm action="/browser/verify-email" submitLabel={tx("Verify email")} messages={theme.messages}>
          <input type="hidden" name="key" value={key} />
          <Box component="p" sx={{ fontSize: "1rem", lineHeight: "1.75rem", color: identityColors.muted }}>
            {tx("This verification link can be used once. If it has expired, request a new one from your account page.")}
          </Box>
        </BrowserForm>
      ) : (
        <Box
          component="p"
          sx={{
            borderRadius: "12px",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: identityColors.error,
            backgroundColor: identityColors.errorLight,
            p: 2,
            fontSize: "0.875rem",
            lineHeight: "1.5rem",
            color: identityColors.error,
          }}
          role="alert"
        >
          {tx("This verification link is invalid or has expired.")}
        </Box>
      )}
    </AuthShell>
  );
}
