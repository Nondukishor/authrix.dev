import { Alert, Box, Button, Container, Paper, Typography } from "@mui/material";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Email verified" };

type Props = {
  searchParams: Promise<{
    mode?: string | string[];
    return_to?: string | string[];
  }>;
};

export default async function EmailVerifiedPage({ searchParams }: Props) {
  const query = await searchParams;
  const buyerMode = query.mode !== "browser";
  const returnTo = typeof query.return_to === "string" ? query.return_to : "";
  const loginHref = buyerMode
    ? "/buyer-login"
    : `/browser/login?${new URLSearchParams({ return_to: returnTo })}`;

  return (
    <Box component="main" sx={{ minHeight: "100vh", bgcolor: "background.default", display: "grid", placeItems: "center", p: 2 }}>
      <Container maxWidth="sm">
        <Paper variant="outlined" sx={{ borderRadius: 3, p: { xs: 3, sm: 5 }, boxShadow: "0 14px 42px rgba(22,38,58,.07)" }}>
          <Typography variant="overline" color="secondary.dark">ACCOUNT VERIFICATION</Typography>
          <Typography component="h1" variant="h3" sx={{ mt: 1.5 }}>Email verified</Typography>
          <Alert severity="success" role="status" sx={{ mt: 2.5 }}>
            Your email address is verified. {buyerMode ? "You can now sign in to your workspace." : "You can now sign in to your account."}
          </Alert>
          <Button href={loginHref} variant="contained" fullWidth sx={{ mt: 3 }}>
            {buyerMode ? "Log in to your workspace" : "Continue to sign in"}
          </Button>
        </Paper>
      </Container>
    </Box>
  );
}
