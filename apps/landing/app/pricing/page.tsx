import { getText } from "@identity/i18n/server";
import { FeatureCard } from "@identity/ui/components/feature-card";
import { PricingCard, type PricingPlan } from "@identity/ui/components/pricing-card";
import { SectionHeading } from "@identity/ui/components/section-heading";
import { identityColors } from "@identity/ui/tokens";
import { dashboardUrl } from "@identity/ui/utils/urls";
import { Alert, Box, Button, Container, Paper, Typography } from "@mui/material";
import type { Metadata } from "next";
import { SiteChrome } from "../components/site-chrome";

export const metadata: Metadata = {
  title: "Pricing",
  description: "Compare Identity plans for OAuth/OIDC applications, organizations and workspace administration.",
};

const plans: PricingPlan[] = [
  { id: "free", name: "Free", description: "A no-cost starting tier for testing identity integrations.", audience: "For prototypes and early products", price: "$0", features: ["Draft target: up to 25,000 MAU", "OAuth/OIDC application setup", "Organization and user administration"] },
  { id: "essentials", name: "Essentials", description: "A paid tier proposal for production deployments.", audience: "For growing products", featured: true, price: "$35", features: ["Draft target: up to 500 MAU", "OAuth/OIDC application setup", "Organization and user administration"] },
  { id: "professional", name: "Professional", description: "A higher support and security tier proposal.", audience: "For established products", price: "$240", features: ["Draft target: up to 500 MAU", "OAuth/OIDC application setup", "Organization and user administration"] },
  { id: "enterprise", name: "Enterprise", description: "A tailored package proposal for larger deployments.", audience: "For larger organizations", price: "Custom", features: ["Custom MAU and organization targets", "OAuth/OIDC application setup", "Workspace administration"] },
];

const capabilities = [
  ["OAuth applications", "Register public or confidential apps, exact redirects, scopes, disable/delete, and rotate one-time client secrets."],
  ["Sign-in and security", "Manage password policy, session lifetime, account lockout, MFA/passkeys, and login methods."],
  ["Organizations and roles", "Build tenant-isolated organization trees and grant scoped team roles."],
  ["User operations", "Manage workspace users and identity access through the authorized administration console."],
  ["Branding and activity", "Set workspace/application/organization sign-in branding and review tenant-scoped audit activity."],
  ["Environments", "Group Development, Stage, UAT, and Production sign-in configurations under one project workspace."],
] as const;

export default async function PricingPage() {
  const tx = await getText();
  return (
    <SiteChrome>
      <Box component="main" sx={{ bgcolor: "background.default" }}>
        <Container maxWidth="xl" sx={{ pt: { xs: 6, md: 9 }, pb: 9 }}>
          <Box sx={{ maxWidth: 770, mx: "auto", textAlign: "center" }}>
            <Typography variant="overline" color="secondary.dark">{tx("Plans for your product")}</Typography>
            <Typography component="h1" variant="h1" sx={{ mt: 1.5, fontSize: { xs: "2.6rem", md: "3.5rem" } }}>{tx("Plans for your product.")}</Typography>
            <Typography color="text.secondary" sx={{ mt: 2, fontSize: "1.12rem" }}>
              {tx("Compare the proposed USD tiers, create a verified workspace, and manage your identity setup from one dashboard.")}
            </Typography>
          </Box>

          <Alert role="note" severity="warning" variant="outlined" sx={{ maxWidth: 900, mx: "auto", mt: 4, bgcolor: identityColors.warningLight, "& .MuiAlert-message": { lineHeight: 1.7 } }}>
            <strong>{tx("Checkout setup is incomplete:")}</strong>{" "}
            {tx("the prices and MAU values shown are proposed package details, not yet published offers or enforced limits. Paddle checkout and signed payment activation are implemented behind server configuration, but no Paddle catalog IDs or credentials are configured, so no payment is taken yet. Selecting a tier starts workspace signup; purchase can be started from the signed-in dashboard after Paddle sandbox setup.")}
          </Alert>

          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(2,minmax(0,1fr))", xl: "repeat(4,minmax(0,1fr))" }, gap: 2, alignItems: "stretch", mt: 5 }}>
            {plans.map((plan) => (
              <PricingCard
                key={plan.id}
                featuredLabel={tx("Popular choice")}
                plan={{
                  ...plan,
                  name: tx(plan.name),
                  audience: tx(plan.audience),
                  description: tx(plan.description),
                  period: plan.id === "enterprise" ? undefined : tx("/ month USD"),
                  note: tx("Proposed price · not billable yet"),
                  features: plan.features.map((feature) => tx(feature)),
                }}
                ctaHref={dashboardUrl(`/signup/owner?plan=${plan.id}`)}
                ctaLabel={<>{tx("Select ")}{tx(plan.name)}</>}
              />
            ))}
          </Box>

          <Paper variant="outlined" component="section" aria-labelledby="current-capabilities" sx={{ mt: 8, p: { xs: 2.5, md: 4 }, borderRadius: 3 }}>
            <SectionHeading id="current-capabilities" eyebrow={tx("Available across workspaces today")} title={tx("What the dashboard can manage")} />
            <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(2,minmax(0,1fr))", lg: "repeat(3,minmax(0,1fr))" }, gap: 1.5, mt: 3 }}>
              {capabilities.map(([title, detail]) => (
                <FeatureCard key={title} title={tx(title)}>{tx(detail)}</FeatureCard>
              ))}
            </Box>
            <Alert severity="info" sx={{ mt: 3 }}>
              {tx("Access tokens are issued through OAuth/OIDC authorization-code + PKCE after user authentication; a plan purchase does not create a token. A confidential client secret is shown once when its application is created or rotated; keep it on your server. Machine-to-machine client-credentials tokens are not enabled yet.")}
            </Alert>
          </Paper>

          <Box sx={{ display: "flex", justifyContent: "center", gap: 1, flexWrap: "wrap", mt: 4 }}>
            <Typography color="text.secondary" sx={{ alignSelf: "center" }}>{tx("Already subscribed?")}</Typography>
            <Button href={dashboardUrl("/buyer-login")} variant="text">{tx("Sign in to your workspace")}</Button>
            <Typography color="text.secondary" sx={{ alignSelf: "center" }} aria-hidden="true">{tx("·")}</Typography>
            <Button href={dashboardUrl("/tenant-setup")} variant="text">{tx("Operator setup")}</Button>
          </Box>
        </Container>
      </Box>
    </SiteChrome>
  );
}
