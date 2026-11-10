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
  description:
    "Compare Identity plans for OAuth/OIDC applications, organizations and workspace administration.",
};

const plans: PricingPlan[] = [
  {
    id: "free",
    name: "Free",
    description: "A no-cost starting tier for testing identity integrations.",
    audience: "For prototypes and early products",
    price: "$0",
    features: [
      "Draft target: up to 25,000 MAU",
      "OAuth/OIDC application setup",
      "Organization and user administration",
    ],
  },
  {
    id: "essentials",
    name: "Essentials",
    description: "A paid tier proposal for production deployments.",
    audience: "For growing products",
    featured: true,
    price: "$35",
    features: [
      "Draft target: up to 500 MAU",
      "OAuth/OIDC application setup",
      "Organization and user administration",
    ],
  },
  {
    id: "professional",
    name: "Professional",
    description: "A higher support and security tier proposal.",
    audience: "For established products",
    price: "$240",
    features: [
      "Draft target: up to 500 MAU",
      "OAuth/OIDC application setup",
      "Organization and user administration",
    ],
  },
  {
    id: "enterprise",
    name: "Enterprise",
    description: "A tailored package proposal for larger deployments.",
    audience: "For larger organizations",
    price: "Custom",
    features: [
      "Custom MAU and organization targets",
      "OAuth/OIDC application setup",
      "Workspace administration",
    ],
  },
];

const capabilities = [
  [
    "OAuth applications",
    "Register public or confidential apps, exact redirects, scopes, disable/delete, and rotate one-time client secrets.",
  ],
  [
    "Sign-in and security",
    "Manage password policy, session lifetime, account lockout, MFA/passkeys, and login methods.",
  ],
  ["Organizations and roles", "Build tenant-isolated organization trees and grant scoped team roles."],
  [
    "User operations",
    "Manage workspace users and identity access through the authorized administration console.",
  ],
  [
    "Branding and activity",
    "Set workspace/application/organization sign-in branding and review tenant-scoped audit activity.",
  ],
  [
    "Environments",
    "Group Development, Stage, UAT, and Production sign-in configurations under one project workspace.",
  ],
] as const;

export default async function PricingPage() {
  const tx = await getText();
  return (
    <SiteChrome>
      <Box component="main" sx={{ bgcolor: "background.default" }}>
        <Container maxWidth="xl" sx={{ pt: { xs: 3, md: 5 }, pb: 9 }}>
          <Box
            sx={{
              position: "relative",
              overflow: "hidden",
              maxWidth: 1160,
              mx: "auto",
              px: { xs: 3, sm: 5, md: 8 },
              py: { xs: 4, md: 5.5 },
              borderRadius: { xs: 3, md: 5 },
              color: identityColors.paper,
              background: identityColors.ctaGradient,
              boxShadow: identityColors.shadowPanel,
              "&::after": {
                content: '""',
                position: "absolute",
                width: { xs: 220, md: 340 },
                height: { xs: 220, md: 340 },
                right: { xs: -110, md: -90 },
                top: { xs: -135, md: -180 },
                border: `1px solid ${identityColors.borderOnDark}`,
                borderRadius: "50%",
                boxShadow: `0 0 0 36px ${identityColors.onDarkTint}, 0 0 0 72px ${identityColors.onDarkTint}`,
                pointerEvents: "none",
              },
            }}
          >
            <Box
              sx={{
                position: "relative",
                zIndex: 1,
                maxWidth: 820,
                mx: "auto",
                textAlign: "center",
              }}
            >
              <Typography
                component="h1"
                variant="h1"
                sx={{
                  color: identityColors.paper,
                  fontSize: { xs: "2.25rem", sm: "2.75rem", md: "3.25rem" },
                  textWrap: "balance",
                }}
              >
                {tx("Plans for your product.")}
              </Typography>
              <Typography
                sx={{
                  mt: 1.75,
                  maxWidth: 700,
                  mx: "auto",
                  color: identityColors.onDark,
                  fontSize: { xs: "1rem", md: "1.12rem" },
                  lineHeight: 1.7,
                }}
              >
                {tx(
                  "Compare the proposed USD tiers, create a verified workspace, and manage your identity setup from one dashboard.",
                )}
              </Typography>
            </Box>
          </Box>

          <Alert
            role="note"
            severity="warning"
            variant="outlined"
            sx={{
              maxWidth: 1080,
              mx: "auto",
              mt: 2.5,
              bgcolor: identityColors.warningLight,
              borderRadius: 2,
              "& .MuiAlert-message": { fontSize: { xs: ".875rem", md: ".9375rem" }, lineHeight: 1.65 },
            }}
          >
            <strong>{tx("Checkout setup is incomplete:")}</strong>{" "}
            {tx(
              "the prices and MAU values shown are proposed package details, not yet published offers or enforced limits. Paddle checkout and signed payment activation are implemented behind server configuration, but no Paddle catalog IDs or credentials are configured, so no payment is taken yet. Selecting a tier starts workspace signup; purchase can be started from the signed-in dashboard after Paddle sandbox setup.",
            )}
          </Alert>

          <Box
            component="section"
            aria-label={tx("Available workspace plans")}
            sx={{
              display: "grid",
              gridTemplateColumns: {
                xs: "1fr",
                sm: "repeat(2,minmax(0,1fr))",
                lg: "repeat(4,minmax(0,1fr))",
              },
              gap: { xs: 2, md: 2.5 },
              alignItems: "stretch",
              mt: 3,
            }}
          >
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
                ctaLabel={
                  <>
                    {tx("Select ")}
                    {tx(plan.name)}
                  </>
                }
              />
            ))}
          </Box>

          <Paper
            variant="outlined"
            component="section"
            aria-labelledby="current-capabilities"
            sx={{ mt: 8, p: { xs: 2.5, md: 4 }, borderRadius: 3 }}
          >
            <SectionHeading
              id="current-capabilities"
              eyebrow={tx("Available across workspaces today")}
              title={tx("What the dashboard can manage")}
            />
            <Box
              sx={{
                display: "grid",
                gridTemplateColumns: {
                  xs: "1fr",
                  sm: "repeat(2,minmax(0,1fr))",
                  lg: "repeat(3,minmax(0,1fr))",
                },
                gap: 1.5,
                mt: 3,
              }}
            >
              {capabilities.map(([title, detail]) => (
                <FeatureCard key={title} title={tx(title)}>
                  {tx(detail)}
                </FeatureCard>
              ))}
            </Box>
            <Alert severity="info" sx={{ mt: 3 }}>
              {tx(
                "Access tokens are issued through OAuth/OIDC authorization-code + PKCE after user authentication; a plan purchase does not create a token. A confidential client secret is shown once when its application is created or rotated; keep it on your server. Machine-to-machine client-credentials tokens are not enabled yet.",
              )}
            </Alert>
          </Paper>

          <Box sx={{ display: "flex", justifyContent: "center", gap: 1, flexWrap: "wrap", mt: 4 }}>
            <Typography color="text.secondary" sx={{ alignSelf: "center" }}>
              {tx("Already subscribed?")}
            </Typography>
            <Button href={dashboardUrl("/login")} variant="text">
              {tx("Sign in to your workspace")}
            </Button>
            <Typography color="text.secondary" sx={{ alignSelf: "center" }} aria-hidden="true">
              {tx("·")}
            </Typography>
            <Button href={dashboardUrl("/tenant-setup")} variant="text">
              {tx("Operator setup")}
            </Button>
          </Box>
        </Container>
      </Box>
    </SiteChrome>
  );
}
