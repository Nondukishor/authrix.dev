"use client";
import { api, DashboardError, type Application, type Summary } from "@/lib/buyer-api";

import { landingUrl } from "@identity/ui/utils/urls";
import { useText } from "@identity/i18n/text";
import { LANGUAGE_BAR_HEIGHT } from "@identity/ui/components/language-switcher";

import { identityColors } from "@identity/ui/tokens";

import Link from "next/link";
import { contrastTextColor } from "./auth-shell";
import { ApplicationIntegration } from "./application-integration";
import { ActivityAnalytics, type ActivityAnalyticsData } from "./activity-analytics";
import { ActionsLibrary } from "./actions-library";
import { ActionsConsole } from "./actions-console";
import { CodeActionsConsole } from "./code-actions";
import { EmailBrandingSection } from "./email-branding";
import { EventStreamsConsole } from "./event-streams-console";
import { FormsConsole } from "./forms-console";
import { ApplicationsPage } from "./applications";
import { OrganizationsPage, type OrganizationNode } from "./organizations";
import { InviteUser } from "./invite-user";
import {
  Alert,
  AppBar,
  Avatar,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Collapse,
  Divider,
  Drawer,
  FormControlLabel,
  IconButton,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Paper,
  Popover,
  TextField,
  Tooltip,
  Toolbar,
  Typography,
  useMediaQuery,
} from "@mui/material";
import MenuRounded from "@mui/icons-material/MenuRounded";
import CloseRounded from "@mui/icons-material/CloseRounded";
import ExpandMoreRounded from "@mui/icons-material/ExpandMoreRounded";
import HomeRounded from "@mui/icons-material/HomeRounded";
import InsightsRounded from "@mui/icons-material/InsightsRounded";
import AppsRounded from "@mui/icons-material/AppsRounded";
import ApiRounded from "@mui/icons-material/ApiRounded";
import AccountTreeRounded from "@mui/icons-material/AccountTreeRounded";
import SettingsSuggestRounded from "@mui/icons-material/SettingsSuggestRounded";
import VpnKeyRounded from "@mui/icons-material/VpnKeyRounded";
import ApartmentRounded from "@mui/icons-material/ApartmentRounded";
import PeopleAltRounded from "@mui/icons-material/PeopleAltRounded";
import PaletteRounded from "@mui/icons-material/PaletteRounded";
import ShieldRounded from "@mui/icons-material/ShieldRounded";
import BoltRounded from "@mui/icons-material/BoltRounded";
import SensorsRounded from "@mui/icons-material/SensorsRounded";
import DynamicFormRounded from "@mui/icons-material/DynamicFormRounded";
import CodeRounded from "@mui/icons-material/CodeRounded";
import LibraryBooksRounded from "@mui/icons-material/LibraryBooksRounded";
import QueryStatsRounded from "@mui/icons-material/QueryStatsRounded";
import StorefrontRounded from "@mui/icons-material/StorefrontRounded";
import ExtensionRounded from "@mui/icons-material/ExtensionRounded";
import SettingsRounded from "@mui/icons-material/SettingsRounded";
import CreditCardRounded from "@mui/icons-material/CreditCardRounded";
import ManageAccountsRounded from "@mui/icons-material/ManageAccountsRounded";
import { type FormEvent, type ReactNode, useCallback, useEffect, useId, useState } from "react";

type Scope = {
  organization_id: string;
  name: string;
  permissions: { permission: string; subtree: boolean }[];
};
type Organization = OrganizationNode;
type User = {
  id: string;
  username: string;
  email: string | null;
  enabled: boolean;
  organizations: string[];
  /** Invited and the invitation has not been accepted yet. */
  invitation_pending?: boolean;
};
type TenantSecurityPolicy = {
  password_min_bytes: number;
  session_lifetime_minutes: number;
  login_max_attempts: number;
  login_window_minutes: number;
  login_lockout_minutes: number;
  /** Distinct classes required among lowercase, uppercase, digits and symbols (1–4). */
  password_min_character_classes: number;
  /** The last N passwords, the current one included, cannot be reused (0–12; 0 is off). */
  password_history: number;
  breached_password_check: "off" | "fail_open" | "fail_closed";
};
type BuyerScope = { id: string; name: string };
type ConnectionPreset = "google" | "microsoft" | "apple" | "linkedin" | "github" | "facebook";
const connectionProviders: { value: ConnectionPreset | "custom"; label: string }[] = [
  { value: "custom", label: "Custom OpenID Connect" },
  { value: "google", label: "Google" },
  { value: "microsoft", label: "Microsoft (Entra ID)" },
  { value: "apple", label: "Apple" },
  { value: "linkedin", label: "LinkedIn" },
  { value: "github", label: "GitHub" },
  { value: "facebook", label: "Facebook" },
];
type ApplicationAction = "redirects" | "scopes";
type BuyerConnection = {
  id: string;
  alias: string;
  display_name: string;
  /** Social preset, or `null` for a custom OIDC provider. */
  preset: ConnectionPreset | null;
  issuer: string;
  client_id: string;
  enabled: boolean;
  validated: boolean;
  secret_configured: boolean;
  application_ids: string[];
  callback_uri: string | null;
};
const sections = {
  home: "Home",
  activity: "Activity",
  applications: "Applications",
  apis: "APIs",
  sso: "SSO Integration",
  "application-profile": "Application Profile",
  authentication: "Authentication",
  organizations: "Organizations",
  users: "User Management",
  branding: "Branding",
  security: "Security",
  actions: "Actions",
  "action-forms": "Forms",
  "action-library": "Library",
  "action-code": "Code",
  streams: "Event Streams",
  monitoring: "Monitoring",
  marketplace: "Marketplace",
  extensions: "Extensions",
  settings: "Workspace environments",
  billing: "Usage & billing",
} as const;
type Section = keyof typeof sections;
const applicationSections = [
  { section: "applications", label: "Application", icon: <AppsRounded fontSize="small" /> },
  { section: "apis", label: "APIs", icon: <ApiRounded fontSize="small" /> },
  { section: "sso", label: "SSO Integration", icon: <AccountTreeRounded fontSize="small" /> },
  {
    section: "application-profile",
    label: "Application Profile",
    icon: <SettingsSuggestRounded fontSize="small" />,
  },
] as const;
const actionSections = [
  { section: "actions", label: "Triggers", icon: <BoltRounded fontSize="small" /> },
  { section: "action-forms", label: "Forms", icon: <DynamicFormRounded fontSize="small" /> },
  { section: "action-library", label: "Library", icon: <LibraryBooksRounded fontSize="small" /> },
  { section: "action-code", label: "Code", icon: <CodeRounded fontSize="small" /> },
] as const;
type SubmenuItem = { section: Section; label: string; icon: ReactNode };
/** Sidebar parents with nested pages. A parent's own section is listed as its first child. */
const submenus: Partial<Record<Section, readonly SubmenuItem[]>> = {
  applications: applicationSections,
  actions: actionSections,
};
const submenuParentOf = (target: Section) =>
  (Object.keys(submenus) as Section[]).find((parent) =>
    submenus[parent]?.some((child) => child.section === target),
  );
const sectionIcons: Record<Section, ReactNode> = {
  home: <HomeRounded />,
  activity: <InsightsRounded />,
  applications: <AppsRounded />,
  apis: <ApiRounded />,
  sso: <AccountTreeRounded />,
  "application-profile": <SettingsSuggestRounded />,
  authentication: <VpnKeyRounded />,
  organizations: <ApartmentRounded />,
  users: <PeopleAltRounded />,
  branding: <PaletteRounded />,
  security: <ShieldRounded />,
  actions: <BoltRounded />,
  "action-forms": <DynamicFormRounded />,
  "action-library": <LibraryBooksRounded />,
  "action-code": <CodeRounded />,
  streams: <SensorsRounded />,
  monitoring: <QueryStatsRounded />,
  marketplace: <StorefrontRounded />,
  extensions: <ExtensionRounded />,
  settings: <SettingsRounded />,
  billing: <CreditCardRounded />,
};
const sectionGroups: { label: string; sections: Section[] }[] = [
  { label: "OVERVIEW", sections: ["home", "activity"] },
  { label: "APPLICATIONS", sections: ["applications"] },
  {
    label: "IDENTITY & ACCESS",
    sections: ["authentication", "organizations", "users", "branding", "security"],
  },
  { label: "OPERATIONS", sections: ["actions", "streams", "monitoring"] },
  { label: "WORKSPACE", sections: ["marketplace", "extensions", "settings", "billing"] },
];
const planned: Partial<Record<Section, string>> = {
  monitoring: "Authentication metrics, thresholds, and alert routing are planned.",
  marketplace: "A curated integration catalog with permission and license review is planned.",
  extensions: "Reviewed workspace add-ons with versioning and rollback are planned.",
};

type Environment = {
  id: string;
  name: string;
  environment: "development" | "staging" | "uat" | "production";
};
type Environments = {
  tenant: string;
  workspace_id: string;
  workspace_name: string;
  can_manage: boolean;
  can_create_production: boolean;
  environments: Environment[];
};
type Workspace = {
  scope: Scope;
  organizations: Organization[];
  users: User[];
  summary: Summary | null;
  applications: Application[] | null;
  environments: Environments | null;
  catalog: BuyerScope[];
};
const plans = [
  {
    id: "free",
    name: "Free",
    quota: "25,000 draft MAU",
    detail: "$0/month USD proposed. Usage limits are not enforced.",
  },
  {
    id: "essentials",
    name: "Essentials",
    quota: "500 draft MAU",
    detail: "$35/month USD proposed. Paid features and usage limits are not active.",
  },
  {
    id: "professional",
    name: "Professional",
    quota: "500 draft MAU",
    detail: "$240/month USD proposed. Paid features and usage limits are not active.",
  },
  {
    id: "enterprise",
    name: "Enterprise",
    quota: "Custom",
    detail: "Custom pricing and terms are not configured.",
  },
] as const;
function Metric({ label, value, detail }: { label: string; value: string; detail: string }) {
  const tx = useText();
  return (
    <Box
      component="article"
      sx={{
        borderRadius: "16px",
        borderWidth: "1px",
        borderStyle: "solid",
        borderColor: identityColors.border,
        backgroundColor: identityColors.paper,
        p: 2.5,
        boxShadow: "0 1px 2px 0 rgb(0 0 0 / .05)",
      }}
    >
      <Box component="p" sx={{ fontSize: "0.875rem", fontWeight: 500, color: identityColors.muted }}>
        {tx(label)}
      </Box>
      <Box
        component="p"
        sx={{
          mt: 1,
          fontSize: "1.875rem",
          fontWeight: 600,
          letterSpacing: "-.025em",
          color: identityColors.ink,
        }}
      >
        {value}
      </Box>
      <Box component="p" sx={{ mt: 1, fontSize: "0.875rem", color: identityColors.muted }}>
        {tx(detail)}
      </Box>
    </Box>
  );
}
function Locked({ title, detail }: { title: string; detail: string }) {
  const tx = useText();
  return (
    <Box
      component="section"
      sx={{
        borderRadius: "16px",
        borderWidth: "1px",
        borderStyle: "solid",
        borderColor: identityColors.border,
        backgroundColor: identityColors.paper,
        p: 3,
      }}
    >
      <Box
        component="span"
        sx={{
          borderRadius: "9999px",
          backgroundColor: identityColors.surface,
          px: 1.25,
          py: 0.5,
          fontSize: "0.75rem",
          fontWeight: 600,
          color: identityColors.muted,
        }}
      >
        {tx("Planned capability")}
      </Box>
      <Box component="h2" sx={{ mt: 2, fontSize: "1.125rem", fontWeight: 600, color: identityColors.ink }}>
        {tx(title)}
      </Box>
      <Box
        component="p"
        sx={{
          mt: 1,
          maxWidth: "42rem",
          fontSize: "0.875rem",
          lineHeight: "1.5rem",
          color: identityColors.muted,
        }}
      >
        {tx(detail)}
      </Box>
      <Box
        component="p"
        sx={{ mt: 2, fontSize: "0.75rem", lineHeight: "1.25rem", color: identityColors.muted }}
      >
        {tx(
          "This control is not enabled in the API yet. It is not a plan entitlement or a security guarantee.",
        )}
      </Box>
    </Box>
  );
}

function usageThreshold({ mau, mau_quota }: Summary) {
  if (mau_quota <= 0) return null;
  const ratio = mau / mau_quota;
  if (ratio >= 1) return 100;
  if (ratio >= 0.8) return 80;
  if (ratio >= 0.5) return 50;
  return null;
}

function WorkspaceNotifications({ summary, billingHref }: { summary: Summary; billingHref: string }) {
  const tx = useText();

  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const popupId = useId();
  const threshold = usageThreshold(summary);
  const planNotice =
    summary.subscription_state === "suspended"
      ? "The workspace subscription is suspended."
      : summary.subscription_state === "manual_review"
        ? "The workspace subscription is in manual review."
        : null;
  const count = Number(threshold !== null) + Number(planNotice !== null);
  return (
    <>
      <Button
        variant="outlined"
        color="inherit"
        aria-haspopup="dialog"
        aria-controls={anchor ? popupId : undefined}
        aria-expanded={Boolean(anchor)}
        onClick={(event) => setAnchor(event.currentTarget)}
        sx={{ minHeight: 44, gap: 1, whiteSpace: "nowrap" }}
      >
        {tx("Notifications ")}
        <Chip size="small" label={count} />
      </Button>
      <Popover
        id={popupId}
        open={Boolean(anchor)}
        anchorEl={anchor}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        marginThreshold={16}
        slotProps={{
          paper: {
            sx: {
              width: 360,
              maxWidth: "calc(100vw - 32px)",
              maxHeight: "calc(100dvh - 96px)",
              p: 2.5,
              mt: 1,
              overflowWrap: "anywhere",
            },
          },
        }}
      >
        <Box component="section" role="dialog" aria-label={tx("Workspace notifications")}>
          <Typography component="h2" variant="subtitle1">
            {tx("Workspace notifications")}
          </Typography>
          {count ? (
            <Box component="ul" sx={{ pl: 2.5, my: 1.5, color: "text.secondary", "& li + li": { mt: 1 } }}>
              {planNotice ? <li>{tx(planNotice)}</li> : null}
              {threshold !== null ? (
                <li>
                  {tx("Monthly active users have reached ")}
                  {threshold}
                  {tx("% of the draft target. No usage cap is enforced.")}
                </li>
              ) : null}
            </Box>
          ) : (
            <Typography variant="body2" color="text.secondary" sx={{ my: 1.5 }}>
              {tx("No current subscription or usage notices.")}
            </Typography>
          )}
          <Button component={Link} href={billingHref} onClick={() => setAnchor(null)}>
            {tx("View usage and billing")}
          </Button>
        </Box>
      </Popover>
    </>
  );
}

function WorkspaceEnvironmentSwitcher({
  environments,
  currentEnvironment,
  realm,
  section,
}: {
  environments: Environments;
  currentEnvironment: Environment;
  realm: string;
  section: Section;
}) {
  const tx = useText();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const triggerId = useId();
  const menuId = useId();
  return (
    <>
      <Button
        id={triggerId}
        variant="outlined"
        color="inherit"
        aria-haspopup="menu"
        aria-controls={anchor ? menuId : undefined}
        aria-expanded={Boolean(anchor)}
        onClick={(event) => setAnchor(event.currentTarget)}
        endIcon={<ExpandMoreRounded />}
        sx={{ minHeight: 44, minWidth: 0, maxWidth: { xs: "calc(100vw - 48px)", sm: 300 } }}
      >
        <Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {environments.workspace_name} / {tx(environmentLabel(currentEnvironment.environment))}
        </Box>
      </Button>
      <Menu
        id={menuId}
        anchorEl={anchor}
        open={Boolean(anchor)}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        marginThreshold={16}
        slotProps={{
          paper: {
            sx: { width: 320, maxWidth: "calc(100vw - 32px)", maxHeight: "calc(100dvh - 96px)", mt: 1 },
          },
          list: { "aria-labelledby": triggerId },
        }}
      >
        {environments.environments.map((item) => (
          <MenuItem
            key={item.id}
            component={Link}
            href={`/dashboard?${new URLSearchParams({ realm: item.id, section })}`}
            selected={item.id === realm}
            onClick={() => setAnchor(null)}
            sx={{ minHeight: 44, whiteSpace: "normal", overflowWrap: "anywhere" }}
          >
            {tx(environmentLabel(item.environment))}
          </MenuItem>
        ))}
        <Divider />
        <MenuItem
          component={Link}
          href={`/workspaces/${environments.workspace_id}`}
          onClick={() => setAnchor(null)}
          sx={{ whiteSpace: "normal", minHeight: 44 }}
        >
          {tx("Manage workspace environments")}
        </MenuItem>
      </Menu>
    </>
  );
}

