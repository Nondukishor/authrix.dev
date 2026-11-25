import { getText } from "@identity/i18n/server";
import { withOverrides } from "@identity/i18n/text";
import { Alert, Link, TextField } from "@mui/material";
import type { Metadata } from "next";
import { AuthShell } from "@/app/components/auth-shell";
import { BrowserForm } from "@/app/components/browser-form";
import { resolveBrowserTheme, type ThemeSearchParams } from "@/lib/browser-theme";

export const metadata: Metadata = { title: "Sign in with email" };

type Props = { searchParams: Promise<ThemeSearchParams> };

export default async function PasswordlessStartPage({ searchParams }: Props) {
  const baseText = await getText();
  const query = await searchParams;
  const value = query.return_to;
  // The API validates the return target again; this only avoids rendering an unusable form.
  const returnTo = typeof value === "string" && /^\/(?![/\\])/.test(value) ? value : "";
  const theme = await resolveBrowserTheme(query);
  const tx = withOverrides(baseText, theme.messages);

  return (
    <AuthShell
      eyebrow="PASSWORDLESS SIGN-IN"
      title="Sign in with email"
      description="We will email you a sign-in code and link. Use them in this browser within 5 minutes."
      pageType="login"
      layout={theme.theme_layout}
      branding={theme.branding}
      textOverrides={theme.messages}
    >
      {returnTo ? (
        <>
          <BrowserForm
            action="/browser/passwordless"
            submitLabel={tx("Email me a sign-in code")}
            messages={theme.messages}
          >
            <input type="hidden" name="return_to" value={returnTo} />
            <TextField
              id="passwordless-email"
              name="email"
              type="email"
              label={tx("Email address")}
              required
              fullWidth
              autoComplete="email"
              slotProps={{ htmlInput: { maxLength: 254, autoCapitalize: "none", spellCheck: false } }}
            />
          </BrowserForm>
          <Link href={`/login?${new URLSearchParams({ return_to: returnTo })}`} sx={{ mt: 3, display: "inline-block" }}>
            {tx("Sign in with a password instead")}
          </Link>
        </>
      ) : (
        <Alert severity="error" role="alert">
          {tx("This sign-in link is incomplete. Start again from the application.")}
        </Alert>
      )}
    </AuthShell>
  );
}
