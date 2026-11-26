import { useText } from "@identity/i18n/text";
import { LanguageSwitcher } from "@identity/ui/components/language-switcher";
import { SiteFooter } from "@identity/ui/components/site-footer";
import { SiteHeader } from "@identity/ui/components/site-header";
import { identityColors } from "@identity/ui/tokens";
import { dashboardUrl } from "@identity/ui/utils/urls";
import ArrowForwardRounded from "@mui/icons-material/ArrowForwardRounded";
import AppsRounded from "@mui/icons-material/AppsRounded";
import GroupsRounded from "@mui/icons-material/GroupsRounded";
import ShieldRounded from "@mui/icons-material/ShieldRounded";
import { Box, Button, Chip, Container, Stack, Typography } from "@mui/material";
import Link from "next/link";
import { useLocale } from "next-intl";
import { HeroProductWindow, ProofMetricsRow, ProtocolMarquee } from "./components/landing-moments";

const capabilities = [
  {
    icon: <AppsRounded fontSize="small" />,
    eyebrow: "APPLICATIONS & OAUTH",
    title: "OAuth 2.0, OIDC, and workload auth",
    description:
      "Register public SPAs and confidential services with PKCE S256, PAR, DPoP, private_key_jwt, SPIFFE JWT-SVIDs, Kubernetes ServiceAccounts, and secret rotation.",
    points: ["Authorization Code + PKCE S256", "DPoP, PAR, CIBA & Device Grant", "Client policies & client types"],
    href: "/docs",
    action: "Read protocol docs",
  },
  {
    icon: <GroupsRounded fontSize="small" />,
    eyebrow: "N-LEVEL ORGANIZATIONS",
    title: "Unlimited-depth org hierarchies",
    description:
      "Model enterprise customers as nested organization trees with local or subtree role scope, composite roles, outranking rules, and fine-grained admin permissions.",
    points: ["Arbitrary depth org trees", "Local & subtree role inheritance", "Fine-grained admin policies"],
    href: "/pricing",
    action: "View workspace plans",
  },
  {
    icon: <ShieldRounded fontSize="small" />,
    eyebrow: "SECURITY & FEDERATION",
    title: "Passkeys, SAML 2.0, SCIM, and audit",
    description:
      "Enforce WebAuthn passkeys, TOTP step-up, SAML SP/IdP with xmlsec1 verification, OIDC brokering without email auto-link, SCIM 2.0, and append-only audit logs.",
    points: ["Passkeys + conditional UI + TOTP", "SAML 2.0 & OIDC brokering", "Tamper-resistant audit trail"],
    href: "/docs",
    action: "Inspect security model",
  },
];

const setupSteps = [
  {
    number: "01",
    title: "Create a workspace",
    detail: "Sign up with your work email, pick a plan, and initialize your isolated tenant realm.",
  },
  {
    number: "02",
    title: "Register an application",
    detail: "Choose SPA, Web App, or M2M client type with exact redirect URIs and scoped permissions.",
  },
  {
    number: "03",
    title: "Connect via OIDC or SAML",
    detail: "Point any standard OIDC or SAML 2.0 library at your realm discovery URL and JWKS.",
  },
  {
    number: "04",
    title: "Delegate organization access",
    detail: "Build nested customer org trees, invite members, assign roles, and stream audit events.",
  },
];

const environments = [
  { short: "DEV", name: "Development", detail: "Build and test OAuth flows locally" },
  { short: "STG", name: "Stage", detail: "Validate themes, SAML, and SCIM sync" },
  { short: "UAT", name: "UAT", detail: "Review policies and org trees with QA" },
  { short: "PROD", name: "Production", detail: "Serve stateless HA traffic on PostgreSQL" },
];