export function BuyerDashboard({
  realm,
  requestedSection,
  requestedApplication,
}: {
  realm: string;
  requestedSection?: string;
  requestedApplication?: string;
}) {
  const tx = useText();

  const section: Section =
    requestedSection && Object.hasOwn(sections, requestedSection) ? (requestedSection as Section) : "home";
  const sectionHref = (target: Section) => `/dashboard?${new URLSearchParams({ realm, section: target })}`;
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  // Keep the full-height sidebar visible on tablet-sized screens; below 600px,
  // the temporary drawer preserves enough room for dashboard content.
  const desktopDrawer = useMediaQuery("(min-width:600px)");
  const railMode = desktopDrawer && sidebarCollapsed;
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [openSubmenus, setOpenSubmenus] = useState<Partial<Record<Section, boolean>>>(() => {
    const parent = submenuParentOf(section);
    return parent ? { [parent]: true } : {};
  });
  const [search, setSearch] = useState("");
  const [data, setData] = useState<Workspace | null>(null),
    [error, setError] = useState<DashboardError | null>(null),
    [loading, setLoading] = useState(true),
    [notice, setNotice] = useState("");

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const scopes = await api<Scope[]>(`/realms/${realm}/admin-api/scopes`, {}, signal);
        const scope = scopes.find((item) =>
          item.permissions.some((p) => ["admin:users:read", "admin:users:manage"].includes(p.permission)),
        );
        if (!scope) throw new DashboardError("This account has no organization administration scope.", 403);
        const [organizations, users, buyer] = await Promise.all([
          api<Organization[]>(
            `/realms/${realm}/admin-api/orgs/${scope.organization_id}/organizations`,
            {},
            signal,
          ),
          api<User[]>(`/realms/${realm}/admin-api/orgs/${scope.organization_id}/users`, {}, signal),
          api<Summary>(`/realms/${realm}/buyer-api/summary`, {}, signal).catch((e: DashboardError) =>
            e.status === 403 ? null : Promise.reject(e),
          ),
        ]);
        const [applications, environments, catalog] = buyer
          ? await Promise.all([
              api<Application[]>(`/realms/${realm}/buyer-api/applications`, {}, signal),
              api<Environments>(`/realms/${realm}/buyer-api/environments`, {}, signal),
              api<BuyerScope[]>(`/realms/${realm}/buyer-api/application-scopes`, {}, signal),
            ])
          : [null, null, []];
        setData({ scope, organizations, users, summary: buyer, applications, environments, catalog });
      } catch (caught) {
        if (caught instanceof DOMException && caught.name === "AbortError") return;
        if (
          caught instanceof DashboardError &&
          caught.status === 403 &&
          caught.message === "interaction_required"
        ) {
          // Pending required actions or step-up are completed on backend-rendered pages, which
          // return here afterwards. The backend accepts exactly `/dashboard?realm=<id>` as return.
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          window.location.assign(
            `/browser/required-actions?${new URLSearchParams({ return_to: `/dashboard?realm=${realm}` })}`,
          );
          return;
        }
        setData(null);
        setError(
          caught instanceof DashboardError
            ? caught
            : new DashboardError("Could not load workspace data from the identity service.", 0),
        );
      } finally {
        setLoading(false);
      }
    },
    [realm],
  );
  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- existing fetch-on-mount loader; tracked for migration to a data-fetching hook.
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);
  const choosePlan = async (plan: string) => {
    setNotice("");
    try {
      if (plan === "essentials" || plan === "professional") {
        const result = await api<{ checkout_url: string }>(`/realms/${realm}/buyer-api/checkout`, {
          method: "POST",
          body: JSON.stringify({ plan }),
        });
        window.location.assign(result.checkout_url);
        return;
      }
      await api(`/realms/${realm}/buyer-api/plan`, { method: "POST", body: JSON.stringify({ plan }) });
      setNotice(`Your ${plan} request was recorded. No payment or entitlement change occurred.`);
      await load();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Plan request failed.");
    }
  };
  const updateApplication = async (
    event: FormEvent<HTMLFormElement>,
    app: Application,
    action: ApplicationAction,
  ) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const readUris = (key: string) =>
      String(form.get(key) ?? "")
        .split(/\r?\n/)
        .map((uri) => uri.trim())
        .filter(Boolean);
    const path = `/realms/${realm}/buyer-api/applications/${app.id}`;
    setNotice("");
    try {
      if (action === "scopes") {
        const assignments = [...form.entries()].flatMap(([scope_id, kind]) =>
          kind === "default" || kind === "optional" ? [{ scope_id, kind }] : [],
        );
        await api(`${path}/scopes`, {
          method: "PUT",
          body: JSON.stringify({ expected_revision: app.revision, assignments }),
        });
        setNotice("Application scopes saved.");
      } else {
        const bclUri = String(form.get("backchannel_logout_uri") ?? "").trim();
        await api(path, {
          method: "PATCH",
          body: JSON.stringify({
            expected_revision: app.revision,
            redirect_uris: readUris("redirect_uris"),
            post_logout_redirect_uris: readUris("post_logout_redirect_uris"),
            backchannel_logout_uri: bclUri || null,
          }),
        });
        setNotice("Application redirects saved.");
      }
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Application update failed.");
    }
  };
  const currentEnvironment = data?.environments?.environments.find((item) => item.id === realm);
  const searchTerm = search.trim().toLowerCase();
  const matchingSubmenuItems = (parent: Section) =>
    (submenus[parent] ?? []).filter((item) => tx(item.label).toLowerCase().includes(searchTerm));
  const visibleGroups = sectionGroups
    .map((group) => ({
      ...group,
      sections: group.sections.filter((item) =>
        submenus[item]
          ? tx(sections[item]).toLowerCase().includes(searchTerm) || matchingSubmenuItems(item).length > 0
          : !submenuParentOf(item) && tx(sections[item]).toLowerCase().includes(searchTerm),
      ),
    }))
    .filter((group) => group.sections.length > 0);
  const renderSubmenu = (parent: Section) => {
    const matching = matchingSubmenuItems(parent);
    const childActive = submenus[parent]?.some((child) => child.section === section) ?? false;
    // While searching, show matching sub-items regardless of the remembered toggle state.
    const expanded = !railMode && (searchTerm !== "" ? matching.length > 0 : Boolean(openSubmenus[parent]));
    return (
      <Box key={parent} sx={{ width: "100%", minWidth: 0, flexShrink: 0 }}>
        <Box
          sx={{
            position: "relative",
            display: "flex",
            alignItems: "center",
            minHeight: 42,
            borderRadius: 1.5,
            transition: "background-color 150ms ease",
            bgcolor: childActive || expanded ? identityColors.onDarkTint : "transparent",
            "&:hover": { bgcolor: identityColors.onDarkHover },
            "& > .MuiListItemButton-root:hover, & > .MuiListItemButton-root.Mui-selected": {
              bgcolor: "transparent",
            },
          }}
        >
          <ListItemButton
            component={Link}
            href={sectionHref(parent)}
            aria-label={tx(sections[parent])}
            title={railMode ? tx(sections[parent]) : undefined}
            onClick={() => {
              setSearch("");
              setOpenSubmenus((open) => ({ ...open, [parent]: true }));
              setNotice("");
              setMobileMenuOpen(false);
            }}
            sx={{
              minHeight: 42,
              flex: 1,
              borderRadius: 1.5,
              pl: railMode ? 1 : 1.25,
              pr: railMode ? 1 : 0.5,
              justifyContent: railMode ? "center" : "flex-start",
              ...(childActive ? { color: identityColors.paper } : {}),
            }}
          >
            <ListItemIcon>{sectionIcons[parent]}</ListItemIcon>
            {!railMode ? <ListItemText
              primary={tx(sections[parent])}
              sx={{
                "& .MuiListItemText-primary": {
                  fontSize: 14,
                  fontWeight: childActive ? 650 : 500,
                },
              }}
            /> : null}
            {!railMode && planned[parent] ? (
              <Chip
                label={tx("Planned")}
                size="small"
                variant="outlined"
                sx={{ fontSize: 10, height: 22, "& .MuiChip-label": { px: 0.75 } }}
              />
            ) : null}
          </ListItemButton>
          <IconButton
            aria-label={tx(`Toggle ${sections[parent]} submenu`)}
            aria-expanded={expanded}
            aria-controls={`${parent}-submenu`}
            onClick={() => setOpenSubmenus((open) => ({ ...open, [parent]: !open[parent] }))}
            disabled={search.trim() !== ""}
            size="small"
            sx={{
              display: railMode ? "none" : "inline-flex",
              mr: 0.5,
              width: 32,
              height: 32,
              borderRadius: 1.25,
              color: identityColors.onDarkMuted,
              "&:hover": { bgcolor: identityColors.onDarkHover, color: identityColors.paper },
              "&.Mui-disabled": { color: identityColors.onDarkMuted, opacity: 0.6 },
              "&.Mui-focusVisible": {
                outline: `2px solid ${identityColors.mint}`,
                outlineOffset: 1,
              },
            }}
          >
            <ExpandMoreRounded
              fontSize="small"
              sx={{
                transition: "transform 200ms ease",
                transform: expanded ? "rotate(180deg)" : "none",
                "@media (prefers-reduced-motion: reduce)": { transition: "none" },
              }}
            />
          </IconButton>
        </Box>
        <Collapse in={expanded} timeout={reducedMotion ? 0 : 200} unmountOnExit>
          <Box
            id={`${parent}-submenu`}
            role="group"
            aria-label={tx(`${sections[parent]} submenu`)}
            sx={{
              position: "relative",
              display: "flex",
              flexDirection: "column",
              gap: 0.25,
              ml: 2.5,
              pl: 1.5,
              pt: 0.5,
              pb: 0.75,
              "&::before": {
                content: '""',
                position: "absolute",
                left: 0,
                top: 4,
                bottom: 10,
                width: "1px",
                bgcolor: identityColors.onDarkDivider,
              },
            }}
          >
            {matching.map((child) => {
              const active = section === child.section;
              return (
                <ListItemButton
                  key={child.section}
                  component={Link}
                  href={sectionHref(child.section)}
                  aria-label={tx(child.label)}
                  selected={active}
                  aria-current={active ? "page" : undefined}
                  onClick={() => {
                    setSearch("");
                    setOpenSubmenus((open) => ({ ...open, [parent]: true }));
                    setNotice("");
                    setMobileMenuOpen(false);
                  }}
                  sx={{
                    minHeight: 38,
                    borderRadius: 1.25,
                    px: 1,
                    overflow: "visible",
                    // Rail marker: a mint pill on the guide line marks the current page.
                    "&::before": {
                      content: '""',
                      position: "absolute",
                      left: -14,
                      top: "50%",
                      width: 5,
                      height: 5,
                      borderRadius: "50%",
                      transform: "translate(-2px, -50%)",
                      bgcolor: identityColors.onDarkBorder,
                      transition: "height 150ms ease, background-color 150ms ease",
                    },
                    "&:hover::before": { bgcolor: identityColors.onDarkMuted },
                    "&.Mui-selected::before": {
                      left: -14,
                      top: "50%",
                      bottom: "auto",
                      width: 5,
                      height: 18,
                      borderRadius: 3,
                      bgcolor: identityColors.mint,
                    },
                    "&.Mui-selected, &.Mui-selected:hover": {
                      bgcolor: identityColors.onDarkHover,
                      color: identityColors.mint,
                    },
                  }}
                >
                  <ListItemIcon sx={{ minWidth: 28, "& .MuiSvgIcon-root": { fontSize: 17 } }}>
                    {child.icon}
                  </ListItemIcon>
                  <ListItemText
                    primary={tx(child.label)}
                    sx={{
                      my: 0,
                      "& .MuiListItemText-primary": {
                        fontSize: 13,
                        lineHeight: 1.35,
                        fontWeight: active ? 650 : 500,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      },
                    }}
                  />
                  {planned[child.section] ? (
                    <Chip
                      label={tx("Planned")}
                      size="small"
                      variant="outlined"
                      sx={{ fontSize: 9, height: 20, "& .MuiChip-label": { px: 0.625 } }}
                    />
                  ) : null}
                </ListItemButton>
              );
            })}
          </Box>
        </Collapse>
      </Box>
    );
  };
  if (!data) {
    const requiresSignIn = error?.status === 401;
    const forbidden = error?.status === 403;
    return (
      <Box
        sx={{
          minHeight: "calc(100dvh - 48px)",
          display: "grid",
          placeItems: "center",
          bgcolor: identityColors.background,
          color: identityColors.ink,
          px: 2,
        }}
      >
        <Paper
          variant="outlined"
          sx={{
            width: "min(100%, 520px)",
            p: { xs: 3, sm: 4 },
            bgcolor: identityColors.paper,
            color: identityColors.ink,
            borderColor: identityColors.border,
          }}
        >
          <Typography component="h1" variant="h4">
            {loading
              ? tx("Checking workspace access")
              : requiresSignIn
                ? tx("Sign in to your workspace")
                : forbidden
                  ? tx("Workspace access required")
                  : tx("Workspace unavailable")}
          </Typography>
          <Typography color="text.secondary" sx={{ mt: 1.5 }}>
            {loading
              ? tx("Verifying your signed-in session and workspace permissions…")
              : requiresSignIn
                ? tx("Your session is missing or expired. Sign in to continue.")
                : forbidden
                  ? tx("This account is not allowed to manage this workspace.")
                  : (error?.message ?? "Workspace data could not be loaded.")}
          </Typography>
          {loading ? <CircularProgress size={24} aria-label={tx("Verifying access")} sx={{ mt: 2 }} /> : null}
          {!loading ? (
            <Button
              component={Link}
              variant="contained"
              sx={{ mt: 2 }}
              href={
                requiresSignIn
                  ? `/login?${new URLSearchParams({ return_to: `/dashboard?realm=${realm}` })}`
                  : "/workspaces"
              }
            >
              {requiresSignIn ? tx("Sign in") : tx("Back to workspaces")}
            </Button>
          ) : null}
        </Paper>
      </Box>
    );
  }
  return (
    <Box
      sx={{
        minHeight: "calc(100dvh - 48px)",
        bgcolor: identityColors.background,
        color: identityColors.ink,
        colorScheme: "light",
      }}
    >
      <Box
        component="a"
        href="#workspace-content"
        sx={{
          position: "absolute",
          left: -10000,
          top: "auto",
          width: 1,
          height: 1,
          overflow: "hidden",
          "&:focus": {
            left: 16,
            top: 8,
            width: "auto",
            height: "auto",
            zIndex: 1400,
            p: 1.5,
            bgcolor: identityColors.paper,
            borderRadius: 1,
          },
        }}
      >
        {tx("Skip to workspace content")}
      </Box>
      <AppBar
        position="relative"
        color="inherit"
        sx={{
          ml: desktopDrawer ? (sidebarCollapsed ? "72px" : "264px") : 0,
          width: desktopDrawer
            ? `calc(100% - ${sidebarCollapsed ? "72px" : "264px"})`
            : "100%",
          borderBottom: 1,
          borderColor: identityColors.border,
          bgcolor: identityColors.paper,
          color: identityColors.ink,
        }}
      >
        <Toolbar
          disableGutters
          sx={{
            width: "100%",
            minWidth: 0,
            px: { xs: 2, sm: 3 },
            py: 1,
            minHeight: "68px !important",
            flexWrap: "wrap",
            justifyContent: "space-between",
            gap: 1,
          }}
        >
          <IconButton
            aria-label={tx("Toggle navigation")}
            aria-controls="workspace-navigation"
            aria-expanded={desktopDrawer ? !sidebarCollapsed : mobileMenuOpen}
            sx={{ color: "inherit", flexShrink: 0, display: { xs: "inline-flex", sm: "none" } }}
            onClick={() => {
              setMobileMenuOpen((open) => !open);
            }}
          >
            {mobileMenuOpen ? <CloseRounded /> : <MenuRounded />}
          </IconButton>
          <Link
            href={landingUrl()}
            style={{
              display: "inline-flex",
              minHeight: 44,
              alignItems: "center",
              color: "inherit",
              textDecoration: "none",
              fontWeight: 750,
              fontSize: "1.15rem",
              letterSpacing: "-.03em",
            }}
          >
            {tx("Identity")}
          </Link>
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              justifyContent: "flex-end",
              gap: 1,
              flexWrap: "wrap",
              minWidth: 0,
              width: { xs: "100%", sm: "auto" },
              flex: { xs: "1 1 100%", sm: "0 1 auto" },
            }}
          >
            {data?.environments && currentEnvironment ? (
              <WorkspaceEnvironmentSwitcher
                environments={data.environments}
                currentEnvironment={currentEnvironment}
                realm={realm}
                section={section}
              />
            ) : null}
            {data?.summary && !loading ? (
              <WorkspaceNotifications summary={data.summary} billingHref={sectionHref("billing")} />
            ) : null}
            <Button
              component={Link}
              href="/swagger-ui/"
              variant="outlined"
              color="inherit"
              sx={{ display: { xs: "none", sm: "inline-flex" } }}
            >
              {tx("API docs")}
            </Button>
            <IconButton
              component={Link}
              href={`/realms/${realm}/console/account`}
              aria-label={tx("Account profile")}
              sx={{ p: 0.25 }}
            >
              <Avatar
                sx={{
                  width: 36,
                  height: 36,
                  bgcolor: identityColors.primaryDark,
                  color: identityColors.mint,
                }}
              >
                <ManageAccountsRounded fontSize="small" />
              </Avatar>
            </IconButton>
          </Box>
        </Toolbar>
      </AppBar>
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: desktopDrawer ? (sidebarCollapsed ? "72px minmax(0,1fr)" : "264px minmax(0,1fr)") : "minmax(0,1fr)",
          transition: reducedMotion ? "none" : "grid-template-columns 180ms ease",
        }}
      >
        {desktopDrawer || mobileMenuOpen ? (
          <Drawer
            id="workspace-navigation"
            component="aside"
            variant={desktopDrawer ? "permanent" : "temporary"}
            open={desktopDrawer || mobileMenuOpen}
            onClose={() => setMobileMenuOpen(false)}
            sx={{
              width: desktopDrawer ? (sidebarCollapsed ? 72 : 264) : 288,
              flexShrink: 0,
              "& .MuiDrawer-paper": {
                boxSizing: "border-box",
                width: desktopDrawer ? (sidebarCollapsed ? 72 : 264) : 288,
                top: `${LANGUAGE_BAR_HEIGHT}px`,
                height: `calc(100dvh - ${LANGUAGE_BAR_HEIGHT}px)`,
                display: "flex",
                flexDirection: "column",
                overflow: "hidden",
                bgcolor: identityColors.forest,
                color: identityColors.paper,
                border: 0,
                backgroundImage: "none",
                transition: reducedMotion ? "none" : "width 180ms ease",
              },
              "& .MuiListItemButton-root": {
                position: "relative",
                color: identityColors.onDarkMuted,
                transition: "background-color 150ms ease, color 150ms ease",
                "&:hover": { bgcolor: identityColors.onDarkHover, color: identityColors.paper },
                "&.Mui-selected, &.Mui-selected:hover": {
                  bgcolor: identityColors.onDarkHover,
                  color: identityColors.paper,
                },
                "&.Mui-selected::before": {
                  content: '""',
                  position: "absolute",
                  left: 0,
                  top: 10,
                  bottom: 10,
                  width: 3,
                  borderRadius: 2,
                  bgcolor: identityColors.mint,
                },
                "&.Mui-focusVisible": { outline: `2px solid ${identityColors.mint}`, outlineOffset: 1 },
              },
              "& .MuiListItemIcon-root": {
                color: "inherit",
                minWidth: railMode ? 0 : 36,
                justifyContent: "center",
              },
              "& .MuiListItemText-primary": { color: "inherit" },
              "& .MuiListItemText-secondary": { color: identityColors.onDarkMuted },
              "& .MuiInputBase-root": { color: identityColors.paper, bgcolor: identityColors.onDarkTint },
              "& .MuiOutlinedInput-notchedOutline": { borderColor: identityColors.onDarkBorder },
              "& .MuiInputBase-root:hover .MuiOutlinedInput-notchedOutline": {
                borderColor: identityColors.onDarkMuted,
              },
              "& .MuiInputBase-root.Mui-focused .MuiOutlinedInput-notchedOutline": {
                borderColor: identityColors.mint,
              },
              "& .MuiInputLabel-root": { color: identityColors.onDarkMuted },
              "& .MuiInputLabel-root.Mui-focused": { color: identityColors.mint },
              "& .MuiSvgIcon-root": { color: "inherit" },
              "& .MuiChip-root": {
                color: identityColors.onDarkMuted,
                borderColor: identityColors.onDarkBorder,
                bgcolor: "transparent",
              },
            }}
          >
            <Box
              sx={{
                minHeight: 68,
                display: "flex",
                alignItems: "center",
                justifyContent: desktopDrawer && railMode ? "center" : "flex-start",
                px: desktopDrawer && railMode ? 1.5 : 2,
                borderBottom: 1,
                borderColor: identityColors.onDarkDivider,
                flexShrink: 0,
              }}
            >
              <Tooltip
                title={desktopDrawer && railMode ? tx("Expand navigation") : ""}
                placement="right"
                disableHoverListener={!desktopDrawer || !railMode}
              >
                <IconButton
                  aria-label={tx("Toggle navigation")}
                  aria-controls="workspace-navigation"
                  aria-expanded={desktopDrawer ? !sidebarCollapsed : mobileMenuOpen}
                  onClick={() => {
                    if (desktopDrawer) setSidebarCollapsed((collapsed) => !collapsed);
                    else setMobileMenuOpen(false);
                  }}
                  sx={{ color: identityColors.paper, width: 44, height: 44 }}
                >
                  {desktopDrawer ? <MenuRounded /> : <CloseRounded />}
                </IconButton>
              </Tooltip>
            </Box>
            <Box sx={{ position: "relative", px: railMode ? 1 : 2.25, pt: 2.25, pb: 1.75 }}>
              <Box
                aria-hidden="true"
                sx={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  right: 0,
                  height: 3,
                  bgcolor:
                    currentEnvironment?.environment === "production"
                      ? identityColors.warningLight
                      : identityColors.mint,
                }}
              />
              {!railMode ? <Typography
                sx={{
                  fontSize: 15,
                  fontWeight: 700,
                  letterSpacing: "-.01em",
                  color: identityColors.paper,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {data?.scope.name ?? data?.environments?.tenant ?? tx("Workspace")}
              </Typography> : null}
              {!railMode ? <Typography
                component="p"
                sx={{
                  mt: 0.5,
                  display: "flex",
                  alignItems: "center",
                  gap: 1,
                  fontSize: 12.5,
                  color: identityColors.onDarkMuted,
                }}
              >
                <Box
                  component="span"
                  aria-hidden="true"
                  sx={{
                    width: 7,
                    height: 7,
                    borderRadius: "50%",
                    flexShrink: 0,
                    bgcolor:
                      currentEnvironment?.environment === "production"
                        ? identityColors.warningLight
                        : identityColors.mint,
                  }}
                />
                <Box
                  component="span"
                  sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                >
                  {currentEnvironment
                    ? currentEnvironment.name === environmentLabel(currentEnvironment.environment)
                      ? environmentLabel(currentEnvironment.environment)
                      : `${currentEnvironment.name}, ${environmentLabel(currentEnvironment.environment)}`
                    : tx("Buyer workspace")}
                </Box>
              </Typography> : null}
              {!railMode ? <TextField
                type="search"
                label={tx("Find a section")}
                size="small"
                fullWidth
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                sx={{ mt: 2 }}
              /> : null}
            </Box>
            <Box
              component="nav"
              aria-label={tx("Workspace sections")}
              sx={{
                px: railMode ? 1 : 1.25,
                pb: 1.5,
                display: "flex",
                flex: 1,
                flexDirection: "column",
                gap: 2,
                minHeight: 0,
                overflowX: "hidden",
                overflowY: "auto",
                overscrollBehavior: "contain",
              }}
            >
              {visibleGroups.map((group) => (
                <Box
                  component="section"
                  aria-label={tx(group.label)}
                  key={tx(group.label)}
                  sx={{ minWidth: 0, flexShrink: 0 }}
                >
                  {!railMode ? <Typography
                    component="p"
                    sx={{
                      px: 1.25,
                      pb: 0.75,
                      fontSize: 11,
                      letterSpacing: ".08em",
                      lineHeight: 1.5,
                      fontWeight: 700,
                      color: identityColors.onDarkMuted,
                      opacity: 0.8,
                    }}
                  >
                    {tx(group.label)}
                  </Typography> : null}
                  <Box sx={{ display: "flex", flexDirection: "column", gap: 0.375 }}>
                    {group.sections.map((item) =>
                      submenus[item] ? (
                        renderSubmenu(item)
                      ) : (
                        <Tooltip key={item} title={railMode ? tx(sections[item]) : ""} placement="right" disableHoverListener={!railMode}>
                          <ListItemButton
                            component={Link}
                            href={sectionHref(item)}
                            aria-label={tx(sections[item])}
                            selected={section === item}
                            onClick={() => {
                              setSearch("");
                              setNotice("");
                              setMobileMenuOpen(false);
                            }}
                            sx={{
                              minHeight: 44,
                              width: "100%",
                              flexShrink: 0,
                              borderRadius: 1.5,
                              px: railMode ? 1 : 1.25,
                              justifyContent: railMode ? "center" : "flex-start",
                            }}
                          >
                            <ListItemIcon>{sectionIcons[item]}</ListItemIcon>
                            {!railMode ? <ListItemText
                              primary={tx(sections[item])}
                              sx={{
                                "& .MuiListItemText-primary": {
                                  fontSize: 14,
                                  fontWeight: section === item ? 650 : 500,
                                },
                              }}
                            /> : null}
                            {!railMode && planned[item] ? (
                              <Chip
                                label={tx("Planned")}
                                size="small"
                                variant="outlined"
                                sx={{ fontSize: 10, height: 22, "& .MuiChip-label": { px: 0.75 } }}
                              />
                            ) : null}
                          </ListItemButton>
                        </Tooltip>
                      ),
                    )}
                  </Box>
                </Box>
              ))}
              {visibleGroups.length === 0 ? (
                <Typography role="status" variant="body2" sx={{ p: 1.5, color: identityColors.onDarkMuted }}>
                  {tx("No matching sections.")}
                </Typography>
              ) : null}
            </Box>
            <Box sx={{ p: 1.25, borderTop: 1, borderColor: identityColors.onDarkDivider }}>
              <Tooltip title={railMode ? tx("Account settings") : ""} placement="right" disableHoverListener={!railMode}>
              <ListItemButton
                component={Link}
                href={`/realms/${realm}/console/account`}
                aria-label={railMode ? tx("Account settings") : undefined}
                sx={{ minHeight: railMode ? 48 : 60, borderRadius: 1.5, px: railMode ? 0 : 1.25, justifyContent: railMode ? "center" : "flex-start" }}
              >
                <Avatar
                  sx={{
                    width: 36,
                    height: 36,
                    bgcolor: identityColors.forestLight,
                    color: identityColors.mint,
                    mr: railMode ? 0 : 1.25,
                  }}
                >
                  <ManageAccountsRounded fontSize="small" />
                </Avatar>
                {!railMode ? <ListItemText
                  primary={tx("Account settings")}
                  secondary={tx("Profile and sign-in")}
                  sx={{
                    "& .MuiListItemText-primary": { fontSize: 13.5, fontWeight: 650 },
                    "& .MuiListItemText-secondary": { fontSize: 12 },
                  }}
                /> : null}
              </ListItemButton>
              </Tooltip>
            </Box>
          </Drawer>
        ) : null}
        <Box
          component="main"
          id="workspace-content"
          tabIndex={-1}
          sx={{ minWidth: 0, px: { xs: 2, sm: 3.5, lg: 4.5 }, pb: 6, pt: { xs: 3, lg: 4 } }}
        >
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 2,
              flexWrap: "wrap",
              mb: 3,
            }}
          >
            <Typography component="h1" variant="h2" sx={{ fontSize: { xs: "1.8rem", sm: "2rem" } }}>
              {tx(
                submenus[submenuParentOf(section) ?? section]?.find((child) => child.section === section)
                  ?.label ?? sections[section],
              )}
            </Typography>
            <Button variant="outlined" color="inherit" onClick={() => void load()} type="button">
              {tx("Refresh")}
            </Button>
          </Box>
          {notice ? (
            <Alert severity="info" role="status" sx={{ mb: 2 }}>
              {tx(notice)}
            </Alert>
          ) : null}
          {/* A refresh keeps the current section mounted, so its dialogs and notices survive. */}
          {loading && !data ? (
            <Paper variant="outlined" role="status" sx={{ p: 2.5, color: identityColors.muted }}>
              {tx("Loading authorized workspace data…")}
            </Paper>
          ) : error?.status === 401 ? (
            <Paper variant="outlined" sx={{ p: 3 }}>
              <Typography variant="h5">{tx("Sign in to your workspace")}</Typography>
              <Button
                component={Link}
                variant="contained"
                sx={{ mt: 2 }}
                href={`/login?${new URLSearchParams({ return_to: `/dashboard?realm=${realm}` })}`}
              >
                {tx("Sign in")}
              </Button>
            </Paper>
          ) : error ? (
            <Alert severity="error" role="alert">
              <Typography sx={{ fontWeight: 700 }}>
                {error.status === 403 ? tx("Access not available") : tx("Workspace data could not be loaded")}
              </Typography>
              {error.message}
            </Alert>
          ) : data && section === "settings" && data.environments ? (
            <WorkspaceEnvironmentSettings
              environments={data.environments}
              currentEnvironment={currentEnvironment}
            />
          ) : data ? (
            <Body
              realm={realm}
              section={section}
              sectionHref={sectionHref}
              data={data}
              choosePlan={choosePlan}
              updateApplication={updateApplication}
              selectedApplication={requestedApplication}
              reload={load}
            />
          ) : null}
        </Box>
      </Box>
    </Box>
  );
}
function Body({
  realm,
  section,
  sectionHref,
  data,
  choosePlan,
  updateApplication,
  selectedApplication,
  reload,
}: {
  realm: string;
  section: Section;
  sectionHref: (target: Section) => string;
  data: Workspace;
  choosePlan: (plan: string) => Promise<void>;
  selectedApplication?: string;
  reload: () => Promise<void>;
  updateApplication: (
    event: FormEvent<HTMLFormElement>,
    app: Application,
    action: ApplicationAction,
  ) => Promise<void>;
}) {
  const tx = useText();

  if (section === "activity") return <Activity realm={realm} />;
  if (section === "authentication") return <AuthenticationSettings realm={realm} />;
  if (section === "security")
    return <SecuritySettings realm={realm} summary={data.summary} sectionHref={sectionHref} />;
  if (section === "branding") return <BrandingSettings realm={realm} />;
  if (section === "actions") return <ActionsConsole realm={realm} />;
  if (section === "action-forms") return <FormsConsole realm={realm} />;
  if (section === "action-library") return <ActionsLibrary realm={realm} sectionHref={sectionHref} />;
  if (section === "action-code") return <CodeActionsConsole realm={realm} />;
  if (section === "streams") return <EventStreamsConsole realm={realm} />;
  const plannedDetail = planned[section];
  if (plannedDetail) return <Locked title={tx(sections[section])} detail={tx(plannedDetail)} />;
  if (
    !data.summary &&
    ["home", "applications", "apis", "sso", "application-profile", "billing"].includes(section)
  ) {
    return (
      <Box
        component="section"
        sx={{
          borderRadius: "16px",
          borderWidth: "1px",
          borderStyle: "solid",
          borderColor: identityColors.border,
          backgroundColor: identityColors.paper,
          p: 3,
        }}
      >
        <Box component="h2" sx={{ fontWeight: 600, color: identityColors.ink }}>
          {tx("Workspace owner access required")}
        </Box>
        <Box component="p" sx={{ mt: 1, fontSize: "0.875rem", color: identityColors.muted }}>
          {tx("Contact a workspace owner for access to applications, usage, and subscription controls.")}
        </Box>
      </Box>
    );
  }
  if (section === "home" && data.summary) {
    const summary = data.summary;
    const hasApplication = Boolean(data.applications?.length);
    return (
      <Box component="div" sx={{ "& > :not([hidden]) ~ :not([hidden])": { marginTop: 2.5 } }}>
        <Box
          component="section"
          sx={{
            borderRadius: "16px",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: identityColors.warning,
            backgroundColor: identityColors.paper,
            p: 2.5,
          }}
        >
          <Box component="h2" sx={{ fontWeight: 600, color: identityColors.ink }}>
            {tx("Current plan · ")}
            {summary.effective_plan}
          </Box>
          <Box component="p" sx={{ mt: 0.5, fontSize: "0.875rem", color: identityColors.muted }}>
            {tx("Selected plan · ")}
            {summary.selected_plan}
            {tx(". Status · ")}
            {summary.subscription_state.replaceAll("_", " ")}
            {tx(". Plan requests are reviewed manually. Payment collection is unavailable.")}
          </Box>
          <Box
            component="a"
            sx={{
              mt: 1.5,
              display: "inline-flex",
              minHeight: 5.5,
              alignItems: "center",
              borderRadius: "8px",
              borderWidth: "1px",
              borderStyle: "solid",
              borderColor: identityColors.border,
              px: 2,
              fontSize: "0.875rem",
              fontWeight: 600,
            }}
            href={sectionHref("billing")}
          >
            {tx("View plans and usage")}
          </Box>
        </Box>
        <Box
          component="section"
          sx={{
            borderRadius: "16px",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: identityColors.border,
            backgroundColor: identityColors.paper,
            p: 2.5,
            "@media (min-width:600px)": { p: 3 },
          }}
        >
          <Box component="h2" sx={{ fontSize: "1.125rem", fontWeight: 600, color: identityColors.ink }}>
            {tx("Launch checklist")}
          </Box>
          <Box component="p" sx={{ mt: 0.5, fontSize: "0.875rem", color: identityColors.muted }}>
            {hasApplication
              ? tx("Application registered in this workspace.")
              : tx("Start by registering an application in this workspace.")}
          </Box>
          <Box
            component="div"
            sx={{
              mt: 2,
              "& > :not(:first-of-type)": { borderTop: `1px solid ${identityColors.border}` },
              borderColor: identityColors.border,
            }}
          >
            <details open>
              <Box
                component="summary"
                sx={{ minHeight: 5.5, cursor: "pointer", py: 1.5, fontSize: "0.875rem", fontWeight: 600 }}
              >
                {tx("Build your integration")}
              </Box>
              <Box
                component="ul"
                sx={{
                  mb: 1.5,
                  listStyleType: "disc",
                  "& > :not([hidden]) ~ :not([hidden])": { marginTop: 1 },
                  pl: 3,
                  fontSize: "0.875rem",
                  color: identityColors.muted,
                }}
              >
                <li>{tx("Review your selected and effective plans.")}</li>
                <li>
                  {hasApplication
                    ? tx("Application registration complete")
                    : tx("Application registration pending")}
                </li>
                <li>{tx("Configure login and verify an authorization code flow with PKCE.")}</li>
              </Box>
              <Box
                component="a"
                sx={{
                  mb: 1.5,
                  display: "inline-flex",
                  minHeight: 5.5,
                  alignItems: "center",
                  borderRadius: "8px",
                  backgroundColor: identityColors.primary,
                  px: 2,
                  fontSize: "0.875rem",
                  fontWeight: 600,
                  color: identityColors.paper,
                  "&:hover": { backgroundColor: identityColors.primaryDark },
                }}
                href={sectionHref("applications")}
              >
                {hasApplication ? tx("View applications") : tx("Create application")}
              </Box>
            </details>
            <details>
              <Box
                component="summary"
                sx={{ minHeight: 5.5, cursor: "pointer", py: 1.5, fontSize: "0.875rem", fontWeight: 600 }}
              >
                {tx("Level up your integration")}
              </Box>
              <Box component="p" sx={{ pb: 1.5, fontSize: "0.875rem", color: identityColors.muted }}>
                {tx(
                  "Invite teammates, configure organization membership, and review sign-in and branding requirements.",
                )}
              </Box>
            </details>
            <details>
              <Box
                component="summary"
                sx={{ minHeight: 5.5, cursor: "pointer", py: 1.5, fontSize: "0.875rem", fontWeight: 600 }}
              >
                {tx("Take it to production")}
              </Box>
              <Box component="p" sx={{ pb: 1.5, fontSize: "0.875rem", color: identityColors.muted }}>
                {tx(
                  "Review security policy, monitoring, and domain verification before using this environment with production data.",
                )}
              </Box>
              <Box
                component="a"
                sx={{
                  mb: 1.5,
                  display: "inline-flex",
                  minHeight: 5.5,
                  alignItems: "center",
                  borderRadius: "8px",
                  borderWidth: "1px",
                  borderStyle: "solid",
                  borderColor: identityColors.border,
                  px: 2,
                  fontSize: "0.875rem",
                  fontWeight: 600,
                }}
                href={sectionHref("settings")}
              >
                {tx("View workspace environments")}
              </Box>
            </details>
          </Box>
        </Box>
        <Box
          component="div"
          sx={{
            display: "grid",
            gap: 2,
            "@media (min-width:600px)": { gridTemplateColumns: "repeat(2, minmax(0, 1fr))" },
            "@media (min-width:1536px)": { gridTemplateColumns: "repeat(4, minmax(0, 1fr))" },
          }}
        >
          <Metric
            label={tx("Monthly active users")}
            value={`${summary.mau} / ${summary.mau_quota.toLocaleString(tx.locale)}`}
            detail={tx("Draft target only; current plans do not enforce this limit")}
          />
          <Metric
            label={tx("Applications")}
            value={String(data.applications?.length ?? 0)}
            detail={tx("Registered in this workspace")}
          />
          <Metric
            label={tx("Organizations")}
            value={String(summary.organizations)}
            detail={tx("Tenant-wide hierarchy count")}
          />
          <Metric
            label={tx("Security events")}
            value={String(summary.recent_security_events)}
            detail={tx("Relevant events in the past 7 days")}
          />
        </Box>
      </Box>
    );
  }
  if (section === "applications" && data.summary)
    return (
      <ApplicationsPage
        realm={realm}
        applications={data.applications ?? []}
        summary={data.summary}
        selectedId={selectedApplication}
        listHref={sectionHref("applications")}
        applicationHref={(id) => `${sectionHref("applications")}&${new URLSearchParams({ app: id })}`}
        billingHref={sectionHref("billing")}
        reload={reload}
        controls={(app) => (
          <ApplicationControls
            key={app.revision}
            realm={realm}
            app={app}
            catalog={data.catalog}
            update={updateApplication}
            expanded
          />
        )}
      />
    );
  if (section === "apis")
    return (
      <Box component="div" sx={{ "& > :not([hidden]) ~ :not([hidden])": { marginTop: 2.5 } }}>
        <Box
          component="section"
          sx={{
            borderRadius: "16px",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: identityColors.border,
            backgroundColor: identityColors.paper,
            p: 2.5,
            "@media (min-width:600px)": { p: 3 },
          }}
        >
          <Box component="h2" sx={{ fontSize: "1.125rem", fontWeight: 600, color: identityColors.ink }}>
            {tx("API access")}
          </Box>
          <Box
            component="p"
            sx={{
              mt: 1,
              maxWidth: "48rem",
              fontSize: "0.875rem",
              lineHeight: "1.5rem",
              color: identityColors.muted,
            }}
          >
            {tx(
              "Applications use OAuth authorization code with PKCE to receive user access tokens. This workspace currently models API access through enabled OAuth applications; it does not have a separate API resource-server registry.",
            )}
          </Box>
          <Box
            component="a"
            sx={{
              mt: 2,
              display: "inline-flex",
              minHeight: 5.5,
              alignItems: "center",
              borderRadius: "8px",
              borderWidth: "1px",
              borderStyle: "solid",
              borderColor: identityColors.border,
              px: 2,
              fontSize: "0.875rem",
              fontWeight: 600,
            }}
            href="/swagger-ui/"
          >
            {tx("Open API documentation")}
          </Box>
        </Box>
        {data.applications?.map((app) => (
          <Box
            component="article"
            key={app.id}
            sx={{
              borderRadius: "16px",
              borderWidth: "1px",
              borderStyle: "solid",
              borderColor: identityColors.border,
              backgroundColor: identityColors.paper,
              p: 2.5,
              "@media (min-width:600px)": { p: 3 },
            }}
          >
            <Box
              component="div"
              sx={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 1.5,
              }}
            >
              <div>
                <Box component="h3" sx={{ fontWeight: 600, color: identityColors.ink }}>
                  {app.name}
                </Box>
                <Box component="p" sx={{ mt: 0.5, fontSize: "0.875rem", color: identityColors.muted }}>
                  {app.enabled ? tx("API token requests enabled") : tx("Disabled · token requests blocked")}{" "}
                  {tx("· ")}
                  {app.scope_assignments.length} {tx("assigned scopes")}
                </Box>
              </div>
              <Box
                component="a"
                href={sectionHref("application-profile")}
                sx={{
                  display: "inline-flex",
                  minHeight: 5.5,
                  alignItems: "center",
                  borderRadius: "8px",
                  borderWidth: "1px",
                  borderStyle: "solid",
                  borderColor: identityColors.border,
                  px: 2,
                  fontSize: "0.875rem",
                  fontWeight: 600,
                }}
              >
                {tx("Application profile")}
              </Box>
            </Box>
            {app.enabled ? <ApplicationIntegration realm={realm} app={app} /> : null}
          </Box>
        ))}
        {data.applications?.length === 0 ? (
          <Box
            component="section"
            sx={{
              borderRadius: "12px",
              borderWidth: "1px",
              borderStyle: "solid",
              borderColor: identityColors.border,
              backgroundColor: identityColors.paper,
              p: 2.5,
              fontSize: "0.875rem",
              color: identityColors.muted,
            }}
          >
            {tx("Create an application before configuring API token access. ")}
            <Box
              component="a"
              sx={{ fontWeight: 600, color: identityColors.primary, textDecoration: "underline" }}
              href={sectionHref("applications")}
            >
              {tx("Register application")}
            </Box>
          </Box>
        ) : null}
      </Box>
    );
  if (section === "sso")
    return (
      <Box component="div" sx={{ "& > :not([hidden]) ~ :not([hidden])": { marginTop: 2 } }}>
        <Box
          component="section"
          sx={{
            borderRadius: "16px",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: identityColors.border,
            backgroundColor: identityColors.paper,
            p: 2.5,
          }}
        >
          <Box component="h2" sx={{ fontSize: "1.125rem", fontWeight: 600, color: identityColors.ink }}>
            {tx("Single sign-on integrations")}
          </Box>
          <Box component="p" sx={{ mt: 0.5, fontSize: "0.875rem", color: identityColors.muted }}>
            {tx(
              "Connect an external identity provider with OIDC and assign it to specific applications. This buyer setup currently supports OIDC connections.",
            )}
          </Box>
        </Box>
        <ConnectionsSettings realm={realm} />
      </Box>
    );
  if (section === "application-profile")
    return (
      <Box component="div" sx={{ "& > :not([hidden]) ~ :not([hidden])": { marginTop: 2.5 } }}>
        <Box
          component="section"
          sx={{
            borderRadius: "16px",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: identityColors.border,
            backgroundColor: identityColors.paper,
            p: 2.5,
          }}
        >
          <Box component="h2" sx={{ fontSize: "1.125rem", fontWeight: 600, color: identityColors.ink }}>
            {tx("Application profiles")}
          </Box>
          <Box component="p" sx={{ mt: 0.5, fontSize: "0.875rem", color: identityColors.muted }}>
            {tx(
              "Edit each application’s callback URLs, logout URLs, and assigned scopes. Rotate secrets or delete applications from their settings.",
            )}
          </Box>
        </Box>
        {data.applications?.map((app) => (
          <Box
            component="article"
            key={app.id}
            sx={{
              borderRadius: "16px",
              borderWidth: "1px",
              borderStyle: "solid",
              borderColor: identityColors.border,
              backgroundColor: identityColors.paper,
              p: 2.5,
              "@media (min-width:600px)": { p: 3 },
            }}
          >
            <Box component="h3" sx={{ fontWeight: 600, color: identityColors.ink }}>
              {app.name}
            </Box>
            <Box component="p" sx={{ mt: 0.5, fontSize: "0.875rem", color: identityColors.muted }}>
              {app.confidential ? tx("Confidential") : tx("Public")} {tx("· ")}
              {app.enabled ? tx("Enabled") : tx("Disabled")} {tx("· ")}
              <Box
                component={Link}
                href={`${sectionHref("applications")}&${new URLSearchParams({ app: app.id })}`}
                sx={{ fontWeight: 600, color: identityColors.primary }}
              >
                {tx("Open settings")}
              </Box>
            </Box>
            <ApplicationControls
              key={app.revision}
              realm={realm}
              app={app}
              catalog={data.catalog}
              update={updateApplication}
            />
          </Box>
        ))}
        {data.applications?.length === 0 ? (
          <Box
            component="section"
            sx={{
              borderRadius: "12px",
              borderWidth: "1px",
              borderStyle: "solid",
              borderColor: identityColors.border,
              backgroundColor: identityColors.paper,
              p: 2.5,
              fontSize: "0.875rem",
              color: identityColors.muted,
            }}
          >
            {tx("No application profiles are available. ")}
            <Box
              component="a"
              sx={{ fontWeight: 600, color: identityColors.primary, textDecoration: "underline" }}
              href={sectionHref("applications")}
            >
              {tx("Register an application")}
            </Box>
            {tx(".")}
          </Box>
        ) : null}
      </Box>
    );
  if (section === "users")
    return (
      <Box
        component="section"
        sx={{
          overflow: "hidden",
          borderRadius: "16px",
          borderWidth: "1px",
          borderStyle: "solid",
          borderColor: identityColors.border,
          backgroundColor: identityColors.paper,
        }}
      >
        <Box
          component="div"
          sx={{
            borderBottomWidth: "1px",
            borderStyle: "solid",
            borderColor: identityColors.border,
            p: 2.5,
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 2,
          }}
        >
          <Box>
            <Box component="h2" sx={{ fontWeight: 600, color: identityColors.ink }}>
              {tx("Workspace users")}
            </Box>
            <AdministrationLink realm={realm}>{tx("Open user administration")}</AdministrationLink>
          </Box>
          {data.scope.permissions.some((grant) => grant.permission === "admin:users:manage") ? (
            <InviteUser
              realm={realm}
              organizations={data.organizations}
              rootId={data.scope.organization_id}
              onInvited={reload}
            />
          ) : null}
        </Box>
        <Box component="div" sx={{ overflowX: "auto" }}>
          <Box
            component="table"
            sx={{ width: "100%", minWidth: "600px", textAlign: "left", fontSize: "0.875rem" }}
          >
            <Box
              component="thead"
              sx={{
                backgroundColor: identityColors.surface,
                fontSize: "0.75rem",
                textTransform: "uppercase",
                letterSpacing: ".025em",
                color: identityColors.muted,
              }}
            >
              <tr>
                <Box component="th" sx={{ px: 2.5, py: 1.5 }}>
                  {tx("User")}
                </Box>
                <Box component="th" sx={{ px: 2.5, py: 1.5 }}>
                  {tx("Organizations")}
                </Box>
                <Box component="th" sx={{ px: 2.5, py: 1.5 }}>
                  {tx("Status")}
                </Box>
              </tr>
            </Box>
            <Box
              component="tbody"
              sx={{
                "& > :not(:first-of-type)": { borderTop: `1px solid ${identityColors.border}` },
                borderColor: identityColors.border,
              }}
            >
              {data.users.map((user) => (
                <tr key={user.id}>
                  <Box component="td" sx={{ px: 2.5, py: 2 }}>
                    <b>{user.username}</b>
                    <Box
                      component="span"
                      sx={{ display: "block", fontSize: "0.75rem", color: identityColors.muted }}
                    >
                      {user.email ?? "No email"}
                    </Box>
                  </Box>
                  <Box component="td" sx={{ px: 2.5, py: 2, color: identityColors.muted }}>
                    {user.organizations.join(", ") || "—"}
                  </Box>
                  <Box component="td" sx={{ px: 2.5, py: 2 }}>
                    {!user.enabled
                      ? tx("Disabled")
                      : user.invitation_pending
                        ? tx("Invitation pending")
                        : tx("Enabled")}
                  </Box>
                </tr>
              ))}
            </Box>
          </Box>
        </Box>
      </Box>
    );
  if (section === "organizations")
    return (
      <OrganizationsPage
        realm={realm}
        organizations={data.organizations}
        rootId={data.scope.organization_id}
        canManage={data.scope.permissions.some(
          (grant) => grant.permission === "admin:organizations:manage" && grant.subtree,
        )}
        reload={reload}
        administration={
          <AdministrationLink realm={realm}>{tx("Open organization administration")}</AdministrationLink>
        }
      />
    );
  if (section === "billing" && data.summary) {
    const summary = data.summary;
    const threshold = usageThreshold(summary);
    return (
      <Box component="div" sx={{ "& > :not([hidden]) ~ :not([hidden])": { marginTop: 2.5 } }}>
        <Box
          component="section"
          sx={{
            borderRadius: "16px",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: identityColors.border,
            backgroundColor: identityColors.paper,
            p: 2.5,
          }}
        >
          <Box component="h2" sx={{ fontSize: "1.125rem", fontWeight: 600, color: identityColors.ink }}>
            {tx("Current usage")}
          </Box>
          <Box component="p" sx={{ mt: 1, fontSize: "0.875rem", color: identityColors.muted }}>
            {tx("Effective plan · ")}
            {summary.effective_plan}
            {tx(". Selected plan · ")}
            {summary.selected_plan}
            {tx(".")}
          </Box>
          <Box component="p" sx={{ mt: 1, fontWeight: 600 }}>
            {summary.mau.toLocaleString(tx.locale)} {tx("/ ")}
            {summary.mau_quota.toLocaleString(tx.locale)}{" "}
            {tx("monthly active users · draft target, not enforced")}
          </Box>
          {summary.mau_quota > 0 ? (
            <Box
              component="meter"
              sx={{ mt: 1, height: 2, width: "100%", maxWidth: "32rem" }}
              aria-label={tx("Monthly active user allowance used")}
              min={0}
              max={summary.mau_quota}
              value={Math.min(summary.mau, summary.mau_quota)}
            />
          ) : null}
          {threshold !== null ? (
            <Box component="p" sx={{ mt: 1, fontSize: "0.875rem", color: identityColors.muted }}>
              {tx("Usage has reached ")}
              {threshold}
              {tx("% of the draft plan target. No usage cap is enforced.")}
            </Box>
          ) : null}
        </Box>
        <Box
          component="section"
          sx={{
            borderRadius: "16px",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: identityColors.border,
            backgroundColor: identityColors.paper,
            p: 2.5,
          }}
        >
          <Box component="h2" sx={{ fontSize: "1.125rem", fontWeight: 600, color: identityColors.ink }}>
            {tx("Plans and billing")}
          </Box>
          <Box component="p" sx={{ mt: 0.5, fontSize: "0.875rem", color: identityColors.muted }}>
            {tx(
              "Essentials and Professional use Paddle checkout when the workspace is configured. Access changes only after a verified payment event. Free and Enterprise are recorded as requests for now.",
            )}
          </Box>
          <Box
            component="div"
            sx={{
              mt: 2.5,
              display: "grid",
              gap: 2,
              "@media (min-width:1200px)": { gridTemplateColumns: "repeat(3, minmax(0, 1fr))" },
            }}
          >
            {plans.map((plan) => (
              <Box
                component="article"
                sx={{
                  borderRadius: "12px",
                  borderWidth: "1px",
                  borderStyle: "solid",
                  borderColor: identityColors.border,
                  p: 2.5,
                }}
                key={plan.id}
              >
                <Box component="p" sx={{ fontWeight: 600, color: identityColors.ink }}>
                  {tx(plan.name)}
                </Box>
                <Box
                  component="p"
                  sx={{ mt: 1, fontSize: "1.5rem", fontWeight: 600, color: identityColors.ink }}
                >
                  {plan.quota}
                </Box>
                <Box
                  component="p"
                  sx={{
                    mt: 1.5,
                    minHeight: 6,
                    fontSize: "0.875rem",
                    lineHeight: "1.5rem",
                    color: identityColors.muted,
                  }}
                >
                  {plan.detail}
                </Box>
                <Button
                  sx={{ mt: 2.5, width: "100%" }}
                  onClick={() => void choosePlan(plan.id)}
                  type="button"
                  variant="text"
                >
                  {plan.id === "essentials" || plan.id === "professional"
                    ? `Continue to ${plan.name} checkout`
                    : `Request ${plan.name}`}
                </Button>
              </Box>
            ))}
          </Box>
        </Box>
      </Box>
    );
  }
  return null;
}

