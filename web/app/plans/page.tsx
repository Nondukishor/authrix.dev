import { identityColors } from "../design-tokens";
import type { Metadata } from "next";
import Link from "next/link";
import { Alert, Box, Button, Card, CardActions, CardContent, Chip, Container, Paper, Typography } from "@mui/material";
import CheckRounded from "@mui/icons-material/CheckRounded";

export const metadata: Metadata = { title: "Plans" };

const plans = [
  { id: "free", name: "Free", description: "A no-cost starting tier for testing identity integrations.", audience: "For prototypes and early products", featured: false, price: "$0", features: ["Draft target: up to 25,000 MAU", "OAuth/OIDC application setup", "Organization and user administration"] },
  { id: "essentials", name: "Essentials", description: "A paid tier proposal for production deployments.", audience: "For growing products", featured: true, price: "$35", features: ["Draft target: up to 500 MAU", "OAuth/OIDC application setup", "Organization and user administration"] },
  { id: "professional", name: "Professional", description: "A higher support and security tier proposal.", audience: "For established products", featured: false, price: "$240", features: ["Draft target: up to 500 MAU", "OAuth/OIDC application setup", "Organization and user administration"] },
  { id: "enterprise", name: "Enterprise", description: "A tailored package proposal for larger deployments.", audience: "For larger organizations", featured: false, price: "Custom", features: ["Custom MAU and organization targets", "OAuth/OIDC application setup", "Workspace administration"] },
];

const capabilities = [
  ["OAuth applications", "Register public or confidential apps, exact redirects, scopes, disable/delete, and rotate one-time client secrets."],
  ["Sign-in and security", "Manage password policy, session lifetime, account lockout, MFA/passkeys, and login methods."],
  ["Organizations and roles", "Build tenant-isolated organization trees and grant scoped team roles."],
  ["User operations", "Manage workspace users and identity access through the authorized administration console."],
  ["Branding and activity", "Set workspace/application/organization sign-in branding and review tenant-scoped audit activity."],
  ["Environments", "Group Development, Stage, UAT, and Production sign-in configurations under one project workspace."],
];

