import { getText } from "@identity/i18n/server";
import { Alert, Link, TextField } from "@mui/material";
import type { Metadata } from "next";
import { AuthShell } from "@/app/components/auth-shell";
import { BrowserForm } from "@/app/components/browser-form";

export const metadata: Metadata = { title: "Sign in with email" };

type Props = { searchParams: Promise<{ return_to?: string | string[] }> };

export default async function PasswordlessStartPage({ searchParams }: Props) {
  const tx = await getText();
  const { return_to: value } = await searchParams;
  // The API validates the return target again; this only avoids rendering an unusable form.
  const returnTo = typeof value === "string" && /^\/(?![/\\])/.test(value) ? value : "";
  return (
    <AuthShell
      eyebrow={tx("PASSWORDLESS SIGN-IN")}
      title="Sign in with email"
      description="We will email you a sign-in code and link. Use them in this browser within 5 minutes."
    >
      {returnTo ? (
        <>
          <BrowserForm action="/browser/passwordless" submitLabel={tx("Email me a sign-in code")}>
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
