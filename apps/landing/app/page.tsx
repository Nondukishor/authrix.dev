import { useText } from "@identity/i18n/text";
import { identityColors } from "@identity/ui/tokens";
import Link from "next/link";
import {
  AccountTreeRounded,
  ArrowForwardRounded,
  AppsRounded,
  CheckCircleRounded,
  CodeRounded,
  GroupsRounded,
  SecurityRounded,
  ShieldRounded,
  TuneRounded,
  VpnKeyRounded,
} from "@mui/icons-material";
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Container,
  Divider,
  Paper,
  Stack,
  Typography,
} from "@mui/material";
import { BrandMark } from "@identity/ui/components/brand-mark";
import { LanguageSwitcher } from "@identity/ui/components/language-switcher";
import { dashboardUrl } from "@identity/ui/utils/urls";
import { useLocale } from "next-intl";

const capabilities = [
  {
    icon: <AppsRounded />,
    eyebrow: "APPLICATIONS",
    title: "Connect your product to identity",
    description:
      "Register OAuth applications, manage callback URLs and scopes, and rotate confidential client credentials from one place.",
    points: ["OAuth 2.0 + OpenID Connect", "Authorization Code + PKCE", "Scoped application access"],
    href: "/pricing",
    action: "Explore application management",
  },
  {
    icon: <GroupsRounded />,
    eyebrow: "ORGANIZATIONS & ACCESS",
    title: "Give every customer the right access",
    description:
      "Organize customer users into teams and organizations. Assign roles and manage permissions through the workspace console.",
    points: [
      "Nested organization hierarchy",
      "Role and membership management",
      "Tenant-scoped administration",
    ],
    href: "/pricing",
    action: "Explore access management",
  },
  {
    icon: <ShieldRounded />,
    eyebrow: "AUTHENTICATION & SECURITY",
    title: "Shape the sign-in experience",
    description:
      "Configure sign-in policy, MFA, passkeys, session controls, branding, and audit visibility for your identity environment.",
    points: ["Password and passkey sign-in", "MFA and session controls", "Audited administrative activity"],
    href: "/pricing",
    action: "Explore security controls",
  },
];

const setupSteps = [
  {
    number: "01",
    title: "Create a workspace",
    detail: "Register with your email, choose a plan, and verify your address.",
  },
  {
    number: "02",
    title: "Configure an application",
    detail: "Set redirect URLs, choose scopes, and get your OAuth client details.",
  },
  {
    number: "03",
    title: "Connect with OIDC",
    detail: "Use an OIDC library with Authorization Code + PKCE in your application.",
  },
  {
    number: "04",
    title: "Manage access",
    detail: "Add organizations, invite users, assign roles, and review activity.",
  },
];

const environments = [
  {
    name: "Development",
    short: "DEV",
    detail: "Build and test changes",
    color: identityColors.primaryLight,
    text: identityColors.primaryDark,
  },
  {
    name: "Stage",
    short: "STG",
    detail: "Validate before release",
    color: identityColors.primaryLight,
    text: identityColors.primaryDark,
  },
  {
    name: "UAT",
    short: "UAT",
    detail: "Review with your team",
    color: identityColors.primaryLight,
    text: identityColors.warning,
  },
  {
    name: "Production",
    short: "PROD",
    detail: "Serve your live application",
    color: identityColors.successLight,
    text: identityColors.success,
  },
];

function SectionHeading({
  eyebrow,
  title,
  description,
  light = false,
}: {
  eyebrow: string;
  title: string;
  description?: string;
  light?: boolean;
}) {
  const tx = useText();

  return (
    <Box sx={{ maxWidth: 760 }}>
      <Typography variant="overline" sx={{ color: light ? identityColors.mint : "secondary.dark" }}>
        {eyebrow}
      </Typography>
      <Typography
        component="h2"
        variant="h2"
        sx={{ mt: 1.25, color: light ? "common.white" : "text.primary" }}
      >
        {tx(title)}
      </Typography>
      {description ? (
        <Typography
          variant="body1"
          sx={{ mt: 2, color: light ? identityColors.onDarkMuted : "text.secondary", maxWidth: 680 }}
        >
          {tx(description)}
        </Typography>
      ) : null}
    </Box>
  );
}

