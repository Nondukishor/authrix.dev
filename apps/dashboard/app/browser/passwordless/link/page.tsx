import { getText } from "@identity/i18n/server";
import { Alert, Box, Button } from "@mui/material";
import type { Metadata } from "next";
import { AuthShell } from "@/app/components/auth-shell";

export const metadata: Metadata = { title: "Finish signing in" };

type Props = { searchParams: Promise<{ token?: string | string[] }> };

// A confirmation button, so mail scanners that fetch the link do not spend the sign-in.
export default async function PasswordlessLinkPage({ searchParams }: Props) {
  const tx = await getText();
  const { token } = await searchParams;
  const valid = typeof token === "string" && /^[0-9a-fA-F]{64}$/.test(token);
  return (
    <AuthShell
      eyebrow={tx("PASSWORDLESS SIGN-IN")}
      title="Finish signing in"
      description="Continue in the browser where you asked for this link."
    >
      {valid ? (
        <Box component="form" method="post" action="/browser/passwordless/link" sx={{ display: "grid", gap: 2.5 }}>
          <input type="hidden" name="token" value={token} />
          <Button type="submit" variant="contained" fullWidth>
            {tx("Sign in")}
          </Button>
        </Box>
      ) : (
        <Alert severity="error" role="alert">
          {tx("This code is invalid or has expired. Request a new one.")}
        </Alert>
      )}
    </AuthShell>
  );
}