export default function LandingPage() {
  const tx = useText();
  const locale = useLocale();

  return (
    <Box sx={{ minHeight: "100vh", display: "flex", flexDirection: "column", bgcolor: "background.default" }}>
      <SiteHeader
        dark
        brandLabel="Authrix"
        nav={[
          { label: tx("Capabilities"), href: "#capabilities" },
          { label: tx("Architecture"), href: "#architecture" },
          { label: tx("Pricing"), href: "/pricing" },
          { label: tx("Docs"), href: "/docs" },
        ]}
        languageControl={<LanguageSwitcher locale={locale} />}
        actions={
          <>
            <Button
              component="a"
              href={dashboardUrl("/login")}
              color="inherit"
              sx={{
                color: identityColors.onDarkMuted,
                "&:hover": { color: identityColors.onDark, bgcolor: identityColors.onDarkHover },
              }}
            >
              {tx("Sign in")}
            </Button>
            <Button
              component="a"
              href={dashboardUrl("/signup/owner")}
              variant="contained"
              color="primary"
              sx={{ px: 2 }}
            >
              {tx("Start workspace")}
            </Button>
          </>
        }
      />

      <Box component="main" sx={{ flex: 1 }}>
        {/* Screen 1: Centred Hero over live product window */}
        <Box
          component="section"
          sx={{
            background: identityColors.heroGradient,
            color: identityColors.onDark,
            pt: { xs: 7, md: 10 },
            pb: 0,
            borderBottom: `1px solid ${identityColors.borderOnDark}`,
            overflow: "hidden",
          }}
        >
          <Container maxWidth="lg">
            <Stack
              className="ts-enter"
              spacing={2.5}
              sx={{ alignItems: "center", textAlign: "center", maxWidth: 820, mx: "auto" }}
            >
              <Chip
                label={tx("Rust Identity Engine · OAuth 2.0 · OIDC · SAML 2.0 · SCIM 2.0")}
                size="small"
                sx={{
                  bgcolor: "rgba(90,185,252,0.12)",
                  color: identityColors.secondary,
                  border: `1px solid ${identityColors.heroBorder}`,
                  fontFamily: "var(--font-mono), monospace",
                  fontSize: "0.75rem",
                  height: 30,
                  px: 0.75,
                }}
              />
              <Typography component="h1" variant="h1" sx={{ color: identityColors.onDark, maxWidth: "16ch" }}>
                {tx("Identity and access for multi-tenant software")}
              </Typography>
              <Typography
                variant="body1"
                sx={{
                  color: identityColors.onDarkMuted,
                  fontSize: { xs: "1.02rem", md: "1.15rem" },
                  maxWidth: "54ch",
                }}
              >
                {tx(
                  "PostgreSQL-backed OIDC, SAML 2.0, passkeys, and unlimited-depth customer organizations in one stateless Rust binary.",
                )}
              </Typography>
              <Stack
                direction={{ xs: "column", sm: "row" }}
                spacing={1.5}
                sx={{ pt: 1, width: { xs: "100%", sm: "auto" } }}
              >
                <Button
                  component="a"
                  href={dashboardUrl("/signup/owner")}
                  variant="contained"
                  size="large"
                  endIcon={<ArrowForwardRounded />}
                  sx={{ px: 3, minHeight: 46 }}
                >
                  {tx("Start a workspace")}
                </Button>
                <Button
                  component={Link}
                  href="/docs"
                  variant="outlined"
                  size="large"
                  sx={{
                    px: 3,
                    minHeight: 46,
                    color: identityColors.onDark,
                    borderColor: identityColors.onDarkBorder,
                    "&:hover": {
                      borderColor: identityColors.secondary,
                      bgcolor: identityColors.onDarkHover,
                    },
                  }}
                >
                  {tx("Read the docs")}
                </Button>
              </Stack>
            </Stack>

            <Box className="ts-enter-delay" sx={{ mt: { xs: 5, md: 6 } }}>
              <HeroProductWindow />
            </Box>
          </Container>
        </Box>

        {/* Screen 2: Dealt Moment 1 (Protocol Marquee) + 3-Lane Architecture Diagram */}
        <Box
          id="architecture"
          component="section"
          sx={{ py: { xs: 8, md: 11 }, bgcolor: "background.paper", borderBottom: 1, borderColor: "divider" }}
        >
          <Container maxWidth="lg">
            <ProtocolMarquee />

            <Box sx={{ mt: 7 }}>
              <Typography variant="overline" color="primary.main">
                {tx("ARCHITECTURE")}
              </Typography>
              <Typography component="h2" variant="h2" sx={{ mt: 0.75, maxWidth: 680 }}>
                {tx("One engine from sign-in to audit")}
              </Typography>
              <Typography color="text.secondary" sx={{ mt: 1.5, maxWidth: 660 }}>
                {tx(
                  "Every browser session, OAuth client, federated IdP, and SCIM sync passes through one deny-by-default Rust boundary backed by PostgreSQL.",
                )}
              </Typography>

              {/* 3-lane architecture diagram */}
              <Box
                sx={{
                  mt: 4,
                  p: { xs: 2.5, md: 4 },
                  borderRadius: 3,
                  border: `1px solid ${identityColors.border}`,
                  bgcolor: identityColors.background,
                  display: "grid",
                  gap: 3,
                  gridTemplateColumns: { xs: "1fr", md: "1fr 1.15fr 1fr" },
                  alignItems: "center",
                }}
              >
                <Stack spacing={1.5}>
                  <Typography variant="overline" color="text.secondary">
                    {tx("1 · Inputs")}
                  </Typography>
                  {["Browser & Passkeys", "OAuth / M2M / SPIFFE", "SAML & OIDC Brokers"].map((src) => (
                    <Box
                      key={src}
                      sx={{
                        p: 1.75,
                        borderRadius: 2,
                        border: `1px solid ${identityColors.border}`,
                        bgcolor: identityColors.paper,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                      }}
                    >
                      <Typography variant="body2" sx={{ fontWeight: 550 }}>
                        {src}
                      </Typography>
                      <Box
                        className="ts-pulse-dot"
                        sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: identityColors.primary }}
                      />
                    </Box>
                  ))}
                </Stack>

                <Box
                  sx={{
                    p: 3,
                    borderRadius: 2.5,
                    bgcolor: identityColors.forest,
                    color: identityColors.onDark,
                    border: `1px solid ${identityColors.borderOnDark}`,
                  }}
                >
                  <Typography variant="overline" sx={{ color: identityColors.secondary }}>
                    {tx("2 · Authrix Rust Core")}
                  </Typography>
                  <Typography variant="h4" sx={{ mt: 1, color: identityColors.onDark }}>
                    {tx("Policy, Crypto & Org Graph")}
                  </Typography>
                  <Stack spacing={1} sx={{ mt: 2 }}>
                    {[
                      "PKCE S256 · DPoP · PAR · RS256 JWKS",
                      "N-Level Org RBAC & Fine-Grained Authz",
                      "Sandboxed WASM Action Runner",
                      "PostgreSQL 17 Stateless Persistence",
                    ].map((line) => (
                      <Typography
                        key={line}
                        sx={{
                          fontFamily: "var(--font-mono), monospace",
                          fontSize: "0.78rem",
                          color: identityColors.onDarkMuted,
                        }}
                      >
                        • {line}
                      </Typography>
                    ))}
                  </Stack>
                </Box>

                <Stack spacing={1.5}>
                  <Typography variant="overline" color="text.secondary">
                    {tx("3 · Outputs")}
                  </Typography>
                  {["Signed ID & Access Tokens", "SCIM 2.0 & Webhook Streams", "Append-Only Audit Trail"].map(
                    (out) => (
                      <Box
                        key={out}
                        sx={{
                          p: 1.75,
                          borderRadius: 2,
                          border: `1px solid ${identityColors.border}`,
                          bgcolor: identityColors.paper,
                          display: "flex",
                          alignItems: "center",
                          gap: 1.25,
                        }}
                      >
                        <Box
                          sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: identityColors.success }}
                        />
                        <Typography variant="body2" sx={{ fontWeight: 550 }}>
                          {out}
                        </Typography>
                      </Box>
                    ),
                  )}
                </Stack>
              </Box>
            </Box>
          </Container>
        </Box>

        {/* Screen 3: Core Capabilities (surface-pairs) */}
        <Box
          id="capabilities"
          component="section"
          sx={{ py: { xs: 8, md: 11 }, bgcolor: "background.default", borderBottom: 1, borderColor: "divider" }}
        >
          <Container maxWidth="lg">
            <Typography variant="overline" color="primary.main">
              {tx("CAPABILITIES")}
            </Typography>
            <Typography component="h2" variant="h2" sx={{ mt: 0.75, maxWidth: 640 }}>
              {tx("Built for real enterprise identity boundaries")}
            </Typography>
            <Box
              sx={{
                mt: 4,
                display: "grid",
                gap: 3,
                gridTemplateColumns: { xs: "1fr", md: "repeat(3, 1fr)" },
              }}
            >
              {capabilities.map((cap) => (
                <Box
                  key={cap.eyebrow}
                  className="ts-card-lift"
                  sx={{
                    p: 3.5,
                    borderRadius: 2.5,
                    border: `1px solid ${identityColors.border}`,
                    bgcolor: identityColors.paper,
                    display: "flex",
                    flexDirection: "column",
                  }}
                >
                  <Box
                    aria-hidden="true"
                    sx={{
                      width: 40,
                      height: 40,
                      borderRadius: 2,
                      bgcolor: identityColors.primaryLight,
                      color: identityColors.primary,
                      display: "grid",
                      placeItems: "center",
                      mb: 2,
                    }}
                  >
                    {cap.icon}
                  </Box>
                  <Typography variant="overline" color="text.secondary">
                    {tx(cap.eyebrow)}
                  </Typography>
                  <Typography component="h3" variant="h3" sx={{ mt: 0.75 }}>
                    {tx(cap.title)}
                  </Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 1.25 }}>
                    {tx(cap.description)}
                  </Typography>
                  <Stack spacing={0.75} sx={{ mt: 2.5, mb: 3 }}>
                    {cap.points.map((pt) => (
                      <Typography
                        key={pt}
                        variant="body2"
                        sx={{
                          fontFamily: "var(--font-mono), monospace",
                          fontSize: "0.78rem",
                          color: identityColors.ink,
                        }}
                      >
                        — {tx(pt)}
                      </Typography>
                    ))}
                  </Stack>
                  <Box sx={{ mt: "auto" }}>
                    <Button
                      component={Link}
                      href={cap.href}
                      variant="text"
                      endIcon={<ArrowForwardRounded fontSize="small" />}
                      sx={{ px: 0, "&:hover": { bgcolor: "transparent" } }}
                    >
                      {tx(cap.action)}
                    </Button>
                  </Box>
                </Box>
              ))}
            </Box>
          </Container>
        </Box>

        {/* Screen 4: Proof Metrics + 4-Step Integration + Environments */}
        <Box
          component="section"
          sx={{ py: { xs: 8, md: 11 }, bgcolor: "background.paper", borderBottom: 1, borderColor: "divider" }}
        >
          <Container maxWidth="lg">
            <ProofMetricsRow />

            <Box sx={{ mt: 8 }}>
              <Typography variant="overline" color="primary.main">
                {tx("INTEGRATION")}
              </Typography>
              <Typography component="h2" variant="h2" sx={{ mt: 0.75 }}>
                {tx("Four steps from zero to production realms")}
              </Typography>
              <Box
                sx={{
                  mt: 4,
                  display: "grid",
                  gap: 2.5,
                  gridTemplateColumns: { xs: "1fr", sm: "repeat(2, 1fr)", md: "repeat(4, 1fr)" },
                }}
              >
                {setupSteps.map((step) => (
                  <Box
                    key={step.number}
                    sx={{
                      p: 3,
                      borderRadius: 2.5,
                      border: `1px solid ${identityColors.border}`,
                      bgcolor: identityColors.background,
                    }}
                  >
                    <Typography
                      sx={{
                        fontFamily: "var(--font-mono), monospace",
                        fontSize: "0.82rem",
                        fontWeight: 600,
                        color: identityColors.primary,
                      }}
                    >
                      {step.number}
                    </Typography>
                    <Typography component="h3" variant="h4" sx={{ mt: 1 }}>
                      {tx(step.title)}
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
                      {tx(step.detail)}
                    </Typography>
                  </Box>
                ))}
              </Box>
            </Box>

            <Box sx={{ mt: 6 }}>
              <Box
                sx={{
                  p: 3,
                  borderRadius: 2.5,
                  border: `1px solid ${identityColors.border}`,
                  bgcolor: identityColors.background,
                  display: "grid",
                  gap: 2,
                  gridTemplateColumns: { xs: "1fr", sm: "repeat(2, 1fr)", md: "repeat(4, 1fr)" },
                }}
              >
                {environments.map((env) => (
                  <Box key={env.short}>
                    <Chip
                      size="small"
                      label={env.short}
                      sx={{
                        bgcolor: identityColors.primaryLight,
                        color: identityColors.primaryDark,
                        fontFamily: "var(--font-mono), monospace",
                        fontSize: "0.72rem",
                      }}
                    />
                    <Typography variant="subtitle1" sx={{ mt: 1 }}>
                      {tx(env.name)}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {tx(env.detail)}
                    </Typography>
                  </Box>
                ))}
              </Box>
            </Box>
          </Container>
        </Box>

        {/* Screen 5: Closing Band (close-word) */}
        <Box
          component="section"
          sx={{
            background: identityColors.ctaGradient,
            color: identityColors.onDark,
            py: { xs: 9, md: 12 },
          }}
        >
          <Container maxWidth="lg">
            <Stack
              spacing={2.5}
              sx={{ alignItems: "center", textAlign: "center", maxWidth: 720, mx: "auto" }}
            >
              <Typography component="h2" variant="h2" sx={{ color: identityColors.onDark }}>
                {tx("Ship enterprise identity without building an auth team")}
              </Typography>
              <Typography sx={{ color: identityColors.onDarkMuted, maxWidth: "52ch" }}>
                {tx(
                  "Create a tenant workspace, register your first OAuth application, and verify your OIDC and organization flows in minutes.",
                )}
              </Typography>
              <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ pt: 1 }}>
                <Button
                  component="a"
                  href={dashboardUrl("/signup/owner")}
                  variant="contained"
                  size="large"
                  endIcon={<ArrowForwardRounded />}
                  sx={{ px: 3.5, minHeight: 46 }}
                >
                  {tx("Create a workspace")}
                </Button>
                <Button
                  component={Link}
                  href="/pricing"
                  variant="outlined"
                  size="large"
                  sx={{
                    px: 3,
                    minHeight: 46,
                    color: identityColors.onDark,
                    borderColor: identityColors.onDarkBorder,
                    "&:hover": {
                      borderColor: identityColors.secondary,
                      bgcolor: identityColors.onDarkHover,
                    },
                  }}
                >
                  {tx("Compare plans")}
                </Button>
              </Stack>
            </Stack>
          </Container>
        </Box>
      </Box>

      <SiteFooter
        note={tx(
          "Authrix — Rust identity server with OAuth 2.0, OpenID Connect, SAML 2.0, SCIM 2.0, passkeys, and unlimited-depth organizations.",
        )}
        groups={[
          {
            title: tx("Product"),
            links: [
              { label: tx("Capabilities"), href: "#capabilities" },
              { label: tx("Architecture"), href: "#architecture" },
              { label: tx("Pricing"), href: "/pricing" },
            ],
          },
          {
            title: tx("Developers"),
            links: [
              { label: tx("Documentation"), href: "/docs" },
              { label: tx("Console sign in"), href: dashboardUrl("/login") },
              { label: tx("Create workspace"), href: dashboardUrl("/signup/owner") },
            ],
          },
        ]}
      />
    </Box>
  );
}