function WorkspacePreview() {
  const tx = useText();

  return (
    <Paper
      aria-label={tx("Illustrative Identity workspace dashboard preview with sample data")}
      role="img"
      sx={{
        position: "relative",
        overflow: "hidden",
        border: "1px solid rgba(255,255,255,.2)",
        borderRadius: 4,
        bgcolor: identityColors.paper,
        boxShadow: identityColors.shadowHero,
      }}
    >
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          gap: 1,
          px: 2.25,
          py: 1.6,
          borderBottom: `1px solid ${identityColors.border}`,
          bgcolor: identityColors.surface,
        }}
      >
        <Stack direction="row" spacing={0.65} aria-hidden="true">
          {["#E9A39B", "#E8C981", "#85C69D"].map((color) => (
            <Box key={color} sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: color }} />
          ))}
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ ml: 1, fontFamily: "monospace" }}>
          {tx("console.identity.example")}
        </Typography>
        <Chip
          label={tx("SAMPLE DATA")}
          size="small"
          variant="outlined"
          sx={{ ml: "auto", fontSize: ".61rem", letterSpacing: ".06em" }}
        />
      </Box>
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: { xs: "1fr", sm: "140px minmax(0,1fr)" },
          minHeight: 355,
        }}
      >
        <Box
          sx={{
            display: { xs: "none", sm: "block" },
            p: 1.5,
            bgcolor: identityColors.surface,
            borderRight: `1px solid ${identityColors.border}`,
          }}
        >
          <Typography variant="overline" sx={{ px: 1, color: "text.secondary", fontSize: ".62rem" }}>
            {tx("WORKSPACE")}
          </Typography>
          {[
            ["Overview", true],
            ["Applications", false],
            ["Organizations", false],
            ["Users & roles", false],
            ["Security", false],
          ].map(([label, selected]) => (
            <Typography
              key={String(label)}
              variant="caption"
              sx={{
                display: "block",
                mt: 0.7,
                px: 1,
                py: 0.8,
                borderRadius: 1.25,
                color: selected ? "primary.dark" : "text.secondary",
                bgcolor: selected ? identityColors.primaryLight : "transparent",
                fontWeight: selected ? 700 : 500,
              }}
            >
              {tx(label)}
            </Typography>
          ))}
        </Box>
        <Box sx={{ minWidth: 0, p: { xs: 2, sm: 2.5 } }}>
          <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 2 }}>
            <Box>
              <Typography variant="caption" color="text.secondary">
                {tx("PROJECT WORKSPACE / ACME")}
              </Typography>
              <Typography variant="h5" sx={{ mt: 0.35, fontWeight: 750 }}>
                {tx("Identity overview")}
              </Typography>
            </Box>
            <Chip label={tx("Development")} size="small" color="primary" variant="outlined" />
          </Box>
          <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3,minmax(0,1fr))", gap: 1, mt: 2.25 }}>
            {[
              ["Applications", "03"],
              ["Organizations", "08"],
              ["Roles", "12"],
            ].map(([label, value]) => (
              <Paper
                key={label}
                variant="outlined"
                sx={{ minWidth: 0, borderRadius: 2, p: { xs: 1, sm: 1.25 } }}
              >
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ display: "block", minHeight: 32, lineHeight: 1.35 }}
                >
                  {tx(label)}
                </Typography>
                <Typography
                  variant="h5"
                  sx={{ mt: 0.5, fontWeight: 750, fontVariantNumeric: "tabular-nums" }}
                >
                  {value}
                </Typography>
              </Paper>
            ))}
          </Box>
          <Paper variant="outlined" sx={{ mt: 1.5, p: 1.5, borderRadius: 2 }}>
            <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1 }}>
              <Typography variant="caption" sx={{ fontWeight: 700 }}>
                {tx("Recent sign-in activity")}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {tx("Illustrative")}
              </Typography>
            </Box>
            <Stack spacing={1.15} sx={{ mt: 1.5 }}>
              {[
                ["checkout-web", "User signed in", "Development"],
                ["support-portal", "MFA challenge passed", "Stage"],
              ].map(([app, event, environment]) => (
                <Box
                  key={app}
                  sx={{
                    display: "grid",
                    gridTemplateColumns: "minmax(0,1fr) auto",
                    alignItems: "center",
                    gap: 1,
                    pb: 1,
                    borderBottom: `1px solid ${identityColors.border}`,
                    "&:last-child": { pb: 0, borderBottom: 0 },
                  }}
                >
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="caption" sx={{ display: "block", fontWeight: 700 }}>
                      {app}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {event}
                    </Typography>
                  </Box>
                  <Chip label={tx(environment)} size="small" variant="outlined" sx={{ fontSize: ".65rem" }} />
                </Box>
              ))}
            </Stack>
          </Paper>
        </Box>
      </Box>
    </Paper>
  );
}