function environmentLabel(environment: Environment["environment"]) {
  return { development: "Development", staging: "Stage", uat: "UAT", production: "Production" }[environment];
}

function WorkspaceEnvironmentSettings({
  environments,
  currentEnvironment,
}: {
  environments: Environments;
  currentEnvironment: Environment | undefined;
}) {
  const tx = useText();

  return (
    <Paper variant="outlined" component="section" sx={{ p: { xs: 2.5, sm: 3.5 } }}>
      <Typography component="h2" variant="h5">
        {tx("Workspace environments")}
      </Typography>
      <Typography sx={{ mt: 1, color: "text.secondary" }}>
        {environments.workspace_name} {tx("has ")}
        {environments.environments.length}{" "}
        {tx(
          "configured environments. Choose an environment from the header or add another from workspace settings.",
        )}
      </Typography>
      {currentEnvironment ? (
        <Typography sx={{ mt: 2 }}>
          {tx("Current environment: ")}
          <strong>{tx(environmentLabel(currentEnvironment.environment))}</strong>
        </Typography>
      ) : null}
      <Button component={Link} href={`/workspaces/${environments.workspace_id}`} sx={{ mt: 2 }}>
        {tx("Manage workspace environments")}
      </Button>
    </Paper>
  );
}

/** Redirect, scope, and test-login controls. Secrets and deletion live in the application's settings. */
function ApplicationControls({
  realm,
  app,
  catalog,
  update,
  expanded = false,
}: {
  realm: string;
  catalog: BuyerScope[];
  app: Application;
  update: (event: FormEvent<HTMLFormElement>, app: Application, action: ApplicationAction) => Promise<void>;
  expanded?: boolean;
}) {
  const tx = useText();

  const [pending, setPending] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>, action: ApplicationAction) => {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    try {
      await update(event, app, action);
    } finally {
      setPending(false);
    }
  };
  const interactive = app.application_type !== "machine_to_machine";
  const content = app.enabled ? (
    <>
      {interactive ? (
        <Box
          component="form"
          onSubmit={(event) => void submit(event, "redirects")}
          sx={{ display: "grid", maxWidth: "36rem", gap: 1.5 }}
        >
          <TextField
            label={tx("Callback URLs, one per line")}
            required
            fullWidth
            multiline
            minRows={4}
            name="redirect_uris"
            defaultValue={app.redirect_uris.join("\n")}
          />
          <TextField
            label={tx("Logout URLs, one per line")}
            fullWidth
            multiline
            minRows={3}
            name="post_logout_redirect_uris"
            defaultValue={app.post_logout_redirect_uris.join("\n")}
          />
          <TextField
            label={tx("Back-channel logout URI (HTTPS)")}
            fullWidth
            name="backchannel_logout_uri"
            placeholder="https://rp.example.com/oidc/backchannel-logout"
            defaultValue={app.backchannel_logout_uri ?? ""}
          />
          <Button type="submit" disabled={pending} sx={{ justifySelf: "start" }} variant="text">
            {tx("Save redirects")}
          </Button>
        </Box>
      ) : null}
      {catalog.length ? (
        <Box
          component="form"
          onSubmit={(event) => void submit(event, "scopes")}
          sx={{
            mt: 2,
            display: "grid",
            maxWidth: "36rem",
            gap: 1.5,
            borderTopWidth: "1px",
            borderStyle: "solid",
            borderColor: identityColors.border,
            pt: 1.5,
          }}
        >
          <Box component="h3" sx={{ fontWeight: 600 }}>
            {tx("Scope assignments")}
          </Box>
          <Box component="p" sx={{ color: identityColors.muted }}>
            {tx("Include openid when assigning scopes. Optional scopes are requested by the application.")}
          </Box>
          {catalog.map((scope) => (
            <Box
              component="label"
              key={scope.id}
              sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1.5 }}
            >
              {scope.name}
              <TextField
                select
                size="small"
                label={tx(scope.name)}
                name={scope.id}
                defaultValue={app.scope_assignments.find((item) => item.scope_id === scope.id)?.kind ?? ""}
                sx={{ minWidth: 150 }}
              >
                <MenuItem value="">{tx("Unassigned")}</MenuItem>
                <MenuItem value="default">{tx("Default")}</MenuItem>
                <MenuItem value="optional">{tx("Optional")}</MenuItem>
              </TextField>
            </Box>
          ))}
          <Button type="submit" disabled={pending} sx={{ justifySelf: "start" }} variant="text">
            {tx("Save scopes")}
          </Button>
        </Box>
      ) : (
        <Box component="p" sx={{ mt: 2, color: identityColors.muted }}>
          {tx("This workspace has no configured scope catalog.")}
        </Box>
      )}
      {interactive ? <ApplicationIntegration realm={realm} app={app} /> : null}
    </>
  ) : null;
  if (expanded)
    return (
      <Box
        component="section"
        aria-label={tx("Redirects and scopes")}
        sx={{
          borderRadius: "16px",
          borderWidth: "1px",
          borderStyle: "solid",
          borderColor: identityColors.border,
          backgroundColor: identityColors.paper,
          p: 2.5,
          "@media (min-width:600px)": { p: 3 },
        }}
      >
        <Box component="h3" sx={{ fontWeight: 600, mb: 2 }}>
          {interactive ? tx("Redirects and scopes") : tx("Scopes")}
        </Box>
        {content}
      </Box>
    );
  return (
    <Box component="details" sx={{ mt: 1 }}>
      <Box component="summary" sx={{ minHeight: 5.5, cursor: "pointer", py: 1.5, fontWeight: 600 }}>
        {tx("Manage ")}
        {app.name}
      </Box>
      {content}
    </Box>
  );
}

