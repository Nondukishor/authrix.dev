import { landingUrl } from "@identity/ui/utils/urls";
import { getText } from "@identity/i18n/server";
import type { Metadata } from "next";
import { BuyerDashboard } from "@/app/components/buyer-dashboard";
import { Box, Button, Container, Paper, Typography } from "@mui/material";

export const metadata: Metadata = { title: "Workspace dashboard" };

type Props = {
  searchParams: Promise<{ realm?: string | string[]; section?: string | string[]; app?: string | string[] }>;
};

export default async function DashboardPage({ searchParams }: Props) {
  const tx = await getText();

  const query = await searchParams;
  const realm = typeof query.realm === "string" ? query.realm : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(realm)) {
    return (
      <Box component="main" sx={{ display: "grid", minHeight: "100vh", placeItems: "center", bgcolor: "background.default", px: 2.5, py: 6 }}>
        <Container maxWidth="sm">
        <Paper variant="outlined" sx={{ p: { xs: 3, sm: 4 }, borderRadius: 3, boxShadow: "0 12px 38px rgba(22,38,58,.07)" }}>
          <Typography variant="overline" color="secondary.dark">{tx("Workspace access")}</Typography>
          <Typography component="h1" variant="h2" sx={{ mt: 1.5 }}>{tx("Choose your workspace")}</Typography>
          <Typography color="text.secondary" sx={{ mt: 1.5 }}>
            {tx("Sign in to see the workspaces available to your account, or start a new workspace.")}</Typography>
          <Button variant="contained" fullWidth sx={{ mt: 3 }} href="/buyer-login">
            {tx("Sign in and choose a workspace")}</Button>
          <Button variant="outlined" fullWidth sx={{ mt: 1.5 }} href={landingUrl("/pricing")}>
            {tx("View plans")}</Button>
        </Paper>
        </Container>
      </Box>
    );
  }
  const app = typeof query.app === "string" && /^[0-9a-f-]{36}$/i.test(query.app) ? query.app : undefined;
  return <BuyerDashboard key={realm} realm={realm} requestedSection={typeof query.section === "string" ? query.section : undefined} requestedApplication={app} />;
}
