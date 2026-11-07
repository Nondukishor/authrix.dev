import type { Metadata } from "next";
import Link from "next/link";
import { BrandMark } from "@/app/components/brand";
import { BuyerLoginForm } from "@/app/components/buyer-login-form";
import { Box, Button, Container, Paper, Typography } from "@mui/material";

export const metadata: Metadata = { title: "Buyer sign in" };

export default function BuyerLoginPage() {
  return <Box component="main" sx={{ minHeight: "100vh", bgcolor: "background.default" }}>
    <Box component="header" sx={{ bgcolor: "background.paper", borderBottom: 1, borderColor: "divider" }}><Container maxWidth="lg"><Box sx={{ display: "flex", minHeight: 76, alignItems: "center", justifyContent: "space-between" }}>
      <Link aria-label="Identity home" href="/" style={{ display: "inline-flex", textDecoration: "none" }}><BrandMark /></Link>
      <Button href="/plans" color="inherit">View plans</Button>
    </Box></Container></Box>
    <Container maxWidth="sm" sx={{ pt: { xs: 5, sm: 9 }, pb: 8 }}>
      <Paper variant="outlined" sx={{ borderRadius: 3, p: { xs: 3, sm: 5 }, boxShadow: "0 14px 42px rgba(22,38,58,.07)" }}>
        <Typography variant="overline" color="secondary.dark">Existing workspace</Typography>
        <Typography component="h1" variant="h2" sx={{ mt: 1.5 }}>Sign in to your workspace</Typography>
        <Typography color="text.secondary" sx={{ mt: 1.5 }}>
          Use the verified work email and password you chose when creating your workspace. After sign-in, choose which workspace to open.
        </Typography>
        <BuyerLoginForm />
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 2.5, textAlign: "center" }}>
          Your workspace list is limited to the signed-in account's tenant. If you have separate accounts in different tenants, sign in with the account for the tenant you want.
        </Typography>
        <Box sx={{ mt: 3, pt: 2, borderTop: 1, borderColor: "divider", textAlign: "center" }}>
          <Typography variant="body2" color="text.secondary">Need a workspace? <Button href="/plans" size="small">Choose a plan</Button></Typography>
        </Box>
      </Paper>
    </Container>
  </Box>;
}