type ActivityEvent = {
  id: string;
  action: string;
  actor_label: string;
  client_ip: string | null;
  user_agent: string | null;
  recorded_at: string;
};
type ActivityOverview = { users: number; applications: number; api_clients: number; connections: number };

function activityAction(action: string) {
  const labels: Record<string, string> = {
    "session.started": "Signed in",
    "session.revoked": "Signed out",
    "credential.changed_by_user": "Password changed",
    "credential.rotated": "Password updated",
    "application.created": "Application created",
    "application.updated": "Application settings updated",
    "application.disabled": "Application disabled",
    "application.deleted": "Application deleted",
    "environment.promoted": "Environment promoted",
    "environment.rolled_back": "Environment rolled back",
  };
  if (labels[action]) return labels[action];
  return action.replace(/[._]+/g, " ").replace(/^\w/, (character) => character.toUpperCase());
}

function activityBrowser(userAgent: string | null) {
  if (!userAgent) return "Not recorded";
  if (/Edg\//i.test(userAgent)) return "Microsoft Edge";
  if (/OPR\//i.test(userAgent)) return "Opera";
  if (/Firefox\//i.test(userAgent)) return "Firefox";
  if (/Chrome\//i.test(userAgent) || /Chromium\//i.test(userAgent)) return "Chrome";
  if (/Safari\//i.test(userAgent)) return "Safari";
  return "Other browser";
}

function activityDevice(userAgent: string | null) {
  if (!userAgent) return "Not recorded";
  if (/iPhone/i.test(userAgent)) return "iPhone";
  if (/iPad/i.test(userAgent)) return "iPad";
  if (/Android/i.test(userAgent)) return /Mobile/i.test(userAgent) ? "Android phone" : "Android device";
  if (/Macintosh|Mac OS X/i.test(userAgent)) return "Mac";
  if (/Windows/i.test(userAgent)) return "Windows PC";
  if (/Linux/i.test(userAgent)) return "Linux device";
  return "Unknown device";
}

function Activity({ realm }: { realm: string }) {
  const tx = useText();

  const [filters, setFilters] = useState({ days: "7", action: "" });
  const [events, setEvents] = useState<ActivityEvent[] | null>(null);
  const [overview, setOverview] = useState<ActivityOverview | null>(null);
  const [overviewError, setOverviewError] = useState("");
  const [analytics, setAnalytics] = useState<ActivityAnalyticsData | null>(null);
  const [analyticsError, setAnalyticsError] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void api<ActivityOverview>(`/realms/${realm}/buyer-api/activity-summary`, {}, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setOverview(result);
          setOverviewError("");
        }
      })
      .catch((caught) => {
        if (!controller.signal.aborted) {
          setOverviewError(
            caught instanceof DashboardError && caught.status === 403
              ? "Workspace totals require tenant-root audit permission."
              : "Workspace totals could not be loaded.",
          );
        }
      });
    return () => controller.abort();
  }, [realm]);
  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- existing fetch-on-mount loader; tracked for migration to a data-fetching hook.
    setAnalytics(null);
    setAnalyticsError("");
    void api<ActivityAnalyticsData>(`/realms/${realm}/buyer-api/activity-analytics`, {}, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setAnalytics(result);
      })
      .catch((caught) => {
        if (!controller.signal.aborted)
          setAnalyticsError(
            caught instanceof DashboardError && caught.status === 403
              ? "Analytics require workspace audit permission."
              : "Workspace analytics could not be loaded.",
          );
      });
    return () => controller.abort();
  }, [realm]);
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ days: filters.days });
    if (filters.action) query.set("action", filters.action);
    void api<ActivityEvent[]>(`/realms/${realm}/buyer-api/activity?${query}`, {}, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setEvents(result);
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setError(
            error instanceof DashboardError && error.status === 403
              ? "Viewing activity requires workspace audit permission."
              : "Workspace activity could not be loaded.",
          );
      });
    return () => controller.abort();
  }, [realm, filters]);

  return (
    <Box
      component="section"
      sx={{
        borderRadius: "16px",
        borderWidth: "1px",
        borderStyle: "solid",
        borderColor: identityColors.border,
        backgroundColor: identityColors.paper,
        p: 2.5,
      }}
    >
      <Box component="h2" sx={{ fontSize: "1.125rem", fontWeight: 600 }}>
        {tx("Workspace audit activity")}
      </Box>
      <Box component="p" sx={{ mt: 1, fontSize: "0.875rem", color: identityColors.muted }}>
        {tx(
          "Shows up to 100 events from the selected period. Sign-in records include browser, device, and client IP when available from a trusted proxy.",
        )}
      </Box>
      <Box component="section" aria-label={tx("Workspace totals")} sx={{ mt: 2.5 }}>
        {overviewError ? (
          <Box component="p" role="alert" sx={{ fontSize: "0.875rem", color: identityColors.error }}>
            {overviewError}
          </Box>
        ) : !overview ? (
          <Box component="p" role="status" sx={{ fontSize: "0.875rem", color: identityColors.muted }}>
            {tx("Loading workspace totals…")}
          </Box>
        ) : (
          <Box
            component="div"
            sx={{
              display: "grid",
              gap: 2,
              "@media (min-width:600px)": { gridTemplateColumns: "repeat(2, minmax(0, 1fr))" },
              "@media (min-width:1536px)": { gridTemplateColumns: "repeat(4, minmax(0, 1fr))" },
            }}
          >
            <Metric
              label={tx("Users")}
              value={overview.users.toLocaleString(tx.locale)}
              detail={tx("Directory accounts across this workspace")}
            />
            <Metric
              label={tx("Applications")}
              value={overview.applications.toLocaleString(tx.locale)}
              detail={tx("Registered OAuth applications")}
            />
            <Metric
              label={tx("APIs")}
              value={overview.api_clients.toLocaleString(tx.locale)}
              detail={tx("Enabled applications that can request API tokens")}
            />
            <Metric
              label={tx("Connections")}
              value={overview.connections.toLocaleString(tx.locale)}
              detail={tx("Owner-configured identity providers")}
            />
          </Box>
        )}
      </Box>
      <ActivityAnalytics data={analytics} error={analyticsError} />
      <Box
        component="form"
        sx={{ my: 2, display: "flex", flexWrap: "wrap", alignItems: "flex-end", gap: 1.5 }}
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          setEvents(null);
          setError("");
          setFilters({ days: String(form.get("days")), action: String(form.get("action")).trim() });
        }}
      >
        <TextField select label={tx("Time period")} name="days" defaultValue="7" size="small">
          <MenuItem value="1">{tx("Past day")}</MenuItem>
          <MenuItem value="7">{tx("Past 7 days")}</MenuItem>
          <MenuItem value="30">{tx("Past 30 days")}</MenuItem>
        </TextField>
        <TextField
          label={tx("Exact action")}
          name="action"
          size="small"
          slotProps={{ htmlInput: { maxLength: 100 } }}
          placeholder={tx("application.disabled")}
        />
        <Button type="submit" variant="text">
          {tx("Apply filters")}
        </Button>
      </Box>
      {error ? (
        <Box component="p" role="alert" sx={{ fontSize: "0.875rem", color: identityColors.error }}>
          {tx(error)}
        </Box>
      ) : !events ? (
        <Box component="p" role="status" sx={{ fontSize: "0.875rem", color: identityColors.muted }}>
          {tx("Loading audit activity…")}
        </Box>
      ) : events.length === 0 ? (
        <Box component="p" sx={{ fontSize: "0.875rem", color: identityColors.muted }}>
          {tx("No matching events.")}
        </Box>
      ) : (
        <Box
          component="div"
          role="region"
          aria-label={tx("Recent workspace audit events")}
          tabIndex={0}
          sx={{
            overflowX: "auto",
            borderRadius: "8px",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: identityColors.border,
            "&:focus-visible": {
              outlineWidth: "2px",
              outlineStyle: "solid",
              outlineOffset: "2px",
              outlineColor: identityColors.primary,
            },
          }}
        >
          <Box
            component="table"
            sx={{
              width: "100%",
              minWidth: "920px",
              "& > :not(:first-of-type)": { borderTop: `1px solid ${identityColors.border}` },
              borderColor: identityColors.border,
              textAlign: "left",
              fontSize: "0.875rem",
            }}
          >
            <Box
              component="caption"
              sx={{
                position: "absolute",
                width: "1px",
                height: "1px",
                p: 0,
                m: "-1px",
                overflow: "hidden",
                clip: "rect(0, 0, 0, 0)",
                whiteSpace: "nowrap",
                border: 0,
              }}
            >
              {tx("Recent workspace audit events")}
            </Box>
            <Box
              component="thead"
              sx={{
                backgroundColor: identityColors.surface,
                fontSize: "0.75rem",
                fontWeight: 600,
                textTransform: "uppercase",
                letterSpacing: ".025em",
                color: identityColors.ink,
              }}
            >
              <tr>
                <Box component="th" sx={{ px: 2, py: 1.5 }} scope="col">
                  {tx("Event")}
                </Box>
                <Box component="th" sx={{ px: 2, py: 1.5 }} scope="col">
                  {tx("Actor")}
                </Box>
                <Box component="th" sx={{ px: 2, py: 1.5 }} scope="col">
                  {tx("Browser")}
                </Box>
                <Box component="th" sx={{ px: 2, py: 1.5 }} scope="col">
                  {tx("Device")}
                </Box>
                <Box component="th" sx={{ px: 2, py: 1.5 }} scope="col">
                  {tx("IP address")}
                </Box>
                <Box component="th" sx={{ px: 2, py: 1.5 }} scope="col">
                  {tx("Time")}
                </Box>
              </tr>
            </Box>
            <Box
              component="tbody"
              sx={{
                "& > :not(:first-of-type)": { borderTop: `1px solid ${identityColors.border}` },
                borderColor: identityColors.border,
                backgroundColor: identityColors.paper,
              }}
            >
              {events.map((event) => {
                const signIn = event.action === "session.started";
                return (
                  <Box
                    component="tr"
                    key={event.id}
                    data-testid="activity-event"
                    sx={{ verticalAlign: "top", "&:hover": { backgroundColor: identityColors.hover } }}
                  >
                    <Box
                      component="th"
                      sx={{ maxWidth: 28, px: 2, py: 2, fontWeight: 600, color: identityColors.ink }}
                      scope="row"
                    >
                      {tx(activityAction(event.action))}
                    </Box>
                    <Box
                      component="td"
                      sx={{
                        maxWidth: 28,
                        overflowWrap: "break-word",
                        px: 2,
                        py: 2,
                        color: identityColors.ink,
                      }}
                    >
                      {event.actor_label}
                    </Box>
                    <Box component="td" sx={{ px: 2, py: 2, color: identityColors.muted }}>
                      {signIn ? (
                        activityBrowser(event.user_agent)
                      ) : (
                        <span aria-label={tx("Not applicable")}>{tx("—")}</span>
                      )}
                    </Box>
                    <Box component="td" sx={{ px: 2, py: 2, color: identityColors.muted }}>
                      {signIn ? (
                        activityDevice(event.user_agent)
                      ) : (
                        <span aria-label={tx("Not applicable")}>{tx("—")}</span>
                      )}
                    </Box>
                    <Box
                      component="td"
                      sx={{ whiteSpace: "nowrap", px: 2, py: 2, color: identityColors.muted }}
                    >
                      {signIn ? (
                        (event.client_ip ??
                        (event.user_agent ? "Not provided by trusted proxy" : "Not recorded"))
                      ) : (
                        <span aria-label={tx("Not applicable")}>{tx("—")}</span>
                      )}
                    </Box>
                    <Box
                      component="td"
                      sx={{ whiteSpace: "nowrap", px: 2, py: 2, color: identityColors.muted }}
                    >
                      <time dateTime={event.recorded_at}>
                        {new Date(event.recorded_at).toLocaleString(tx.locale, {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })}
                      </time>
                    </Box>
                  </Box>
                );
              })}
            </Box>
          </Box>
        </Box>
      )}
    </Box>
  );
}

