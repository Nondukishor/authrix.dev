import { getText } from "@identity/i18n/server";
import { withOverrides } from "@identity/i18n/text";
import { identityColors } from "@identity/ui/tokens";
import { Box, TextField } from "@mui/material";
import type { Metadata } from "next";
import { AuthShell } from "@/app/components/auth-shell";
import { BrowserForm } from "@/app/components/browser-form";
import { resolveBrowserTheme } from "@/lib/browser-theme";

export const metadata: Metadata = { title: "Choose a new password" };

type Props = {
  searchParams: Promise<{ key?: string | string[]; return_to?: string | string[]; realm_id?: string | string[] }>;
};

export default async function ResetConfirmPage({ searchParams }: Props) {
  const baseText = await getText();
  const query = await searchParams;
  const key = typeof query.key === "string" ? query.key : "";
  const valid = /^[0-9a-f]{64}$/.test(key);
  const theme = await resolveBrowserTheme(query);
  const tx = withOverrides(baseText, theme.messages);

  return (
    <AuthShell
      eyebrow="ACCOUNT RECOVERY"
      title="Choose a new password"
      description="Use a unique passphrase that is at least 12 characters long."
      pageType="reset"
      layout={theme.theme_layout}
      branding={theme.branding}
      textOverrides={theme.messages}
    >
      {valid ? (
        <BrowserForm
          action="/browser/reset-password/confirm"
          sx={{ "& > :not([hidden]) ~ :not([hidden])": { marginTop: 2.5 } }}
          submitLabel={tx("Set password")}
          messages={theme.messages}
        >
          <input type="hidden" name="key" value={key} />
          <TextField
            id="new-password"
            label={tx("New password")}
            autoComplete="new-password"
            fullWidth
            slotProps={{ htmlInput: { maxLength: 1024, minLength: 12 } }}
            name="password"
            required
            type="password"
          />
          <TextField
            id="confirm-password"
            label={tx("Confirm password")}
            autoComplete="new-password"
            fullWidth
            slotProps={{ htmlInput: { maxLength: 1024, minLength: 12 } }}
            name="password_confirm"
            required
            type="password"
          />
        </BrowserForm>
      ) : (
        <Box component="div" sx={{ "& > :not([hidden]) ~ :not([hidden])": { marginTop: 2 } }}>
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
            {tx("This reset link is invalid or has expired.")}
          </Box>
          <Box
            component="a"
            sx={{
              display: "inline-flex",
              minHeight: 5.5,
              alignItems: "center",
              fontWeight: 600,
              color: "var(--login-primary)",
              textUnderlineOffset: "4px",
              "&:hover": { textDecoration: "underline" },
            }}
            href="/browser/login"
          >
            {tx("Return to sign in")}
          </Box>
        </Box>
      )}
    </AuthShell>
  );
}