export default function PlansPage() {
  return <Box component="main" sx={{ minHeight: "100vh", bgcolor: "background.default" }}>
    <Box component="header" sx={{ bgcolor: "background.paper", borderBottom: 1, borderColor: "divider" }}><Container maxWidth="xl"><Box sx={{ display: "flex", flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 76 }}>
      <Link aria-label="Identity home" href="/" style={{ color: "inherit", textDecoration: "none" }}><Typography variant="h6" sx={{ fontWeight: 750, letterSpacing: "-.03em" }}>Identity</Typography></Link>
      <Button href="/" color="inherit">Back to overview</Button>
    </Box></Container></Box>

    <Container maxWidth="xl" sx={{ pt: { xs: 6, md: 9 }, pb: 9 }}>
      <Box sx={{ maxWidth: 770, mx: "auto", textAlign: "center" }}><Typography variant="overline" color="secondary.dark">Plans for your product</Typography><Typography component="h1" variant="h1" sx={{ mt: 1.5, fontSize: { xs: "2.6rem", md: "3.5rem" } }}>Plans for your product.</Typography><Typography color="text.secondary" sx={{ mt: 2, fontSize: "1.12rem" }}>Compare the proposed USD tiers, create a verified workspace, and manage your identity setup from one dashboard.</Typography></Box>

      <Alert role="note" severity="warning" variant="outlined" sx={{ maxWidth: 900, mx: "auto", mt: 4, bgcolor: identityColors.warningLight, "& .MuiAlert-message": { lineHeight: 1.7 } }}>
        <strong>Checkout setup is incomplete:</strong> the prices and MAU values shown are proposed package details, not yet published offers or enforced limits. Paddle checkout and signed payment activation are implemented behind server configuration, but no Paddle catalog IDs or credentials are configured, so no payment is taken yet. Selecting a tier starts workspace signup; purchase can be started from the signed-in dashboard after Paddle sandbox setup.
      </Alert>

      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(2,minmax(0,1fr))", xl: "repeat(4,minmax(0,1fr))" }, gap: 2, alignItems: "stretch", mt: 5 }}>
        {plans.map(plan => <Card key={plan.id} aria-labelledby={`${plan.id}-title`} sx={{ position: "relative", display: "flex", flexDirection: "column", overflow: "visible", borderRadius: 3, borderColor: plan.featured ? "secondary.main" : "divider", borderWidth: plan.featured ? 2 : 1, boxShadow: plan.featured ? "0 12px 34px rgba(8,122,78,.14)" : undefined, mt: plan.featured ? 1 : 0 }}>
          {plan.featured ? <Chip label="Popular choice" color="secondary" sx={{ position: "absolute", top: -15, left: 20, color: identityColors.ink }} /> : null}
          <CardContent sx={{ p: 3, flex: 1 }}>
            <Typography variant="body2" color="secondary.dark" sx={{ fontWeight: 700 }}>{plan.audience}</Typography>
            <Typography id={`${plan.id}-title`} variant="h3" sx={{ mt: 1.5, fontSize: "1.55rem" }}>{plan.name}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1, minHeight: 48 }}>{plan.description}</Typography>
            <Box sx={{ my: 2.5, pt: 2, borderTop: 1, borderColor: "divider" }}>
              <Typography variant="h3" sx={{ fontSize: "2rem" }}>{plan.price}<Box component="span" sx={{ ml: .75, color: "text.secondary", fontSize: ".82rem", fontWeight: 500 }}>{plan.id === "enterprise" ? "" : "/ month USD"}</Box></Typography>
              <Typography variant="overline" color="text.secondary">Proposed price · not billable yet</Typography>
              <Box component="ul" sx={{ display: "flex", flexDirection: "column", gap: 1.4, mt: 2, mb: 0, p: 0, listStyle: "none" }}>
                {plan.features.map(feature => <Box component="li" key={feature} sx={{ display: "flex", flexDirection: "row", gap: 1, alignItems: "flex-start" }}><CheckRounded color="success" fontSize="small" sx={{ mt: .2 }} /><Typography variant="body2">{feature}</Typography></Box>)}
              </Box>
            </Box>
          </CardContent>
          <CardActions sx={{ px: 3, pb: 3, pt: 0 }}><Button href={`/signup/owner?plan=${plan.id}`} fullWidth variant={plan.featured ? "contained" : "outlined"} color={plan.featured ? "primary" : "inherit"}>Select {plan.name}</Button></CardActions>
        </Card>)}
      </Box>

      <Paper variant="outlined" component="section" aria-labelledby="current-capabilities" sx={{ mt: 8, p: { xs: 2.5, md: 4 }, borderRadius: 3 }}>
        <Typography variant="overline" color="secondary.dark">Available across workspaces today</Typography>
        <Typography component="h2" id="current-capabilities" variant="h2" sx={{ mt: 1 }}>What the dashboard can manage</Typography>
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(2,minmax(0,1fr))", lg: "repeat(3,minmax(0,1fr))" }, gap: 1.5, mt: 3 }}>
          {capabilities.map(([title, detail]) => <Paper variant="outlined" key={title} sx={{ p: 2, borderRadius: 2, bgcolor: identityColors.surface }}><Typography variant="subtitle1">{title}</Typography><Typography variant="body2" color="text.secondary" sx={{ mt: .8 }}>{detail}</Typography></Paper>)}
        </Box>
        <Alert severity="info" sx={{ mt: 3 }}>Access tokens are issued through OAuth/OIDC authorization-code + PKCE after user authentication; a plan purchase does not create a token. A confidential client secret is shown once when its application is created or rotated; keep it on your server. Machine-to-machine client-credentials tokens are not enabled yet.</Alert>
      </Paper>

      <Box sx={{ display: "flex", flexDirection: "row", justifyContent: "center", gap: 1, flexWrap: "wrap", mt: 4 }}>
        <Typography color="text.secondary" sx={{ alignSelf: "center" }}>Already subscribed?</Typography>
        <Button href="/buyer-login" variant="text">Sign in to your workspace</Button>
        <Typography color="text.secondary" sx={{ alignSelf: "center" }} aria-hidden="true">·</Typography>
        <Button href="/tenant-setup" variant="text">Operator setup</Button>
      </Box>
    </Container>
  </Box>;
}