function AdministrationLink({ realm, children }: { realm: string; children: string }) {
  return (
    <Box
      component="a"
      href={`/realms/${realm}/console/admin`}
      sx={{
        display: "inline-flex",
        minHeight: 5.5,
        alignItems: "center",
        fontSize: "0.875rem",
        fontWeight: 600,
        color: identityColors.primary,
        textDecoration: "underline",
      }}
    >
      {children}
    </Box>
  );
}

type AuthenticationPolicy = {
  otp: "conditional" | "required" | "role";
  otp_roles: string[];
  verify_email: boolean;
  terms_required: boolean;
  reset_password_allowed: boolean;
  /** Passwordless sign-in by emailed code or link. */
  passwordless_email: boolean;
};

type AuthenticationRole = { id: string; name: string };

function SecuritySettings({
  realm,
  summary,
  sectionHref,
}: {
  realm: string;
  summary: Summary | null;
  sectionHref: (target: Section) => string;
}) {
  const tx = useText();

  const [policy, setPolicy] = useState<AuthenticationPolicy | null>(null);
  const [roles, setRoles] = useState<AuthenticationRole[] | null>(null);
  const [securityPolicy, setSecurityPolicy] = useState<TenantSecurityPolicy | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      api<AuthenticationPolicy>(`/realms/${realm}/buyer-api/authentication-policy`, {}, controller.signal),
      api<AuthenticationRole[]>(`/realms/${realm}/buyer-api/authentication-roles`, {}, controller.signal),
      api<TenantSecurityPolicy>(`/realms/${realm}/buyer-api/security-policy`, {}, controller.signal),
    ])
      .then(([currentPolicy, availableRoles, currentSecurityPolicy]) => {
        setPolicy(currentPolicy);
        setRoles(availableRoles);
        setSecurityPolicy(currentSecurityPolicy);
      })
      .catch((reason: unknown) => {
        if (reason instanceof DOMException && reason.name === "AbortError") return;
        setError(
          reason instanceof DashboardError && reason.status === 403
            ? "Viewing workspace security policy requires authentication-policy access."
            : "Workspace security policy could not be loaded from the identity service.",
        );
      });
    return () => controller.abort();
  }, [realm]);

  if (error)
    return (
      <Box component="p" role="alert" sx={{ color: identityColors.error }}>
        {tx(error)}
      </Box>
    );
  if (!policy || !roles || !securityPolicy) return <p role="status">{tx("Loading security policy…")}</p>;

  const roleNames = policy.otp_roles.map(
    (id) => roles.find((role) => role.id === id)?.name ?? "Unavailable role",
  );
  const mfaStatus =
    policy.otp === "required"
      ? "Required for every user"
      : policy.otp === "role"
        ? roleNames.length
          ? `Required for ${roleNames.join(", ")}`
          : "Role-based requirement needs configuration"
        : "Available to users who enrolled";
  const policyValid =
    securityPolicy.password_min_bytes >= 12 &&
    securityPolicy.password_min_bytes <= 128 &&
    securityPolicy.session_lifetime_minutes >= 5 &&
    securityPolicy.session_lifetime_minutes <= 1440 &&
    securityPolicy.login_max_attempts >= 3 &&
    securityPolicy.login_max_attempts <= 20 &&
    securityPolicy.login_window_minutes >= 1 &&
    securityPolicy.login_window_minutes <= 60 &&
    securityPolicy.login_lockout_minutes >= 1 &&
    securityPolicy.login_lockout_minutes <= 1440 &&
    securityPolicy.password_min_character_classes >= 1 &&
    securityPolicy.password_min_character_classes <= 4 &&
    securityPolicy.password_history >= 0 &&
    securityPolicy.password_history <= 12;

  return (
    <Box component="div" sx={{ "& > :not([hidden]) ~ :not([hidden])": { marginTop: 2.5 } }}>
      <Box
        component="section"
        sx={{
          borderRadius: "16px",
          borderWidth: "1px",
          borderStyle: "solid",
          borderColor: identityColors.border,
          backgroundColor: identityColors.paper,
          p: 2.5,
          "@media (min-width:600px)": { p: 3 },
        }}
      >
        <Box
          component="div"
          sx={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 2,
          }}
        >
          <div>
            <Box component="h2" sx={{ fontSize: "1.125rem", fontWeight: 600, color: identityColors.ink }}>
              {tx("Workspace security policy")}
            </Box>
            <Box
              component="p"
              sx={{
                mt: 0.5,
                maxWidth: "48rem",
                fontSize: "0.875rem",
                lineHeight: "1.5rem",
                color: identityColors.muted,
              }}
            >
              {tx(
                "These values are enforced by the identity service for every environment in this workspace. Changes are audited.",
              )}
            </Box>
          </div>
          <Box
            component="a"
            href={sectionHref("authentication")}
            sx={{
              display: "inline-flex",
              minHeight: 5.5,
              alignItems: "center",
              borderRadius: "8px",
              borderWidth: "1px",
              borderStyle: "solid",
              borderColor: identityColors.border,
              px: 2,
              fontSize: "0.875rem",
              fontWeight: 600,
              color: identityColors.primary,
            }}
          >
            {tx("Configure sign-in requirements")}
          </Box>
        </Box>
      </Box>

      <section aria-labelledby="realm-security-heading">
        <Box
          component="h2"
          id="realm-security-heading"
          sx={{ mb: 1.5, fontSize: "1rem", fontWeight: 600, color: identityColors.ink }}
        >
          {tx("Authentication protections")}
        </Box>
        <Box
          component="div"
          sx={{
            display: "grid",
            gap: 2,
            "@media (min-width:600px)": { gridTemplateColumns: "repeat(2, minmax(0, 1fr))" },
          }}
        >
          <SecurityStatus
            label={tx("Multi-factor authentication")}
            value={mfaStatus}
            good={policy.otp !== "conditional"}
          />
          <SecurityStatus
            label={tx("Verified email")}
            value={policy.verify_email ? "Required" : "Not required"}
            good={policy.verify_email}
          />
          <SecurityStatus
            label={tx("Terms acceptance")}
            value={policy.terms_required ? "Required" : "Not required"}
            good={policy.terms_required}
          />
          <SecurityStatus
            label={tx("Password recovery")}
            value={policy.reset_password_allowed ? "Allowed" : "Disabled"}
            good={!policy.reset_password_allowed}
          />
          <SecurityStatus
            label={tx("Recent security events")}
            value={summary ? String(summary.recent_security_events) : "Unavailable"}
            detail={tx(
              summary
                ? "Relevant events recorded in the past 7 days"
                : "Subscription summary permission is unavailable",
            )}
            good={summary !== null}
          />
        </Box>
      </section>

      <Box
        component="form"
        sx={{
          "& > :not([hidden]) ~ :not([hidden])": { marginTop: 2.5 },
          borderRadius: "16px",
          borderWidth: "1px",
          borderStyle: "solid",
          borderColor: identityColors.border,
          backgroundColor: identityColors.paper,
          p: 2.5,
          "@media (min-width:600px)": { p: 3 },
        }}
        onSubmit={async (event) => {
          event.preventDefault();
          if (!policyValid) {
            setError("Correct the security policy values before saving.");
            return;
          }
          setSaving(true);
          setMessage("");
          setError("");
          try {
            await api(`/realms/${realm}/buyer-api/security-policy`, {
              method: "PUT",
              body: JSON.stringify(securityPolicy),
            });
            setMessage("Workspace security policy saved and audited.");
          } catch (reason) {
            setError(
              reason instanceof DashboardError && reason.status === 403
                ? "Updating security policy requires workspace authentication-policy access."
                : "Security policy could not be saved. Check the values and try again.",
            );
          } finally {
            setSaving(false);
          }
        }}
      >
        <div>
          <Box component="h2" sx={{ fontSize: "1.125rem", fontWeight: 600, color: identityColors.ink }}>
            {tx("Enforced workspace controls")}
          </Box>
          <Box
            component="p"
            sx={{ mt: 0.5, fontSize: "0.875rem", lineHeight: "1.5rem", color: identityColors.muted }}
          >
            {tx(
              "Password length is measured in UTF-8 bytes. Failed password attempts are counted by account; passkey attempts are blocked when that account is locked but do not add to the failure count.",
            )}
          </Box>
        </div>
        <Box
          component="div"
          sx={{
            display: "grid",
            gap: 2,
            "@media (min-width:600px)": { gridTemplateColumns: "repeat(2, minmax(0, 1fr))" },
            "@media (min-width:1536px)": { gridTemplateColumns: "repeat(3, minmax(0, 1fr))" },
          }}
        >
          <TextField
            label={tx("Minimum password length (bytes)")}
            type="number"
            required
            value={securityPolicy.password_min_bytes}
            helperText={tx("12–128 bytes. Existing passwords remain valid until changed.")}
            slotProps={{ htmlInput: { min: 12, max: 128 } }}
            onChange={(event) =>
              setSecurityPolicy((current) =>
                current ? { ...current, password_min_bytes: Number(event.target.value) } : current,
              )
            }
          />
          <TextField
            label={tx("Session lifetime (minutes)")}
            type="number"
            required
            value={securityPolicy.session_lifetime_minutes}
            helperText={tx(
              "5 minutes–24 hours. Lowering it shortens existing sessions; increasing it does not extend them.",
            )}
            slotProps={{ htmlInput: { min: 5, max: 1440 } }}
            onChange={(event) =>
              setSecurityPolicy((current) =>
                current ? { ...current, session_lifetime_minutes: Number(event.target.value) } : current,
              )
            }
          />
          <TextField
            label={tx("Failed logins before lockout")}
            type="number"
            required
            value={securityPolicy.login_max_attempts}
            helperText={tx("3–20 failed attempts.")}
            slotProps={{ htmlInput: { min: 3, max: 20 } }}
            onChange={(event) =>
              setSecurityPolicy((current) =>
                current ? { ...current, login_max_attempts: Number(event.target.value) } : current,
              )
            }
          />
          <TextField
            label={tx("Failed-login window (minutes)")}
            type="number"
            required
            value={securityPolicy.login_window_minutes}
            helperText={tx("1–60 minutes.")}
            slotProps={{ htmlInput: { min: 1, max: 60 } }}
            onChange={(event) =>
              setSecurityPolicy((current) =>
                current ? { ...current, login_window_minutes: Number(event.target.value) } : current,
              )
            }
          />
          <TextField
            label={tx("Lockout duration (minutes)")}
            type="number"
            required
            value={securityPolicy.login_lockout_minutes}
            helperText={tx("1 minute–24 hours.")}
            slotProps={{ htmlInput: { min: 1, max: 1440 } }}
            onChange={(event) =>
              setSecurityPolicy((current) =>
                current ? { ...current, login_lockout_minutes: Number(event.target.value) } : current,
              )
            }
          />
          <TextField
            label={tx("Required character types")}
            type="number"
            required
            value={securityPolicy.password_min_character_classes}
            helperText={tx("1–4 of: lowercase letters, uppercase letters, digits, symbols.")}
            slotProps={{ htmlInput: { min: 1, max: 4 } }}
            onChange={(event) =>
              setSecurityPolicy((current) =>
                current
                  ? { ...current, password_min_character_classes: Number(event.target.value) }
                  : current,
              )
            }
          />
          <TextField
            label={tx("Password history")}
            type="number"
            required
            value={securityPolicy.password_history}
            helperText={tx("0–12. Users cannot reuse their last N passwords. 0 turns history off.")}
            slotProps={{ htmlInput: { min: 0, max: 12 } }}
            onChange={(event) =>
              setSecurityPolicy((current) =>
                current ? { ...current, password_history: Number(event.target.value) } : current,
              )
            }
          />
          <TextField
            select
            label={tx("Breached-password check")}
            value={securityPolicy.breached_password_check}
            helperText={tx(
              "Checks new passwords against Have I Been Pwned. Only the first 5 characters of the password's SHA-1 hash are sent.",
            )}
            onChange={(event) =>
              setSecurityPolicy((current) =>
                current
                  ? {
                      ...current,
                      breached_password_check: event.target
                        .value as TenantSecurityPolicy["breached_password_check"],
                    }
                  : current,
              )
            }
          >
            <MenuItem value="off">{tx("Off")}</MenuItem>
            <MenuItem value="fail_open">{tx("On — allow the password if the check is unavailable")}</MenuItem>
            <MenuItem value="fail_closed">
              {tx("On — refuse the password if the check is unavailable")}
            </MenuItem>
          </TextField>
        </Box>
        <Box
          component="div"
          sx={{
            borderRadius: "12px",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: identityColors.warning,
            backgroundColor: identityColors.warningLight,
            p: 2,
            fontSize: "0.875rem",
            lineHeight: "1.5rem",
            color: identityColors.warning,
          }}
        >
          <Box component="h3" sx={{ fontWeight: 600 }}>
            {tx("Protections not available in this deployment")}
          </Box>
          <Box
            component="ul"
            sx={{
              mt: 1,
              listStyleType: "disc",
              "& > :not([hidden]) ~ :not([hidden])": { marginTop: 0.5 },
              pl: 2.5,
            }}
          >
            <li>{tx("Per-IP/global rate limiting and bot challenges")}</li>
            <li>{tx("Adaptive anomaly detection")}</li>
            <li>
              {tx(
                "Configurable OAuth access-token lifetime (API tokens remain bounded by the active session)",
              )}
            </li>
          </Box>
          <Box component="p" sx={{ mt: 1, fontSize: "0.75rem" }}>
            {tx(
              "Account-based lockout is active, but is not a substitute for trusted edge rate limiting or independent security monitoring.",
            )}
          </Box>
        </Box>
        {message ? (
          <Box component="p" role="status" sx={{ fontSize: "0.875rem", color: identityColors.success }}>
            {tx(message)}
          </Box>
        ) : null}
        {error ? (
          <Box component="p" role="alert" sx={{ fontSize: "0.875rem", color: identityColors.error }}>
            {tx(error)}
          </Box>
        ) : null}
        <Button
          disabled={saving || !policyValid}

          type="submit"
          variant="text"
        >
          {saving ? tx("Saving security policy…") : tx("Save security policy")}
        </Button>
      </Box>
    </Box>
  );
}