export default function HomePage() {
  const tx = useText();
  const locale = useLocale();

  return (
    <Box
      component="main"
      sx={{
        minHeight: "100dvh",
        bgcolor: identityColors.background,
        overflow: "hidden",
        "& h2": { fontWeight: 500 },
        "& h3": { fontWeight: 600 },
        "& .MuiContainer-maxWidthXl": { maxWidth: 1280 },
      }}
    >
      <Box component="header" sx={{ bgcolor: identityColors.forest, color: "white" }}>
        <Container maxWidth="xl">
          <Box
            sx={{
              display: "flex",
              minHeight: { xs: 68, md: 80 },
              alignItems: "center",
              gap: { xs: 1, sm: 2, md: 4 },
            }}
          >
            <Link
              aria-label={tx("Identity home")}
              href="/"
              style={{ display: "inline-flex", borderRadius: 4, textDecoration: "none" }}
            >
              <BrandMark inverse />
            </Link>
            <Box
              component="nav"
              aria-label={tx("Main navigation")}
              sx={{ display: { xs: "none", md: "flex" }, alignItems: "center", gap: 1 }}
            >
              <Button href="#developers" color="inherit">
                {tx("Build")}
              </Button>
              <Button href="#platform" color="inherit">
                {tx("Product")}
              </Button>
              <Button href="#environments" color="inherit">
                {tx("Environments")}
              </Button>
              <Button href="/docs" color="inherit">
                {tx("Documentation")}
              </Button>
              <Button href="/pricing" color="inherit">
                {tx("Pricing")}
              </Button>
            </Box>
            <Box sx={{ ml: "auto" }}>
              <LanguageSwitcher locale={locale} inline dark />
            </Box>
            <Button
              href={dashboardUrl("/login")}
              color="inherit"
              sx={{ display: { xs: "none", sm: "inline-flex" } }}
            >
              {tx("Log in")}
            </Button>
            <Button
              href="/pricing"
              variant="contained"
              sx={{
                bgcolor: "white",
                color: identityColors.forest,
                minWidth: { xs: 84, sm: 112 },
                "&:hover": { bgcolor: identityColors.primaryLight },
              }}
            >
              {tx("Sign up")}
            </Button>
            <Box
              component="details"
              sx={{
                display: { md: "none" },
                position: "relative",
                "& summary": {
                  cursor: "pointer",
                  minHeight: 44,
                  display: "flex",
                  alignItems: "center",
                  px: 1,
                  listStyle: "none",
                },
                "& summary::-webkit-details-marker": { display: "none" },
              }}
            >
              <Box component="summary" aria-label={tx("Open navigation")}>
                {tx("Menu ≡")}
              </Box>
              <Box
                component="nav"
                aria-label={tx("Mobile navigation")}
                sx={{
                  position: "absolute",
                  right: 0,
                  top: "100%",
                  width: 230,
                  zIndex: 5,
                  bgcolor: identityColors.forest,
                  border: `1px solid ${identityColors.borderOnDark}`,
                  p: 1.5,
                  display: "grid",
                  boxShadow: identityColors.shadowFloating,
                }}
              >
                <Button color="inherit" href={dashboardUrl("/login")}>
                  {tx("Log in")}
                </Button>
                <Button color="inherit" href="#platform">
                  {tx("Product")}
                </Button>
                <Button color="inherit" href="#environments">
                  {tx("Environments")}
                </Button>
                <Button color="inherit" href="#developers">
                  {tx("Build")}
                </Button>
                <Button color="inherit" href="/docs">
                  {tx("Documentation")}
                </Button>
              </Box>
            </Box>
          </Box>
        </Container>
      </Box>

      <Box
        component="section"
        aria-labelledby="hero-title"
        sx={{
          position: "relative",
          color: "white",
          bgcolor: identityColors.forest,
          backgroundImage: identityColors.heroGradient,
        }}
      >
        <Container maxWidth="xl" sx={{ textAlign: "center", pt: { xs: 7, md: 8 }, pb: { xs: 8, md: 11 } }}>
          <Button
            href="#platform"
            variant="outlined"
            color="inherit"
            endIcon={<ArrowForwardRounded />}
            sx={{
              borderColor: identityColors.onDarkBorder,
              color: "white",
              px: 2,
              py: 1,
              fontFamily: "monospace",
              fontSize: { xs: ".7rem", sm: ".85rem" },
              letterSpacing: ".09em",
              bgcolor: identityColors.onDarkTint,
            }}
          >
            {tx("Explore the Identity platform")}
          </Button>
          <Typography
            id="hero-title"
            component="h1"
            sx={{
              mt: { xs: 4, md: 4.5 },
              mx: "auto",
              maxWidth: 1000,
              color: "white",
              fontSize: { xs: "2.75rem", sm: "3.8rem", md: "4.6rem" },
              fontWeight: 400,
              letterSpacing: "-.055em",
              lineHeight: 1.1,
            }}
          >
            {tx("Every sign-in. Every user.")}
            <br />
            {tx("One identity platform.")}
          </Typography>
          <Typography
            sx={{
              mt: { xs: 3, md: 4 },
              mx: "auto",
              maxWidth: 680,
              color: identityColors.onDark,
              fontSize: { xs: "1rem", md: "1.2rem" },
              lineHeight: 1.6,
            }}
          >
            {tx(
              "Bring authentication, organizations, roles, and permissions together. Give your customers a smooth sign-in experience and your team the tools to manage access.",
            )}
          </Typography>
          <Stack
            direction={{ xs: "column", sm: "row" }}
            spacing={2}
            sx={{ mt: 3.5, justifyContent: "center", maxWidth: { xs: 320, sm: "none" }, mx: "auto" }}
          >
            <Button
              href="/pricing"
              variant="contained"
              size="large"
              sx={{
                bgcolor: "white",
                color: identityColors.forest,
                minHeight: 52,
                px: 3.5,
                "&:hover": { bgcolor: identityColors.primaryLight },
              }}
            >
              {tx("Start building ")}
              <ArrowForwardRounded sx={{ ml: 1, fontSize: 20 }} />
            </Button>
            <Button
              href="#developers"
              variant="outlined"
              color="inherit"
              size="large"
              sx={{
                minHeight: 52,
                px: 3.5,
                borderColor: identityColors.heroBorder,
                "&:hover": { borderColor: "white", bgcolor: identityColors.onDarkHover },
              }}
            >
              {tx("Explore the integration")}
            </Button>
          </Stack>
          <Stack
            direction="row"
            useFlexGap
            spacing={{ xs: 2, sm: 4 }}
            sx={{
              mt: { xs: 7, md: 10 },
              justifyContent: "center",
              flexWrap: "wrap",
              color: identityColors.onDark,
            }}
          >
            {["OAuth 2.0", "OpenID Connect", "PKCE", "Role-based access"].map((label) => (
              <Typography key={label} sx={{ fontSize: { xs: ".8rem", sm: ".95rem" }, fontWeight: 500 }}>
                {tx(label)}
              </Typography>
            ))}
          </Stack>
        </Container>
      </Box>

      <Box
        component="section"
        aria-label={tx("Workspace console preview")}
        sx={{ bgcolor: identityColors.surface, py: { xs: 7, md: 10 } }}
      >
        <Container maxWidth="lg">
          <Box sx={{ textAlign: "center", maxWidth: 720, mx: "auto", mb: 5 }}>
            <Typography variant="overline" sx={{ color: identityColors.secondaryDark }}>
              {tx("YOUR IDENTITY CONTROL CENTER")}
            </Typography>
            <Typography component="h2" variant="h2" sx={{ mt: 1.5, fontWeight: 500 }}>
              {tx("Built for your product.")}
              <br />
              {tx("Managed from your workspace.")}
            </Typography>
          </Box>
          <Box sx={{ maxWidth: 940, mx: "auto" }}>
            <WorkspacePreview />
          </Box>
        </Container>
      </Box>

      <Box
        component="section"
        aria-label={tx("Identity capabilities")}
        sx={{ bgcolor: identityColors.paper, borderBottom: 1, borderColor: "divider" }}
      >
        <Container maxWidth="xl">
          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: { xs: "1fr 1fr", md: "repeat(4,minmax(0,1fr))" },
              gap: { xs: 2, md: 0 },
              py: { xs: 3, md: 3.5 },
            }}
          >
            {[
              [<AppsRounded key="apps" />, "Applications", "OAuth clients and APIs"],
              [<AccountTreeRounded key="orgs" />, "Organizations", "Customer hierarchy"],
              [<VpnKeyRounded key="roles" />, "Roles & access", "Scoped permissions"],
              [<TuneRounded key="env" />, "Environments", "Dev through production"],
            ].map(([icon, title, detail], index) => (
              <Box
                key={String(title)}
                sx={{
                  display: "flex",
                  alignItems: "center",
                  gap: 1.5,
                  pl: { md: index === 0 ? 0 : 3 },
                  borderLeft: { md: index === 0 ? 0 : `1px solid ${identityColors.border}` },
                }}
              >
                <Box
                  sx={{
                    display: "grid",
                    placeItems: "center",
                    width: 40,
                    height: 40,
                    flexShrink: 0,
                    borderRadius: 2,
                    bgcolor: identityColors.primaryLight,
                    color: "primary.main",
                  }}
                  aria-hidden="true"
                >
                  {icon}
                </Box>
                <Box>
                  <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                    {tx(title)}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {tx(detail)}
                  </Typography>
                </Box>
              </Box>
            ))}
          </Box>
        </Container>
      </Box>

      <Container component="section" maxWidth="xl" id="platform" sx={{ py: { xs: 8, md: 11 } }}>
        <SectionHeading
          eyebrow={tx("ONE IDENTITY PLATFORM")}
          title={tx("The pieces of identity, working together.")}
          description={tx(
            "Give your developers a clear integration path while your team manages the people, policies, and access behind every sign-in.",
          )}
        />
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: { xs: "1fr", md: "repeat(3,minmax(0,1fr))" },
            gap: 2,
            mt: 4.5,
          }}
        >
          {capabilities.map((item) => (
            <Card
              key={item.eyebrow}
              sx={{
                height: "100%",
                borderRadius: 3,
                bgcolor: identityColors.paper,
                transition: "transform 180ms ease, box-shadow 180ms ease",
                "&:hover": { transform: "translateY(-3px)", boxShadow: identityColors.shadowRaised },
                "@media (prefers-reduced-motion: reduce)": {
                  transition: "none",
                  "&:hover": { transform: "none" },
                },
              }}
            >
              <CardContent sx={{ p: { xs: 2.75, md: 3.25 }, "&:last-child": { pb: { xs: 2.75, md: 3.25 } } }}>
                <Box
                  sx={{
                    display: "grid",
                    placeItems: "center",
                    width: 48,
                    height: 48,
                    borderRadius: 2,
                    bgcolor: "primary.light",
                    color: "primary.dark",
                  }}
                  aria-hidden="true"
                >
                  {item.icon}
                </Box>
                <Typography
                  variant="overline"
                  sx={{ display: "block", mt: 2.5, color: "secondary.dark", fontSize: ".66rem" }}
                >
                  {tx(item.eyebrow)}
                </Typography>
                <Typography component="h3" variant="h3" sx={{ mt: 1, minHeight: { md: 58 } }}>
                  {tx(item.title)}
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
                  {tx(item.description)}
                </Typography>
                <Stack spacing={1.1} sx={{ mt: 2.5 }}>
                  {item.points.map((point) => (
                    <Box key={point} sx={{ display: "flex", alignItems: "flex-start", gap: 1 }}>
                      <CheckCircleRounded
                        fontSize="small"
                        sx={{ mt: 0.1, color: "success.main" }}
                        aria-hidden="true"
                      />
                      <Typography variant="body2">{tx(point)}</Typography>
                    </Box>
                  ))}
                </Stack>
                <Button href={item.href} endIcon={<ArrowForwardRounded />} sx={{ mt: 2.25, px: 0 }}>
                  {tx(item.action)}
                </Button>
              </CardContent>
            </Card>
          ))}
        </Box>
      </Container>

      <Box
        component="section"
        sx={{ bgcolor: identityColors.paper, borderTop: 1, borderBottom: 1, borderColor: "divider" }}
      >
        <Container maxWidth="xl" sx={{ py: { xs: 8, md: 10 } }}>
          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: { xs: "1fr", lg: ".84fr 1.16fr" },
              alignItems: "start",
              gap: { xs: 4, lg: 8 },
            }}
          >
            <SectionHeading
              eyebrow={tx("FROM SIGN-UP TO FIRST TOKEN")}
              title={tx("A practical path from workspace to working sign-in.")}
              description={tx(
                "Start with a workspace, connect one application, and expand your user and organization model as your product grows.",
              )}
            />
            <Box
              component="ol"
              sx={{
                listStyle: "none",
                m: 0,
                p: 0,
                display: "grid",
                gridTemplateColumns: { xs: "1fr", sm: "repeat(2,minmax(0,1fr))" },
                gap: 1.5,
              }}
            >
              {setupSteps.map((step) => (
                <Paper
                  component="li"
                  variant="outlined"
                  key={step.number}
                  sx={{ borderRadius: 2.5, p: 2.5, bgcolor: identityColors.surface }}
                >
                  <Typography variant="overline" color="secondary.dark">
                    {step.number} {tx("/ 04")}
                  </Typography>
                  <Typography variant="subtitle1" sx={{ mt: 0.7 }}>
                    {tx(step.title)}
                  </Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                    {tx(step.detail)}
                  </Typography>
                </Paper>
              ))}
            </Box>
          </Box>
        </Container>
      </Box>

      <Box
        component="section"
        id="environments"
        sx={{ color: "common.white", background: identityColors.environmentGradient }}
      >
        <Container maxWidth="xl" sx={{ py: { xs: 8, md: 10 } }}>
          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: { xs: "1fr", lg: "minmax(0,.78fr) minmax(0,1.22fr)" },
              alignItems: "center",
              gap: { xs: 4, lg: 8 },
            }}
          >
            <SectionHeading
              eyebrow={tx("DEVELOPMENT THROUGH PRODUCTION")}
              title={tx("Give each environment its own configuration.")}
              description={tx(
                "Group Development, Stage, UAT, and Production under one project workspace. Keep application and sign-in settings clear as you move toward release.",
              )}
              light
            />
            <Box
              sx={{
                display: "grid",
                gridTemplateColumns: { xs: "1fr 1fr", sm: "repeat(4,minmax(0,1fr))" },
                gap: 1.25,
              }}
            >
              {environments.map((environment, index) => (
                <Paper
                  key={environment.name}
                  sx={{
                    minWidth: 0,
                    minHeight: 170,
                    p: { xs: 1.5, sm: 2 },
                    borderRadius: 2.5,
                    color: "text.primary",
                    bgcolor: identityColors.paper,
                    position: "relative",
                  }}
                >
                  <Chip
                    label={tx(environment.short)}
                    size="small"
                    sx={{
                      bgcolor: environment.color,
                      color: environment.text,
                      fontWeight: 800,
                      letterSpacing: ".05em",
                    }}
                  />
                  <Typography variant="subtitle1" sx={{ mt: 2, fontSize: { xs: ".94rem", sm: "1rem" } }}>
                    {tx(environment.name)}
                  </Typography>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ display: "block", mt: 0.5, lineHeight: 1.5 }}
                  >
                    {tx(environment.detail)}
                  </Typography>
                  {index < environments.length - 1 ? (
                    <ArrowForwardRounded
                      sx={{
                        display: { xs: "none", sm: "block" },
                        position: "absolute",
                        right: -18,
                        top: "50%",
                        zIndex: 1,
                        color: identityColors.mint,
                        bgcolor: identityColors.forestLight,
                        borderRadius: "50%",
                      }}
                      aria-hidden="true"
                    />
                  ) : null}
                </Paper>
              ))}
            </Box>
          </Box>
          <Alert
            severity="info"
            variant="outlined"
            sx={{
              mt: 4,
              borderColor: "rgba(255,255,255,.22)",
              bgcolor: "rgba(255,255,255,.06)",
              color: identityColors.onDark,
              "& .MuiAlert-icon": { color: identityColors.mint },
            }}
          >
            {tx(
              "Each environment has separate application and sign-in configuration. Users, organizations, roles, and memberships are shared across a tenant.",
            )}
          </Alert>
        </Container>
      </Box>

      <Container component="section" maxWidth="xl" id="developers" sx={{ py: { xs: 8, md: 11 } }}>
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: { xs: "1fr", lg: "minmax(0,.9fr) minmax(460px,1.1fr)" },
            alignItems: "center",
            gap: { xs: 4, lg: 8 },
          }}
        >
          <Box sx={{ maxWidth: 620 }}>
            <Box
              sx={{
                display: "grid",
                placeItems: "center",
                width: 48,
                height: 48,
                borderRadius: 2,
                bgcolor: "secondary.light",
                color: "secondary.dark",
              }}
              aria-hidden="true"
            >
              <CodeRounded />
            </Box>
            <Typography variant="overline" sx={{ display: "block", mt: 2.5, color: "secondary.dark" }}>
              {tx("FOR DEVELOPERS")}
            </Typography>
            <Typography component="h2" variant="h2" sx={{ mt: 1.25 }}>
              {tx("Start with standards your stack already understands.")}
            </Typography>
            <Typography variant="body1" color="text.secondary" sx={{ mt: 2 }}>
              {tx(
                "Use your preferred OpenID Connect library. Discover the workspace endpoints, configure the application callback, then sign in with Authorization Code + PKCE.",
              )}
            </Typography>
            <Stack spacing={1.2} sx={{ mt: 2.5 }}>
              {[
                "No custom token format required for the standard OIDC flow",
                "Use PKCE for public browser and mobile applications",
                "Keep confidential client secrets on your server",
              ].map((point) => (
                <Box key={point} sx={{ display: "flex", gap: 1.1, alignItems: "flex-start" }}>
                  <CheckCircleRounded
                    fontSize="small"
                    sx={{ mt: 0.1, color: "success.main" }}
                    aria-hidden="true"
                  />
                  <Typography variant="body2">{tx(point)}</Typography>
                </Box>
              ))}
            </Stack>
            <Button
              href={dashboardUrl("/swagger-ui/")}
              endIcon={<ArrowForwardRounded />}
              sx={{ mt: 2.5, px: 0 }}
            >
              {tx("Read the API documentation")}
            </Button>
          </Box>
          <Paper
            sx={{
              overflow: "hidden",
              borderRadius: 3,
              bgcolor: identityColors.forest,
              color: identityColors.onDark,
              boxShadow: identityColors.shadowRaised,
            }}
          >
            <Box
              sx={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                px: 2.5,
                py: 1.75,
                borderBottom: "1px solid rgba(255,255,255,.12)",
              }}
            >
              <Stack direction="row" spacing={0.7} aria-hidden="true">
                {["#F2A69D", "#E9CD81", "#86C99D"].map((color) => (
                  <Box key={color} sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: color }} />
                ))}
              </Stack>
              <Typography
                variant="caption"
                sx={{ color: identityColors.onDarkMuted, fontFamily: "monospace" }}
              >
                {tx("openid-connect.ts")}
              </Typography>
              <Chip
                label={tx("OIDC")}
                size="small"
                sx={{ color: identityColors.mint, bgcolor: "rgba(255,255,255,.1)" }}
              />
            </Box>
            <Box
              component="pre"
              sx={{
                m: 0,
                p: { xs: 2.5, sm: 3.5 },
                overflowX: "auto",
                fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                fontSize: { xs: ".75rem", sm: ".88rem" },
                lineHeight: 1.9,
                whiteSpace: "pre-wrap",
                overflowWrap: "anywhere",
              }}
            >
              <Box component="span" sx={{ color: identityColors.mint }}>
                const
              </Box>
              {" issuer = "}
              <Box component="span" sx={{ color: identityColors.mint }}>
                {'"https://identity.example/realms/YOUR_WORKSPACE"'}
              </Box>
              {";\n\n"}
              <Box component="span" sx={{ color: identityColors.mint }}>
                const
              </Box>
              {" response = "}
              <Box component="span" sx={{ color: identityColors.mint }}>
                await
              </Box>
              {" fetch(\n  "}
              <Box component="span" sx={{ color: identityColors.mint }}>
                {"`${issuer}/.well-known/openid-configuration`"}
              </Box>
              {"\n);\n\n"}
              <Box component="span" sx={{ color: identityColors.mint }}>
                const
              </Box>
              {" provider = "}
              <Box component="span" sx={{ color: identityColors.mint }}>
                await
              </Box>
              {" response.json();\n\n"}
              <Box component="span" sx={{ color: identityColors.success }}>
                {"// Use your OIDC SDK with Authorization Code + PKCE"}
              </Box>
            </Box>
            <Divider sx={{ borderColor: "rgba(255,255,255,.12)" }} />
            <Box sx={{ display: "flex", gap: 1, alignItems: "center", px: 2.5, py: 1.7 }}>
              <CheckCircleRounded
                fontSize="small"
                sx={{ color: identityColors.success }}
                aria-hidden="true"
              />
              <Typography variant="caption" sx={{ color: identityColors.onDarkMuted }}>
                {tx("Discovery metadata is served by your workspace issuer.")}
              </Typography>
            </Box>
          </Paper>
        </Box>
      </Container>

      <Box
        component="section"
        sx={{ bgcolor: identityColors.surface, borderTop: 1, borderBottom: 1, borderColor: "divider" }}
      >
        <Container maxWidth="xl" sx={{ py: { xs: 8, md: 10 } }}>
          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: { xs: "1fr", lg: ".78fr 1.22fr" },
              gap: { xs: 4, lg: 8 },
            }}
          >
            <SectionHeading
              eyebrow={tx("BUILT FOR IDENTITY OPERATIONS")}
              title={tx("One place to see who has access—and why.")}
              description={tx(
                "Bring sign-in configuration and day-to-day access administration together, with controls scoped to your tenant.",
              )}
            />
            <Box
              sx={{
                display: "grid",
                gridTemplateColumns: { xs: "1fr", sm: "repeat(2,minmax(0,1fr))" },
                gap: 1.5,
              }}
            >
              {[
                [
                  <SecurityRounded key="security" />,
                  "Protect sign-in",
                  "Configure MFA, passkeys, sessions, and account lockout policies.",
                ],
                [
                  <AccountTreeRounded key="hierarchy" />,
                  "Organize access",
                  "Create customer organizations and structure membership and roles.",
                ],
                [
                  <VpnKeyRounded key="keys" />,
                  "Manage applications",
                  "Control callback URLs, scopes, client credentials, and application status.",
                ],
                [
                  <GroupsRounded key="audit" />,
                  "Review activity",
                  "See sign-in context and administrative events inside your tenant.",
                ],
              ].map(([icon, title, body]) => (
                <Paper
                  key={String(title)}
                  variant="outlined"
                  sx={{ p: 2.25, borderRadius: 2.5, bgcolor: "rgba(255,255,255,.82)" }}
                >
                  <Box sx={{ display: "flex", alignItems: "center", gap: 1.25 }}>
                    <Box
                      sx={{
                        display: "grid",
                        placeItems: "center",
                        width: 38,
                        height: 38,
                        borderRadius: 1.75,
                        bgcolor: identityColors.primaryLight,
                        color: "primary.dark",
                      }}
                      aria-hidden="true"
                    >
                      {icon}
                    </Box>
                    <Typography variant="subtitle1">{tx(title)}</Typography>
                  </Box>
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
                    {body}
                  </Typography>
                </Paper>
              ))}
            </Box>
          </Box>
        </Container>
      </Box>

      <Container maxWidth="xl" sx={{ py: { xs: 7, md: 9 } }}>
        <Paper
          sx={{
            px: { xs: 3, md: 7 },
            py: { xs: 5, md: 6 },
            color: "common.white",
            background: identityColors.ctaGradient,
            borderRadius: 4,
          }}
        >
          <Box
            sx={{
              display: "flex",
              flexDirection: { xs: "column", md: "row" },
              alignItems: { md: "center" },
              justifyContent: "space-between",
              gap: 4,
            }}
          >
            <Box sx={{ maxWidth: 690 }}>
              <Typography variant="overline" sx={{ color: identityColors.mint }}>
                {tx("START BUILDING")}
              </Typography>
              <Typography component="h2" variant="h2" sx={{ mt: 1.25, color: "white" }}>
                {tx("Make identity part of your product—not another project to build.")}
              </Typography>
              <Typography variant="body1" sx={{ mt: 1.75, color: identityColors.onDarkMuted }}>
                {tx("Create a verified workspace, explore the platform, and connect your first application.")}
              </Typography>
            </Box>
            <Stack
              direction={{ xs: "column", sm: "row", md: "column" }}
              spacing={1.25}
              sx={{ flexShrink: 0, width: { xs: "100%", sm: "auto", md: 240 } }}
            >
              <Button
                href="/pricing"
                variant="contained"
                color="secondary"
                size="large"
                endIcon={<ArrowForwardRounded />}
              >
                {tx("Create a workspace")}
              </Button>
              <Button
                href={dashboardUrl("/login")}
                variant="outlined"
                color="inherit"
                size="large"
                sx={{ borderColor: identityColors.onDarkBorder }}
              >
                {tx("Sign in")}
              </Button>
            </Stack>
          </Box>
        </Paper>
      </Container>

      <Box component="footer" sx={{ bgcolor: "background.paper", borderTop: 1, borderColor: "divider" }}>
        <Container maxWidth="xl">
          <Box
            sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1.2fr 1fr 1fr" }, gap: 3, py: 4 }}
          >
            <Box>
              <BrandMark />
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5, maxWidth: 360 }}>
                {tx(
                  "Authentication and access management for applications, organizations, and customer-facing products.",
                )}
              </Typography>
            </Box>
            <Box>
              <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                {tx("Explore")}
              </Typography>
              <Stack direction="row" useFlexGap spacing={1.5} sx={{ mt: 1, flexWrap: "wrap" }}>
                <Link href="#platform">{tx("Platform")}</Link>
                <Link href="#environments">{tx("Environments")}</Link>
                <Link href="#developers">{tx("Developers")}</Link>
              </Stack>
            </Box>
            <Box>
              <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                {tx("Get started")}
              </Typography>
              <Stack direction="row" useFlexGap spacing={1.5} sx={{ mt: 1, flexWrap: "wrap" }}>
                <Link href="/pricing">{tx("Create a workspace")}</Link>
                <Link href={dashboardUrl("/login")}>{tx("Sign in")}</Link>
                <Link href={dashboardUrl("/swagger-ui/")}>{tx("API documentation")}</Link>
              </Stack>
            </Box>
          </Box>
          <Divider />
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", py: 2 }}>
            {tx(
              "Email verification is required for new workspace owners. Checkout and plan-based entitlements are not active yet.",
            )}
          </Typography>
        </Container>
      </Box>
    </Box>
  );
}