function SecurityStatus({
  label,
  value,
  detail,
  good,
}: {
  label: string;
  value: string;
  detail?: string;
  good: boolean;
}) {
  const tx = useText();

  return (
    <Box
      component="article"
      sx={{
        borderRadius: "16px",
        borderWidth: "1px",
        borderStyle: "solid",
        borderColor: identityColors.border,
        backgroundColor: identityColors.paper,
        p: 2.5,
        boxShadow: "0 1px 2px 0 rgb(0 0 0 / .05)",
      }}
    >
      <Box component="p" sx={{ fontSize: "0.875rem", fontWeight: 500, color: identityColors.muted }}>
        {tx(label)}
      </Box>
      <Box
        component="p"
        sx={[
          { mt: 1, fontWeight: 600 },
          good ? { color: identityColors.success } : { color: identityColors.ink },
        ]}
      >
        {value}
      </Box>
      {detail ? (
        <Box
          component="p"
          sx={{ mt: 0.5, fontSize: "0.75rem", lineHeight: "1.25rem", color: identityColors.muted }}
        >
          {tx(detail)}
        </Box>
      ) : null}
    </Box>
  );
}

type LoginBranding = {
  brand_name: string;
  welcome_message: string;
  primary_color: string;
  logo_url: string | null;
};
type BrandingTarget = { id: string; name: string };
type BrandingScopeData = { applications: BrandingTarget[]; organizations: BrandingTarget[] };
type CustomDomain = {
  id: string;
  domain: string;
  verification_token: string;
  challenge_url: string;
  verified: boolean;
  created_at: string;
  verified_at: string | null;
};
type BrandingLevel = "realm" | "application" | "organization";
const DEFAULT_BRANDING: LoginBranding = {
  brand_name: "Identity",
  welcome_message: "Use your account credentials or a passkey to continue to your organization.",
  primary_color: identityColors.primary,
  logo_url: null,
};

function BrandingSettings({ realm }: { realm: string }) {
  const tx = useText();

  const [branding, setBranding] = useState<LoginBranding | null>(null);
  const [realmBranding, setRealmBranding] = useState<LoginBranding>(DEFAULT_BRANDING);
  const [scopeData, setScopeData] = useState<BrandingScopeData | null>(null);
  const [scope, setScope] = useState<BrandingLevel>("realm");
  const [targetId, setTargetId] = useState("");
  const [hasOverride, setHasOverride] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [loadingTarget, setLoadingTarget] = useState(false);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoInputKey, setLogoInputKey] = useState(0);
  const [domains, setDomains] = useState<CustomDomain[]>([]);
  const [domainInput, setDomainInput] = useState("");
  const [domainMessage, setDomainMessage] = useState("");
  const [domainError, setDomainError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      api<LoginBranding>(`/realms/${realm}/buyer-api/branding`, {}, controller.signal),
      api<BrandingScopeData>(`/realms/${realm}/buyer-api/branding/scopes`, {}, controller.signal),
      api<CustomDomain[]>(`/realms/${realm}/buyer-api/domains`, {}, controller.signal),
    ])
      .then(([base, targets, configuredDomains]) => {
        setRealmBranding(base);
        setBranding(base);
        setScopeData(targets);
        setDomains(configuredDomains);
      })
      .catch((reason: unknown) => {
        if (reason instanceof DOMException && reason.name === "AbortError") return;
        setError(
          reason instanceof DashboardError && reason.status === 403
            ? "Branding settings require workspace owner access."
            : "Sign-in branding is unavailable for this workspace.",
        );
      });
    return () => controller.abort();
  }, [realm]);
  if (error)
    return (
      <Box component="p" role="alert" sx={{ color: identityColors.error }}>
        {tx(error)}
      </Box>
    );
  if (!branding || !scopeData) return <p role="status">{tx("Loading sign-in branding…")}</p>;
  const targets =
    scope === "application"
      ? scopeData.applications
      : scope === "organization"
        ? scopeData.organizations
        : [];
  const selectTarget = async (level: Exclude<BrandingLevel, "realm">, id: string) => {
    setScope(level);
    setTargetId(id);
    setMessage("");
    setError("");
    if (!id) {
      setBranding(realmBranding);
      setHasOverride(false);
      return;
    }
    setLoadingTarget(true);
    try {
      const value = await api<LoginBranding | null>(`/realms/${realm}/buyer-api/branding/${level}/${id}`);
      setHasOverride(value !== null);
      setBranding(value ? { ...value, logo_url: realmBranding.logo_url } : realmBranding);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Branding override could not be loaded.");
    } finally {
      setLoadingTarget(false);
    }
  };
  const selectLevel = (level: BrandingLevel) => {
    setScope(level);
    setTargetId("");
    setMessage("");
    setError("");
    setHasOverride(false);
    if (level === "realm") {
      setBranding(realmBranding);
      return;
    }
    const first = (level === "application" ? scopeData.applications : scopeData.organizations)[0];
    if (first) void selectTarget(level, first.id);
    else setBranding(realmBranding);
  };
  const targetName = targets.find((item) => item.id === targetId)?.name;
  const scopeLabel =
    scope === "realm"
      ? "Workspace default"
      : `${scope === "application" ? "Application" : "Organization"} · ${targetName ?? "Choose a target"}`;
  return (
    <Box
      component="div"
      sx={{
        display: "grid",
        maxWidth: "64rem",
        gap: 2.5,
        "@media (min-width:1536px)": { gridTemplateColumns: "minmax(0,1fr) minmax(18rem,0.8fr)" },
      }}
    >
      <Box
        component="form"
        sx={{
          "& > :not([hidden]) ~ :not([hidden])": { marginTop: 2 },
          borderRadius: "16px",
          borderWidth: "1px",
          borderStyle: "solid",
          borderColor: identityColors.border,
          backgroundColor: identityColors.paper,
          p: 2.5,
          "@media (min-width:600px)": { p: 3 },
        }}
        onSubmit={async (event) => {
          event.preventDefault();
          setSaving(true);
          setMessage("");
          setError("");
          try {
            if (scope === "realm") {
              await api(`/realms/${realm}/buyer-api/branding`, {
                method: "PUT",
                body: JSON.stringify(branding),
              });
              setRealmBranding(branding);
              setMessage("Workspace branding saved and audited.");
            } else {
              if (!targetId) throw new Error(`Select an ${scope} to customize.`);
              await api(`/realms/${realm}/buyer-api/branding/${scope}/${targetId}`, {
                method: "PUT",
                body: JSON.stringify(branding),
              });
              setHasOverride(true);
              setMessage(
                `${scope === "application" ? "Application" : "Organization"} branding saved and audited.`,
              );
            }
          } catch (reason) {
            setError(reason instanceof Error ? reason.message : "Branding update failed.");
          } finally {
            setSaving(false);
          }
        }}
      >
        <div>
          <Box component="h2" sx={{ fontSize: "1.125rem", fontWeight: 600, color: identityColors.ink }}>
            {tx("Sign-in appearance")}
          </Box>
          <Box
            component="p"
            sx={{ mt: 0.5, fontSize: "0.875rem", lineHeight: "1.5rem", color: identityColors.muted }}
          >
            {tx(
              "Organization overrides take precedence over application overrides, which take precedence over this workspace default. Organization context changes appearance only; membership and authorization remain server-enforced separately.",
            )}
          </Box>
        </div>
        <TextField
          select
          label={tx("Branding level")}
          value={scope}
          onChange={(event) => selectLevel(event.target.value as BrandingLevel)}
        >
          <MenuItem value="realm">{tx("Workspace default")}</MenuItem>
          <MenuItem value="application">{tx("Application override")}</MenuItem>
          <MenuItem value="organization">{tx("Organization override")}</MenuItem>
        </TextField>
        {scope !== "realm" ? (
          <TextField
            select
            label={tx(scope === "application" ? "Application" : "Organization")}
            value={targetId}
            onChange={(event) => void selectTarget(scope, event.target.value)}
          >
            {targets.map((target) => (
              <MenuItem value={target.id} key={target.id}>
                {target.name}
              </MenuItem>
            ))}
          </TextField>
        ) : null}
        {scope !== "realm" ? (
          <Box component="p" sx={{ fontSize: "0.75rem", color: identityColors.muted }}>
            {hasOverride
              ? tx("This target has its own override.")
              : tx("This target inherits workspace branding until you save an override.")}
          </Box>
        ) : null}
        {loadingTarget ? (
          <Box component="p" role="status" sx={{ fontSize: "0.875rem", color: identityColors.muted }}>
            {tx("Loading selected override…")}
          </Box>
        ) : null}
        <TextField
          label={tx("Brand name")}
          required
          value={branding.brand_name}
          slotProps={{ htmlInput: { maxLength: 80 } }}
          onChange={(event) => setBranding({ ...branding, brand_name: event.target.value })}
        />
        <TextField
          label={tx("Welcome message")}
          required
          multiline
          minRows={3}
          value={branding.welcome_message}
          slotProps={{ htmlInput: { maxLength: 180 } }}
          onChange={(event) => setBranding({ ...branding, welcome_message: event.target.value })}
        />
        <Box
          sx={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 120px", gap: 1.5, alignItems: "start" }}
        >
          <TextField
            label={tx("Primary color hex value")}
            required
            value={branding.primary_color}
            slotProps={{ htmlInput: { pattern: "#[0-9A-Fa-f]{6}", maxLength: 7 } }}
            helperText={tx("Use a six-digit hex color, such as #087A4E.")}
            onChange={(event) => setBranding({ ...branding, primary_color: event.target.value })}
          />
          <TextField
            label={tx("Choose primary color")}
            type="color"
            value={
              /^#(?:[0-9]|[A-F]|[a-f]){6}$/.test(branding.primary_color)
                ? branding.primary_color
                : identityColors.primary
            }
            onChange={(event) =>
              setBranding({ ...branding, primary_color: event.target.value.toUpperCase() })
            }
          />
        </Box>
        <Box
          component="section"
          sx={{
            "& > :not([hidden]) ~ :not([hidden])": { marginTop: 1.5 },
            borderRadius: "12px",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: identityColors.border,
            p: 2,
          }}
          aria-label={tx("Logo upload")}
        >
          <div>
            <Box component="h3" sx={{ fontSize: "0.875rem", fontWeight: 600, color: identityColors.ink }}>
              {tx("Sign-in logo")}
            </Box>
            <Box
              component="p"
              sx={{ mt: 0.5, fontSize: "0.75rem", lineHeight: "1.25rem", color: identityColors.muted }}
            >
              {tx(
                "Upload a PNG logo up to 1 MiB. It is served from this identity service and appears on the sign-in page.",
              )}
            </Box>
          </div>
          {branding.logo_url ? (
            <Box
              component="img"
              src={branding.logo_url}
              alt={`${branding.brand_name} logo`}
              sx={{ maxHeight: 10, maxWidth: 28, borderRadius: "4px", objectFit: "contain" }}
            />
          ) : (
            <Box component="p" sx={{ fontSize: "0.875rem", color: identityColors.muted }}>
              {tx("No logo uploaded.")}
            </Box>
          )}
          <Button component="label" variant="outlined" sx={{ justifySelf: "start" }}>
            {tx("Choose PNG logo")}
            <input
              hidden
              key={logoInputKey}
              type="file"
              accept="image/png,.png"
              onChange={(event) => setLogoFile(event.target.files?.[0] ?? null)}
            />
          </Button>
          <Box component="div" sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
            <Button
              type="button"
              disabled={!logoFile || saving || loadingTarget}
              onClick={async () => {
                if (!logoFile) return;
                setSaving(true);
                setError("");
                setMessage("");
                try {
                  if (logoFile.type !== "image/png" || logoFile.size > 1_048_576)
                    throw new Error("Choose a PNG file no larger than 1 MiB.");
                  const bytes = new Uint8Array(await logoFile.arrayBuffer());
                  let binary = "";
                  for (let offset = 0; offset < bytes.length; offset += 0x8000)
                    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
                  const result = await api<{ logo_url: string }>(`/realms/${realm}/buyer-api/branding/logo`, {
                    method: "PUT",
                    body: JSON.stringify({ data_base64: btoa(binary) }),
                  });
                  setBranding({ ...branding, logo_url: result.logo_url });
                  setLogoFile(null);
                  setLogoInputKey((value) => value + 1);
                  setMessage("Logo uploaded and audited.");
                } catch (reason) {
                  setError(reason instanceof Error ? reason.message : "Logo upload failed.");
                } finally {
                  setSaving(false);
                }
              }}
              variant="text"
            >
              {tx("Upload logo")}
            </Button>
            {branding.logo_url ? (
              <Button
                type="button"
                disabled={saving || loadingTarget}
                onClick={async () => {
                  setSaving(true);
                  setError("");
                  setMessage("");
                  try {
                    await api(`/realms/${realm}/buyer-api/branding`, { method: "DELETE" });
                    setBranding({ ...branding, logo_url: null });
                    setMessage("Logo cleared and audited.");
                  } catch (reason) {
                    setError(reason instanceof Error ? reason.message : "Logo could not be cleared.");
                  } finally {
                    setSaving(false);
                  }
                }}
                variant="text"
              >
                {tx("Remove logo")}
              </Button>
            ) : null}
          </Box>
        </Box>
        {message ? (
          <Box component="p" role="status" sx={{ fontSize: "0.875rem", color: identityColors.success }}>
            {tx(message)}
          </Box>
        ) : null}
        {error ? (
          <Box component="p" role="alert" sx={{ fontSize: "0.875rem", color: identityColors.error }}>
            {tx(error)}
          </Box>
        ) : null}
        <Box component="div" sx={{ display: "flex", flexWrap: "wrap", gap: 1.5 }}>
          <Button disabled={saving || loadingTarget} type="submit" variant="text">
            {saving ? tx("Saving…") : `Save ${scope === "realm" ? "workspace default" : "override"}`}
          </Button>
          {scope !== "realm" && hasOverride ? (
            <Button
              disabled={saving || loadingTarget}
              onClick={async () => {
                setSaving(true);
                setError("");
                setMessage("");
                try {
                  await api(`/realms/${realm}/buyer-api/branding/${scope}/${targetId}`, { method: "DELETE" });
                  setBranding(realmBranding);
                  setHasOverride(false);
                  setMessage("Override cleared. This target now inherits workspace branding.");
                } catch (reason) {
                  setError(reason instanceof Error ? reason.message : "Override could not be cleared.");
                } finally {
                  setSaving(false);
                }
              }}
              type="button"
              variant="text"
            >
              {tx("Clear override")}
            </Button>
          ) : null}
        </Box>
      </Box>
      <Box
        component="section"
        aria-label={tx("Sign-in page preview")}
        sx={{
          borderRadius: "16px",
          borderWidth: "1px",
          borderStyle: "solid",
          borderColor: identityColors.border,
          backgroundColor: identityColors.paper,
          p: 2.5,
          "@media (min-width:600px)": { p: 3 },
        }}
      >
        <Box
          component="p"
          sx={{
            fontSize: "0.75rem",
            fontWeight: 600,
            textTransform: "uppercase",
            letterSpacing: ".025em",
            color: identityColors.muted,
          }}
        >
          {tx("Preview · ")}
          {scopeLabel}
        </Box>
        <Box
          component="div"
          sx={{
            mt: 2,
            borderRadius: "12px",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: identityColors.border,
            backgroundColor: identityColors.paper,
            p: 2.5,
          }}
        >
          <Box component="span" sx={{ fontSize: "1.125rem", fontWeight: 600, color: identityColors.ink }}>
            {branding.brand_name || "Brand name"}
          </Box>
          {branding.logo_url ? (
            <Box
              component="img"
              src={branding.logo_url}
              alt=""
              sx={{ mt: 1.5, maxHeight: 8, maxWidth: 24, objectFit: "contain" }}
            />
          ) : null}
          <Box component="h3" sx={{ mt: 4, fontSize: "1.5rem", fontWeight: 700, color: identityColors.ink }}>
            {tx("Sign in")}
          </Box>
          <Box
            component="p"
            sx={{
              mt: 1,
              minHeight: 6,
              fontSize: "0.875rem",
              lineHeight: "1.5rem",
              color: identityColors.muted,
            }}
          >
            {branding.welcome_message || "Your welcome message appears here."}
          </Box>
          <Box component="div" sx={{ mt: 2.5, "& > :not([hidden]) ~ :not([hidden])": { marginTop: 1.5 } }}>
            <Box
              component="span"
              sx={{
                display: "block",
                height: 5.5,
                borderRadius: "8px",
                borderWidth: "1px",
                borderStyle: "solid",
                borderColor: identityColors.border,
                backgroundColor: identityColors.paper,
              }}
              aria-hidden="true"
            />
            <Box
              component="span"
              sx={{
                display: "block",
                height: 5.5,
                borderRadius: "8px",
                borderWidth: "1px",
                borderStyle: "solid",
                borderColor: identityColors.border,
                backgroundColor: identityColors.paper,
              }}
              aria-hidden="true"
            />
            <Box
              component="span"
              sx={{
                display: "flex",
                minHeight: 5.5,
                alignItems: "center",
                justifyContent: "center",
                borderRadius: "8px",
                px: 2,
                fontSize: "0.875rem",
                fontWeight: 600,
              }}
              style={{
                backgroundColor: /^#(?:[0-9]|[A-F]|[a-f]){6}$/.test(branding.primary_color)
                  ? branding.primary_color
                  : identityColors.primary,
                color: contrastTextColor(branding.primary_color),
              }}
            >
              {tx("Sign in")}
            </Box>
          </Box>
        </Box>
        <Box
          component="p"
          sx={{ mt: 1.5, fontSize: "0.75rem", lineHeight: "1.25rem", color: identityColors.muted }}
        >
          {tx("Preview uses the same brand name, welcome text, and button color as browser sign-in.")}
        </Box>
      </Box>
      <Box
        component="section"
        sx={{
          "& > :not([hidden]) ~ :not([hidden])": { marginTop: 2 },
          borderRadius: "16px",
          borderWidth: "1px",
          borderStyle: "solid",
          borderColor: identityColors.border,
          backgroundColor: identityColors.paper,
          p: 2.5,
          "@media (min-width:600px)": { p: 3 },
          "@media (min-width:1536px)": { gridColumn: "span 2 / span 2" },
        }}
        aria-label={tx("Custom login domains")}
      >
        <div>
          <Box component="h2" sx={{ fontSize: "1.125rem", fontWeight: 600, color: identityColors.ink }}>
            {tx("Custom login domains")}
          </Box>
          <Box
            component="p"
            sx={{ mt: 0.5, fontSize: "0.875rem", lineHeight: "1.5rem", color: identityColors.muted }}
          >
            {tx(
              "Add a hostname, publish its challenge file over HTTPS, then verify public DNS resolution and a valid TLS certificate. Redirects and private network destinations are rejected.",
            )}
          </Box>
        </div>
        <Box
          component="form"
          sx={{ display: "flex", flexWrap: "wrap", gap: 1.5 }}
          onSubmit={async (event) => {
            event.preventDefault();
            setSaving(true);
            setDomainError("");
            setDomainMessage("");
            try {
              const created = await api<CustomDomain>(`/realms/${realm}/buyer-api/domains`, {
                method: "POST",
                body: JSON.stringify({ domain: domainInput }),
              });
              setDomains((current) => [...current, created].sort((a, b) => a.domain.localeCompare(b.domain)));
              setDomainInput("");
              setDomainMessage("Domain added. Publish the HTTPS challenge response before verifying.");
            } catch (reason) {
              setDomainError(reason instanceof Error ? reason.message : "Domain could not be added.");
            } finally {
              setSaving(false);
            }
          }}
        >
          <TextField
            required
            label={tx("Domain hostname")}
            sx={{ minWidth: 32, flex: "1 1 0%" }}
            slotProps={{ htmlInput: { maxLength: 253 } }}
            value={domainInput}
            onChange={(event) => setDomainInput(event.target.value)}
            placeholder={tx("login.example.com")}
          />
          <Button disabled={saving} sx={{ alignSelf: "end" }} type="submit" variant="text">
            {tx("Add domain")}
          </Button>
        </Box>
        {domains.length ? (
          <Box component="ul" sx={{ "& > :not([hidden]) ~ :not([hidden])": { marginTop: 1.5 } }}>
            {domains.map((domain) => (
              <Box
                component="li"
                key={domain.id}
                sx={{
                  borderRadius: "12px",
                  borderWidth: "1px",
                  borderStyle: "solid",
                  borderColor: identityColors.border,
                  p: 2,
                }}
              >
                <Box
                  component="div"
                  sx={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 1.5,
                  }}
                >
                  <div>
                    <Box component="p" sx={{ fontWeight: 600, color: identityColors.ink }}>
                      {domain.domain}
                    </Box>
                    <Box component="p" sx={{ mt: 0.5, fontSize: "0.875rem", color: identityColors.muted }}>
                      {domain.verified
                        ? `DNS and TLS verified${domain.verified_at ? ` · ${domain.verified_at}` : ""}`
                        : tx("Pending HTTPS ownership check")}
                    </Box>
                  </div>
                  <Box component="div" sx={{ display: "flex", gap: 1 }}>
                    <Button
                      type="button"
                      disabled={saving}
                      onClick={async () => {
                        setSaving(true);
                        setDomainError("");
                        setDomainMessage("");
                        try {
                          await api(`/realms/${realm}/buyer-api/domains/${domain.id}/verify`, {
                            method: "POST",
                          });
                          setDomains(await api<CustomDomain[]>(`/realms/${realm}/buyer-api/domains`));
                          setDomainMessage(`${domain.domain} DNS and TLS ownership verified.`);
                        } catch (reason) {
                          setDomainError(
                            reason instanceof Error
                              ? reason.message
                              : "Domain verification failed. Check the challenge file, public DNS, and certificate.",
                          );
                        } finally {
                          setSaving(false);
                        }
                      }}
                      variant="text"
                    >
                      {tx("Verify DNS and TLS")}
                    </Button>
                    <Button
                      type="button"
                      disabled={saving}
                      onClick={async () => {
                        setSaving(true);
                        setDomainError("");
                        setDomainMessage("");
                        try {
                          await api(`/realms/${realm}/buyer-api/domains/${domain.id}`, { method: "DELETE" });
                          setDomains((current) => current.filter((item) => item.id !== domain.id));
                          setDomainMessage("Custom domain removed and audited.");
                        } catch (reason) {
                          setDomainError(
                            reason instanceof Error ? reason.message : "Domain could not be removed.",
                          );
                        } finally {
                          setSaving(false);
                        }
                      }}
                      variant="text"
                    >
                      {tx("Remove")}
                    </Button>
                  </Box>
                </Box>
                {!domain.verified ? (
                  <Box
                    component="div"
                    sx={{
                      mt: 1.5,
                      borderRadius: "8px",
                      backgroundColor: identityColors.surface,
                      p: 1.5,
                      fontSize: "0.875rem",
                    }}
                  >
                    <p>
                      {tx(
                        "Serve this exact URL over HTTPS with a successful response whose plain-text body is the token shown below:",
                      )}
                    </p>
                    <Box
                      component="code"
                      sx={{ mt: 1, display: "block", overflowWrap: "anywhere", fontSize: "0.75rem" }}
                    >
                      {domain.challenge_url}
                    </Box>
                    <Box
                      component="code"
                      sx={{ mt: 0.5, display: "block", overflowWrap: "anywhere", fontSize: "0.75rem" }}
                    >
                      {domain.verification_token}
                    </Box>
                  </Box>
                ) : null}
              </Box>
            ))}
          </Box>
        ) : (
          <Box
            component="p"
            sx={{
              borderRadius: "12px",
              borderWidth: "1px",
              borderStyle: "dashed",
              borderColor: identityColors.border,
              p: 2,
              fontSize: "0.875rem",
              color: identityColors.muted,
            }}
          >
            {tx("No custom login domains are configured.")}
          </Box>
        )}
        <Box component="p" sx={{ fontSize: "0.75rem", lineHeight: "1.25rem", color: identityColors.muted }}>
          {tx(
            "Verification proves domain control and a valid TLS endpoint. It does not route sign-in traffic: the deployment ingress must be configured for the domain and its certificate before users can access sign-in there.",
          )}
        </Box>
        {domainMessage ? (
          <Box component="p" role="status" sx={{ fontSize: "0.875rem", color: identityColors.success }}>
            {domainMessage}
          </Box>
        ) : null}
        {domainError ? (
          <Box component="p" role="alert" sx={{ fontSize: "0.875rem", color: identityColors.error }}>
            {domainError}
          </Box>
        ) : null}
      </Box>
      <EmailBrandingSection realm={realm} />
    </Box>
  );
}

function AuthenticationSettings({ realm }: { realm: string }) {
  const tx = useText();

  const [policy, setPolicy] = useState<AuthenticationPolicy | null>(null);
  const [roles, setRoles] = useState<AuthenticationRole[] | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      api<AuthenticationPolicy>(`/realms/${realm}/buyer-api/authentication-policy`, {}, controller.signal),
      api<AuthenticationRole[]>(`/realms/${realm}/buyer-api/authentication-roles`, {}, controller.signal),
    ])
      .then(([result, availableRoles]) => {
        setPolicy(result);
        setRoles(availableRoles);
      })
      .catch((reason: unknown) => {
        if (reason instanceof DOMException && reason.name === "AbortError") return;
        setError("Authentication policy is unavailable for this workspace.");
      });
    return () => controller.abort();
  }, [realm]);
  if (error)
    return (
      <Box component="p" role="alert" sx={{ color: identityColors.error }}>
        {tx(error)}
      </Box>
    );
  if (!policy || !roles) return <p role="status">{tx("Loading authentication policy…")}</p>;
  const roleIds = new Set(roles.map((role) => role.id));
  const unavailableRoles = policy.otp_roles.filter((roleId) => !roleIds.has(roleId));
  const roleSelectionInvalid =
    policy.otp === "role" && (policy.otp_roles.length === 0 || unavailableRoles.length > 0);
  return (
    <Box
      component="div"
      sx={{ maxWidth: "56rem", "& > :not([hidden]) ~ :not([hidden])": { marginTop: 2.5 } }}
    >
      <Box
        component="form"
        sx={{
          maxWidth: "42rem",
          "& > :not([hidden]) ~ :not([hidden])": { marginTop: 2 },
          borderRadius: "16px",
          borderWidth: "1px",
          borderStyle: "solid",
          borderColor: identityColors.border,
          backgroundColor: identityColors.paper,
          p: 2.5,
        }}
        onSubmit={async (event) => {
          event.preventDefault();
          setSaving(true);
          setMessage("");
          setError("");
          try {
            await api(`/realms/${realm}/buyer-api/authentication-policy`, {
              method: "PUT",
              body: JSON.stringify(policy),
            });
            setMessage("Authentication policy saved and audited.");
          } catch {
            setError("Policy update failed. Check workspace permissions and role selection.");
          } finally {
            setSaving(false);
          }
        }}
      >
        <Box component="h2" sx={{ fontSize: "1.125rem", fontWeight: 600 }}>
          {tx("Sign-in requirements")}
        </Box>
        <Box component="p" sx={{ fontSize: "0.875rem", color: identityColors.muted }}>
          {tx("These settings are enforced by the workspace authentication flow.")}
        </Box>
        <TextField
          select
          label={tx("Multi-factor authentication")}
          value={policy.otp}
          onChange={(event) =>
            setPolicy({
              ...policy,
              otp: event.target.value as AuthenticationPolicy["otp"],
              otp_roles: event.target.value === "role" ? policy.otp_roles : [],
            })
          }
        >
          <MenuItem value="conditional">{tx("Allow users who enrolled to use MFA")}</MenuItem>
          <MenuItem value="required">{tx("Require MFA for every user")}</MenuItem>
          <MenuItem value="role">{tx("Require MFA for selected roles")}</MenuItem>
        </TextField>
        {policy.otp === "role" ? (
          <Box
            component="fieldset"
            aria-describedby="otp-role-description"
            sx={{ "& > :not([hidden]) ~ :not([hidden])": { marginTop: 1 } }}
          >
            <Box component="legend" sx={{ fontSize: "0.875rem", fontWeight: 600, color: identityColors.ink }}>
              {tx("Roles that must use multi-factor authentication")}
            </Box>
            <Box
              component="p"
              id="otp-role-description"
              sx={{ fontSize: "0.875rem", lineHeight: "1.5rem", color: identityColors.muted }}
            >
              {tx("Select at least one tenant role. Members with any selected role must complete MFA.")}
            </Box>
            {roles.map((role) => (
              <FormControlLabel
                key={role.id}
                control={
                  <Checkbox
                    checked={policy.otp_roles.includes(role.id)}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setPolicy((current) =>
                        current
                          ? {
                              ...current,
                              otp_roles: checked
                                ? [...new Set([...current.otp_roles, role.id])]
                                : current.otp_roles.filter((roleId) => roleId !== role.id),
                            }
                          : current,
                      );
                    }}
                  />
                }
                label={tx(role.name)}
              />
            ))}
            {unavailableRoles.map((roleId) => (
              <FormControlLabel
                key={roleId}
                sx={{ color: identityColors.error }}
                control={
                  <Checkbox
                    checked
                    onChange={() =>
                      setPolicy((current) =>
                        current
                          ? { ...current, otp_roles: current.otp_roles.filter((id) => id !== roleId) }
                          : current,
                      )
                    }
                  />
                }
                label={tx(`Unavailable role (${roleId}) · remove before saving`)}
              />
            ))}
            {roles.length === 0 ? (
              <Box component="p" sx={{ fontSize: "0.875rem", color: identityColors.muted }}>
                {tx("No tenant roles are available.")}
              </Box>
            ) : null}
            {policy.otp_roles.length === 0 ? (
              <Box component="p" role="alert" sx={{ fontSize: "0.875rem", color: identityColors.error }}>
                {tx("Select at least one role before saving.")}
              </Box>
            ) : unavailableRoles.length > 0 ? (
              <Box component="p" role="alert" sx={{ fontSize: "0.875rem", color: identityColors.error }}>
                {tx("Remove unavailable role selections before saving.")}
              </Box>
            ) : null}
          </Box>
        ) : null}
        <FormControlLabel
          control={
            <Checkbox
              checked={policy.verify_email}
              onChange={(event) => setPolicy({ ...policy, verify_email: event.target.checked })}
            />
          }
          label={tx("Require verified email")}
        />
        <FormControlLabel
          control={
            <Checkbox
              checked={policy.terms_required}
              onChange={(event) => setPolicy({ ...policy, terms_required: event.target.checked })}
            />
          }
          label={tx("Require terms acceptance")}
        />
        <FormControlLabel
          control={
            <Checkbox
              checked={policy.reset_password_allowed}
              onChange={(event) => setPolicy({ ...policy, reset_password_allowed: event.target.checked })}
            />
          }
          label={tx("Allow password reset")}
        />
        <FormControlLabel
          control={
            <Checkbox
              checked={policy.passwordless_email}
              onChange={(event) => setPolicy({ ...policy, passwordless_email: event.target.checked })}
            />
          }
          label={tx("Allow sign-in with an emailed code or link")}
        />
        {message ? <p role="status">{tx(message)}</p> : null}
        {error ? (
          <Box component="p" role="alert" sx={{ color: identityColors.error }}>
            {tx(error)}
          </Box>
        ) : null}
        <Button disabled={saving || roleSelectionInvalid} type="submit" variant="text">
          {tx("Save sign-in policy")}
        </Button>
      </Box>
      <ConnectionsSettings realm={realm} />
    </Box>
  );
}

function ConnectionsSettings({ realm }: { realm: string }) {
  const tx = useText();

  const [connections, setConnections] = useState<BuyerConnection[]>([]);
  const [applications, setApplications] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [provider, setProvider] = useState<ConnectionPreset | "custom">("custom");
  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError("");
      try {
        const [nextConnections, nextApplications] = await Promise.all([
          api<BuyerConnection[]>(`/realms/${realm}/buyer-api/connections`, {}, signal),
          api<Application[]>(`/realms/${realm}/buyer-api/applications`, {}, signal),
        ]);
        setConnections(nextConnections);
        setApplications(nextApplications);
      } catch (reason) {
        if (reason instanceof DOMException && reason.name === "AbortError") return;
        setError(
          reason instanceof DashboardError && reason.status === 403
            ? "Connection settings require workspace owner access."
            : "OIDC connections could not be loaded.",
        );
      } finally {
        setLoading(false);
      }
    },
    [realm],
  );
  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- existing fetch-on-mount loader; tracked for migration to a data-fetching hook.
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);
  const mutate = async (path: string, options: RequestInit, success: string) => {
    setSaving(true);
    setError("");
    setMessage("");
    try {
      await api(path, options);
      setMessage(success);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Connection update failed.");
    } finally {
      setSaving(false);
    }
  };
  if (loading) return <p role="status">{tx("Loading authentication connections…")}</p>;
  if (error && !connections.length)
    return (
      <Box
        component="section"
        sx={{
          borderRadius: "16px",
          borderWidth: "1px",
          borderStyle: "solid",
          borderColor: identityColors.border,
          backgroundColor: identityColors.paper,
          p: 2.5,
        }}
      >
        <Box component="p" role="alert" sx={{ color: identityColors.error }}>
          {tx(error)}
        </Box>
      </Box>
    );
  return (
    <Box component="div" sx={{ "& > :not([hidden]) ~ :not([hidden])": { marginTop: 2 } }}>
      <Box
        component="section"
        sx={{
          borderRadius: "16px",
          borderWidth: "1px",
          borderStyle: "solid",
          borderColor: identityColors.border,
          backgroundColor: identityColors.paper,
          p: 2.5,
          "@media (min-width:600px)": { p: 3 },
        }}
      >
        <Box component="h2" sx={{ fontSize: "1.125rem", fontWeight: 600, color: identityColors.ink }}>
          {tx("Social and OIDC connections")}
        </Box>
        <Box
          component="p"
          sx={{ mt: 0.5, fontSize: "0.875rem", lineHeight: "1.5rem", color: identityColors.muted }}
        >
          {tx(
            "Create a Google, Microsoft, Apple, LinkedIn, GitHub, Facebook or custom OpenID Connect connection. Issuers are checked against safe HTTPS discovery, and GitHub and Facebook use fixed endpoints. Accounts are never linked by email alone. The client secret is encrypted at rest and never returned. Connections stay disabled until discovery passes, a secret is set, and at least one application is assigned.",
          )}
        </Box>
        <Box
          component="form"
          sx={{
            mt: 2.5,
            display: "grid",
            gap: 2,
            "@media (min-width:900px)": { gridTemplateColumns: "repeat(2, minmax(0, 1fr))" },
          }}
          onSubmit={async (event) => {
            event.preventDefault();
            const formElement = event.currentTarget;
            const form = new FormData(formElement);
            const secret = String(form.get("client_secret") ?? "");
            setSaving(true);
            setError("");
            setMessage("");
            try {
              const created = await api<BuyerConnection>(`/realms/${realm}/buyer-api/connections`, {
                method: "POST",
                body: JSON.stringify({
                  alias: form.get("alias"),
                  display_name: form.get("display_name"),
                  client_id: form.get("client_id"),
                  ...(provider === "custom" ? { issuer: form.get("issuer") } : { preset: provider }),
                  ...(provider === "microsoft" ? { microsoft_tenant: form.get("microsoft_tenant") } : {}),
                  ...(provider === "apple"
                    ? { apple_team_id: form.get("apple_team_id"), apple_key_id: form.get("apple_key_id") }
                    : {}),
                }),
              });
              await api(`/realms/${realm}/buyer-api/connections/${created.id}/secret`, {
                method: "PUT",
                body: JSON.stringify({ client_secret: secret }),
              });
              formElement.reset();
              setMessage("Connection created. Its secret was encrypted and will not be shown again.");
              await load();
            } catch (reason) {
              setError(
                reason instanceof Error
                  ? reason.message
                  : "Connection creation failed. The connection may exist without a saved secret.",
              );
              await load();
            } finally {
              setSaving(false);
            }
          }}
        >
          <TextField
            label={tx("Connection alias")}
            name="alias"
            required
            slotProps={{ htmlInput: { minLength: 2, maxLength: 100, pattern: "[A-Za-z0-9_-]+" } }}
          />
          <TextField
            label={tx("Display name")}
            name="display_name"
            required
            slotProps={{ htmlInput: { maxLength: 200 } }}
          />
          <TextField
            select
            label={tx("Provider")}
            value={provider}
            onChange={(event) => setProvider(event.target.value as ConnectionPreset | "custom")}
            helperText={tx(
              provider === "github" || provider === "facebook"
                ? "OAuth 2.0 with fixed endpoints. The account is identified by its permanent numeric ID."
                : provider === "custom"
                  ? "Any OpenID Connect provider with HTTPS discovery."
                  : "OpenID Connect with a fixed issuer and validated discovery.",
            )}
          >
            {connectionProviders.map((option) => (
              <MenuItem key={option.value} value={option.value}>
                {tx(option.label)}
              </MenuItem>
            ))}
          </TextField>
          {provider === "custom" ? (
            <TextField
              label={tx("OIDC issuer URL")}
              name="issuer"
              required
              type="url"
              placeholder={tx("https://login.example.com/tenant")}
            />
          ) : null}
          {provider === "microsoft" ? (
            <TextField
              label={tx("Directory (tenant) ID")}
              name="microsoft_tenant"
              required
              helperText={tx(
                "The GUID of your Entra tenant. Multi-tenant 'common' sign-in is not supported.",
              )}
              slotProps={{
                htmlInput: { pattern: "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}" },
              }}
            />
          ) : null}
          {provider === "apple" ? (
            <>
              <TextField
                label={tx("Apple team ID")}
                name="apple_team_id"
                required
                slotProps={{ htmlInput: { pattern: "[A-Z0-9]{10}" } }}
              />
              <TextField
                label={tx("Apple key ID")}
                name="apple_key_id"
                required
                slotProps={{ htmlInput: { pattern: "[A-Z0-9]{10}" } }}
              />
            </>
          ) : null}
          <TextField
            label={tx("Client ID")}
            name="client_id"
            required
            slotProps={{ htmlInput: { maxLength: 250 } }}
          />
          <Box sx={{ "@media (min-width:900px)": { gridColumn: "span 2" } }}>
            <TextField
              label={tx(provider === "apple" ? "Private key (.p8 contents)" : "Client secret")}
              name="client_secret"
              type="password"
              required
              fullWidth
              multiline={provider === "apple"}
              autoComplete="new-password"
              slotProps={{ htmlInput: { minLength: 16, maxLength: 4096 } }}
            />
            <Typography variant="caption" color="text.secondary">
              {tx(
                "Sent once over the same-origin session API, encrypted before database storage, and omitted from list responses and audit events.",
              )}
            </Typography>
          </Box>
          <Button disabled={saving} type="submit" variant="text">
            {saving ? tx("Saving…") : tx("Create disabled connection")}
          </Button>
        </Box>
      </Box>
      {message ? (
        <Box
          component="p"
          role="status"
          sx={{
            borderRadius: "12px",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: identityColors.success,
            backgroundColor: identityColors.paper,
            p: 2,
            fontSize: "0.875rem",
            color: identityColors.success,
          }}
        >
          {tx(message)}
        </Box>
      ) : null}
      {error ? (
        <Box
          component="p"
          role="alert"
          sx={{
            borderRadius: "12px",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: identityColors.error,
            backgroundColor: identityColors.paper,
            p: 2,
            fontSize: "0.875rem",
            color: identityColors.error,
          }}
        >
          {tx(error)}
        </Box>
      ) : null}
      {connections.length ? (
        connections.map((connection) => (
          <ConnectionCard
            key={connection.id}
            connection={connection}
            applications={applications}
            realm={realm}
            saving={saving}
            mutate={mutate}
          />
        ))
      ) : (
        <Box
          component="p"
          sx={{
            borderRadius: "12px",
            borderWidth: "1px",
            borderStyle: "solid",
            borderColor: identityColors.border,
            backgroundColor: identityColors.paper,
            p: 2.5,
            fontSize: "0.875rem",
            color: identityColors.muted,
          }}
        >
          {tx("No OIDC connections are configured for this workspace.")}
        </Box>
      )}
    </Box>
  );
}

function ConnectionCard({
  connection,
  applications,
  realm,
  saving,
  mutate,
}: {
  connection: BuyerConnection;
  applications: Application[];
  realm: string;
  saving: boolean;
  mutate: (path: string, options: RequestInit, success: string) => Promise<void>;
}) {
  const tx = useText();

  const assigned = new Set(connection.application_ids);
  const ready = connection.validated && connection.secret_configured && assigned.size > 0;
  return (
    <Box
      component="article"
      sx={{
        borderRadius: "16px",
        borderWidth: "1px",
        borderStyle: "solid",
        borderColor: identityColors.border,
        backgroundColor: identityColors.paper,
        p: 2.5,
        "@media (min-width:600px)": { p: 3 },
      }}
    >
      <Box
        component="div"
        sx={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 1.5,
        }}
      >
        <div>
          <Box component="h3" sx={{ fontWeight: 600, color: identityColors.ink }}>
            {connection.display_name}
          </Box>
          <Box component="p" sx={{ mt: 0.5, fontSize: "0.875rem", color: identityColors.muted }}>
            {connection.alias} {tx("· OIDC · ")}
            {connection.enabled ? tx("Enabled") : tx("Disabled")}
          </Box>
        </div>
        <FormControlLabel
          control={
            <Checkbox
              checked={connection.enabled}
              disabled={saving || (!connection.enabled && !ready)}
              onChange={(event) =>
                void mutate(
                  `/realms/${realm}/buyer-api/connections/${connection.id}`,
                  { method: "PATCH", body: JSON.stringify({ enabled: event.target.checked }) },
                  event.target.checked
                    ? "Connection enabled."
                    : "Connection disabled; linked sessions were revoked.",
                )
              }
            />
          }
          label={tx("Enable connection")}
        />
      </Box>
      <Box
        component="dl"
        sx={{
          mt: 2,
          display: "grid",
          gap: 1.5,
          fontSize: "0.875rem",
          "@media (min-width:600px)": { gridTemplateColumns: "repeat(2, minmax(0, 1fr))" },
        }}
      >
        <div>
          <Box
            component="dt"
            sx={{
              fontSize: "0.75rem",
              fontWeight: 600,
              textTransform: "uppercase",
              letterSpacing: ".025em",
              color: identityColors.muted,
            }}
          >
            {tx("Issuer")}
          </Box>
          <Box component="dd" sx={{ mt: 0.5, overflowWrap: "anywhere" }}>
            {connection.preset
              ? `${connectionProviders.find((option) => option.value === connection.preset)?.label ?? connection.preset} · `
              : ""}
            {connection.issuer}
          </Box>
        </div>
        <div>
          <Box
            component="dt"
            sx={{
              fontSize: "0.75rem",
              fontWeight: 600,
              textTransform: "uppercase",
              letterSpacing: ".025em",
              color: identityColors.muted,
            }}
          >
            {tx("Client ID")}
          </Box>
          <Box component="dd" sx={{ mt: 0.5, overflowWrap: "anywhere" }}>
            {connection.client_id}
          </Box>
        </div>
        <div>
          <Box
            component="dt"
            sx={{
              fontSize: "0.75rem",
              fontWeight: 600,
              textTransform: "uppercase",
              letterSpacing: ".025em",
              color: identityColors.muted,
            }}
          >
            {tx("Discovery")}
          </Box>
          <Box component="dd" sx={{ mt: 0.5 }}>
            {connection.validated ? tx("Validated") : tx("Not validated")}
          </Box>
        </div>
        <div>
          <Box
            component="dt"
            sx={{
              fontSize: "0.75rem",
              fontWeight: 600,
              textTransform: "uppercase",
              letterSpacing: ".025em",
              color: identityColors.muted,
            }}
          >
            {tx("Client secret")}
          </Box>
          <Box component="dd" sx={{ mt: 0.5 }}>
            {connection.secret_configured ? tx("Configured") : tx("Missing")}
          </Box>
        </div>
      </Box>
      {connection.callback_uri ? (
        <Box component="p" sx={{ mt: 1.5, fontSize: "0.875rem" }}>
          {tx("Register this exact callback with the provider: ")}
          <Box component="code" sx={{ overflowWrap: "anywhere", fontSize: "0.75rem" }}>
            {connection.callback_uri}
          </Box>
        </Box>
      ) : (
        <Box component="p" sx={{ mt: 1.5, fontSize: "0.875rem", color: identityColors.muted }}>
          {tx("Set BROWSER_ORIGIN to show the exact broker callback URI.")}
        </Box>
      )}
      <Box component="fieldset" sx={{ mt: 2, "& > :not([hidden]) ~ :not([hidden])": { marginTop: 1 } }}>
        <Box component="legend" sx={{ fontSize: "0.875rem", fontWeight: 600, color: identityColors.ink }}>
          {tx("Applications allowed to use this connection")}
        </Box>
        {applications.map((app) => (
          <FormControlLabel
            key={app.id}
            control={
              <Checkbox
                checked={assigned.has(app.id)}
                onChange={(event) => {
                  const next = new Set(assigned);
                  if (event.target.checked) next.add(app.id);
                  else next.delete(app.id);
                  void mutate(
                    `/realms/${realm}/buyer-api/connections/${connection.id}/applications`,
                    { method: "PUT", body: JSON.stringify({ application_ids: [...next] }) },
                    "Application access saved and audited.",
                  );
                }}
              />
            }
            label={tx(app.client_id)}
          />
        ))}
        {applications.length === 0 ? (
          <Box component="p" sx={{ fontSize: "0.875rem", color: identityColors.muted }}>
            {tx("Create an enabled application before enabling this connection.")}
          </Box>
        ) : null}
      </Box>
      <Box component="div" sx={{ mt: 2, display: "flex", flexWrap: "wrap", gap: 1.5 }}>
        <Button
          type="button"
          disabled={saving}
          onClick={() =>
            void mutate(
              `/realms/${realm}/buyer-api/connections/${connection.id}/validate`,
              { method: "POST" },
              "Provider discovery validated and audited.",
            )
          }
          variant="text"
        >
          {tx("Validate issuer")}
        </Button>
        <Box component="details" sx={{ minWidth: "min(100%,22rem)" }}>
          <Box
            component="summary"
            sx={{
              display: "flex",
              minHeight: 5.5,
              cursor: "pointer",
              alignItems: "center",
              fontWeight: 600,
              color: identityColors.primary,
            }}
          >
            {tx("Rotate client secret")}
          </Box>
          <Box
            component="form"
            sx={{ mt: 1, display: "flex", flexWrap: "wrap", gap: 1 }}
            onSubmit={(event) => {
              event.preventDefault();
              const formElement = event.currentTarget;
              const secret = String(new FormData(formElement).get("secret") ?? "");
              void mutate(
                `/realms/${realm}/buyer-api/connections/${connection.id}/secret`,
                { method: "PUT", body: JSON.stringify({ client_secret: secret }) },
                "Client secret encrypted and rotated.",
              ).then(() => formElement.reset());
            }}
          >
            <TextField
              id={`connection-secret-${connection.id}`}
              label={tx("New client secret")}
              name="secret"
              type="password"
              required
              autoComplete="new-password"
              slotProps={{ htmlInput: { minLength: 16, maxLength: 4096 } }}
              sx={{ minWidth: 0, flex: "1 1 0%" }}
            />
            <Button type="submit" disabled={saving} variant="text">
              {tx("Save secret")}
            </Button>
          </Box>
          {connection.secret_configured && !connection.enabled ? (
            <Button
              type="button"
              disabled={saving}
              onClick={() =>
                void mutate(
                  `/realms/${realm}/buyer-api/connections/${connection.id}/secret`,
                  { method: "DELETE" },
                  "Connection secret cleared.",
                )
              }
              sx={{ mt: 1 }}
              variant="text"
            >
              {tx("Clear stored secret")}
            </Button>
          ) : null}
        </Box>
      </Box>
      {!ready && !connection.enabled ? (
        <Box component="p" sx={{ mt: 1.5, fontSize: "0.75rem", color: identityColors.muted }}>
          {tx(
            "To enable: validate issuer discovery, configure the client secret, and assign at least one application.",
          )}
        </Box>
      ) : null}
    </Box>
  );
}
