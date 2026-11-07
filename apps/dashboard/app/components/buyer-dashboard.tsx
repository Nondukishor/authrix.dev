"use client";

import { identityColors } from "../design-tokens";


import Link from "next/link";
import { contrastTextColor } from "./auth-shell";
import { ApplicationIntegration } from "./application-integration";
import { ActivityAnalytics, ActivityAnalyticsData } from "./activity-analytics";
import { Alert, AppBar, Avatar, Box, Button, Checkbox, Chip, CircularProgress, Divider, Drawer, FormControlLabel, IconButton, List, ListItemButton, ListItemIcon, ListItemText, MenuItem, Paper, TextField, Toolbar, Typography, useMediaQuery } from "@mui/material";
import MenuRounded from "@mui/icons-material/MenuRounded";
import CloseRounded from "@mui/icons-material/CloseRounded";
import ExpandLessRounded from "@mui/icons-material/ExpandLessRounded";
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
import QueryStatsRounded from "@mui/icons-material/QueryStatsRounded";
import StorefrontRounded from "@mui/icons-material/StorefrontRounded";
import ExtensionRounded from "@mui/icons-material/ExtensionRounded";
import SettingsRounded from "@mui/icons-material/SettingsRounded";
import CreditCardRounded from "@mui/icons-material/CreditCardRounded";
import ManageAccountsRounded from "@mui/icons-material/ManageAccountsRounded";
import { FormEvent, ReactNode, useCallback, useEffect, useState } from "react";

type Scope = { organization_id: string; name: string; permissions: { permission: string; subtree: boolean }[] };
type Organization = { id: string; name: string; depth: number };
type User = { id: string; username: string; email: string | null; enabled: boolean; organizations: string[] };
type Summary = { selected_plan: string; effective_plan: string; subscription_state: string; mau: number; mau_quota: number; applications: number; organizations: number; recent_security_events: number };
type TenantSecurityPolicy = {
  password_min_bytes: number;
  session_lifetime_minutes: number;
  login_max_attempts: number;
  login_window_minutes: number;
  login_lockout_minutes: number;
};
type BuyerScope = { id: string; name: string };
type ApplicationAction = "redirects" | "rotate" | "scopes" | "disable" | "delete";
type Application = { id: string; client_id: string; confidential: boolean; enabled: boolean; revision: number; scope_assignments: {scope_id: string; kind: string}[]; redirect_uris: string[]; post_logout_redirect_uris: string[] };
type BuyerConnection = { id: string; alias: string; display_name: string; issuer: string; client_id: string; enabled: boolean; validated: boolean; secret_configured: boolean; application_ids: string[]; callback_uri: string | null };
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
  { section: "application-profile", label: "Application Profile", icon: <SettingsSuggestRounded fontSize="small" /> },
] as const;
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
  { label: "IDENTITY & ACCESS", sections: ["authentication", "organizations", "users", "branding", "security"] },
  { label: "OPERATIONS", sections: ["actions", "streams", "monitoring"] },
  { label: "WORKSPACE", sections: ["marketplace", "extensions", "settings", "billing"] },
];
const planned: Partial<Record<Section, string>> = {
  actions: "Reviewed and isolated identity-flow actions are planned.",
  streams: "Signed event delivery to approved destinations is planned.",
  monitoring: "Authentication metrics, thresholds, and alert routing are planned.",
  marketplace: "A curated integration catalog with permission and license review is planned.",
  extensions: "Reviewed workspace add-ons with versioning and rollback are planned.",
};

type Environment = { id: string; name: string; environment: "development" | "staging" | "uat" | "production" };
type Environments = { tenant: string; workspace_id: string; workspace_name: string; can_manage: boolean; can_create_production: boolean; environments: Environment[] };
type Workspace = { scope: Scope; organizations: Organization[]; users: User[]; summary: Summary | null; applications: Application[] | null; environments: Environments | null; catalog: BuyerScope[] };
class DashboardError extends Error { constructor(message: string, readonly status: number) { super(message); } }
async function api<T>(path: string, options: RequestInit = {}, signal?: AbortSignal): Promise<T> { const response = await fetch(`/api-backend${path}`, { cache: "no-store", credentials: "same-origin", ...options, signal, headers: { "Content-Type": "application/json", ...options.headers } }); const text = response.status === 204 ? "" : await response.text(); if (!response.ok) throw new DashboardError(text || `Identity service returned ${response.status}`, response.status); return (text ? JSON.parse(text) : null) as T; }
const plans = [{ id: "free", name: "Free", quota: "25,000 draft MAU", detail: "$0/month USD proposed. Usage limits are not enforced." }, { id: "essentials", name: "Essentials", quota: "500 draft MAU", detail: "$35/month USD proposed. Paid features and usage limits are not active." }, { id: "professional", name: "Professional", quota: "500 draft MAU", detail: "$240/month USD proposed. Paid features and usage limits are not active." }, { id: "enterprise", name: "Enterprise", quota: "Custom", detail: "Custom pricing and terms are not configured." }] as const;
function Metric({ label, value, detail }: { label: string; value: string; detail: string }) { return <Box component="article" sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5,"boxShadow":"0 1px 2px 0 rgb(0 0 0 / .05)"}}><Box component="p" sx={{"fontSize":"0.875rem","fontWeight":500,"color":identityColors.muted}}>{label}</Box><Box component="p" sx={{"mt":1,"fontSize":"1.875rem","fontWeight":600,"letterSpacing":"-.025em","color":identityColors.ink}}>{value}</Box><Box component="p" sx={{"mt":1,"fontSize":"0.875rem","color":identityColors.muted}}>{detail}</Box></Box>; }
function Locked({ title, detail }: { title: string; detail: string }) { return <Box component="section" sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":3}}><Box component="span" sx={{"borderRadius":"9999px","backgroundColor":identityColors.surface,"px":1.25,"py":0.5,"fontSize":"0.75rem","fontWeight":600,"color":identityColors.muted}}>Planned capability</Box><Box component="h2" sx={{"mt":2,"fontSize":"1.125rem","fontWeight":600,"color":identityColors.ink}}>{title}</Box><Box component="p" sx={{"mt":1,"maxWidth":"42rem","fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.muted}}>{detail}</Box><Box component="p" sx={{"mt":2,"fontSize":"0.75rem","lineHeight":"1.25rem","color":identityColors.muted}}>This control is not enabled in the API yet. It is not a plan entitlement or a security guarantee.</Box></Box>; }

function usageThreshold({ mau, mau_quota }: Summary) {
  if (mau_quota <= 0) return null;
  const ratio = mau / mau_quota;
  if (ratio >= 1) return 100;
  if (ratio >= 0.8) return 80;
  if (ratio >= 0.5) return 50;
  return null;
}

function WorkspaceNotifications({ summary, billingHref }: { summary: Summary; billingHref: string }) {
  const threshold = usageThreshold(summary);
  const planNotice = summary.subscription_state === "suspended"
    ? "The workspace subscription is suspended."
    : summary.subscription_state === "manual_review"
      ? "The workspace subscription is in manual review."
      : null;
  const count = Number(threshold !== null) + Number(planNotice !== null);
  return (
    <Box component="details" sx={{"@media (min-width:600px)":{"position":"relative"}}}>
      <Box component="summary" sx={{"display":"flex","minHeight":5.5,"cursor":"pointer","alignItems":"center","gap":1,"borderRadius":"8px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"px":1.5,"fontSize":"0.875rem","fontWeight":500}}>
        Notifications <Box component="span" sx={{"borderRadius":"9999px","backgroundColor":identityColors.surface,"px":1}} aria-label={`${count} workspace notices`}>{count}</Box>
      </Box>
      <Box component="section" aria-label="Workspace notifications" sx={{"position":"absolute","insetInline":2,"zIndex":10,"mt":1,"@media (min-width:600px)":{"width":32,"left":"auto","right":0},"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2,"boxShadow":"0 10px 15px -3px rgb(0 0 0 / .1), 0 4px 6px -4px rgb(0 0 0 / .1)"}}>
        <Box component="h2" sx={{"fontWeight":600}}>Workspace notifications</Box>
        {count ? (
          <Box component="ul" sx={{"mt":1,"listStyleType":"disc","& > :not([hidden]) ~ :not([hidden])":{"marginTop":1},"pl":2.5,"fontSize":"0.875rem","color":identityColors.muted}}>
            {planNotice ? <li>{planNotice}</li> : null}
            {threshold !== null ? <li>Monthly active users have reached {threshold}% of the draft target. No usage cap is enforced.</li> : null}
          </Box>
        ) : <Box component="p" sx={{"mt":1,"fontSize":"0.875rem","color":identityColors.muted}}>No current subscription or usage notices.</Box>}
        <Box component="a" href={billingHref} sx={{"mt":1,"display":"inline-flex","minHeight":5.5,"alignItems":"center","fontSize":"0.875rem","fontWeight":600,"color":identityColors.primary,"textDecoration":"underline"}}>View usage and billing</Box>
      </Box>
    </Box>
  );
}

export function BuyerDashboard({ realm, requestedSection }: { realm: string; requestedSection?: string }) {
 const section: Section = requestedSection && Object.hasOwn(sections, requestedSection)
   ? requestedSection as Section
   : "home";
 const sectionHref = (target: Section) => `/dashboard?${new URLSearchParams({ realm, section: target })}`;
 const [menuOpen, setMenuOpen] = useState(false);
 const desktopDrawer = useMediaQuery("(min-width:900px)");
 const [applicationsMenuOpen, setApplicationsMenuOpen] = useState(
   section === "applications" || applicationSections.some(item => item.section === section),
 );
 const [search, setSearch] = useState("");
 const [secretSection, setSecretSection] = useState<Section>("applications");
 const [data,setData]=useState<Workspace|null>(null),[error,setError]=useState<DashboardError|null>(null),[loading,setLoading]=useState(true),[notice,setNotice]=useState(""),[secret,setSecret]=useState<string|null>(null);
 const load=useCallback(async(signal?:AbortSignal)=>{setLoading(true);setError(null);try{const scopes=await api<Scope[]>(`/realms/${realm}/admin-api/scopes`,{},signal);const scope=scopes.find(item=>item.permissions.some(p=>["admin:users:read","admin:users:manage"].includes(p.permission)));if(!scope)throw new DashboardError("This account has no organization administration scope.",403);const [organizations,users,buyer]=await Promise.all([api<Organization[]>(`/realms/${realm}/admin-api/orgs/${scope.organization_id}/organizations`,{},signal),api<User[]>(`/realms/${realm}/admin-api/orgs/${scope.organization_id}/users`,{},signal),api<Summary>(`/realms/${realm}/buyer-api/summary`,{},signal).catch((e:DashboardError)=>e.status===403?null:Promise.reject(e))]);const [applications, environments, catalog] = buyer ? await Promise.all([
   api<Application[]>(`/realms/${realm}/buyer-api/applications`, {}, signal),
   api<Environments>(`/realms/${realm}/buyer-api/environments`, {}, signal),
   api<BuyerScope[]>(`/realms/${realm}/buyer-api/application-scopes`, {}, signal),
 ]) : [null, null, []];
 setData({scope,organizations,users,summary:buyer,applications,environments,catalog});}catch(caught){if(caught instanceof DOMException&&caught.name==="AbortError")return;setData(null);setError(caught instanceof DashboardError?caught:new DashboardError("Could not load workspace data from the identity service.",0));}finally{setLoading(false)}},[realm]);
 useEffect(()=>{const controller=new AbortController();void load(controller.signal);return()=>controller.abort()},[load]);
 const choosePlan=async(plan:string)=>{setNotice("");try{if(plan==="essentials"||plan==="professional"){const result=await api<{checkout_url:string}>(`/realms/${realm}/buyer-api/checkout`,{method:"POST",body:JSON.stringify({plan})});window.location.assign(result.checkout_url);return}await api(`/realms/${realm}/buyer-api/plan`,{method:"POST",body:JSON.stringify({plan})});setNotice(`Your ${plan} request was recorded. No payment or entitlement change occurred.`);await load()}catch(e){setNotice(e instanceof Error?e.message:"Plan request failed.")}};
 const createApplication=async(event:FormEvent<HTMLFormElement>)=>{event.preventDefault();const formElement=event.currentTarget;const form=new FormData(formElement);setNotice("");setSecret(null);try{const result=await api<Application&{client_secret?:string}>(`/realms/${realm}/buyer-api/applications`,{method:"POST",body:JSON.stringify({client_id:form.get("client_id"),redirect_uris:[form.get("redirect_uri")],post_logout_redirect_uris:form.get("logout_uri")?[form.get("logout_uri")]:[],confidential:form.get("confidential")==="on"})});setSecretSection(section);setSecret(result.client_secret??null);setNotice("Application created. Save a confidential secret now; it is not shown again.");formElement.reset();await load()}catch(e){setNotice(e instanceof Error?e.message:"Application creation failed.")}};
 const updateApplication = async (event: FormEvent<HTMLFormElement>, app: Application, action: ApplicationAction) => {
   event.preventDefault();
   const form = new FormData(event.currentTarget);
   const readUris = (key: string) => String(form.get(key) ?? "").split(/\r?\n/).map(uri => uri.trim()).filter(Boolean);
   const path = `/realms/${realm}/buyer-api/applications/${app.id}`;
   setNotice("");
   setSecret(null);
   try {
     if (action === "rotate") {
       const result = await api<{ client_secret: string }>(`${path}/rotate-secret`, {
         method: "POST",
         body: JSON.stringify({ expected_revision: app.revision, confirmed: form.get("confirmed") === "on" }),
       });
       setSecretSection(section);
       setSecret(result.client_secret);
       setNotice("Client secret rotated.");
     } else if (action === "scopes") {
       const assignments = [...form.entries()].flatMap(([scope_id, kind]) =>
         kind === "default" || kind === "optional" ? [{scope_id, kind}] : []);
       await api(`${path}/scopes`, {
         method: "PUT", body: JSON.stringify({ expected_revision: app.revision, assignments }),
       });
       setNotice("Application scopes saved.");
     } else if (action === "disable" || action === "delete") {
       await api(`${path}/lifecycle`, {
         method: "POST", body: JSON.stringify({action, expected_revision: app.revision, confirm_client_id: form.get("confirm_client_id")}),
       });
       setNotice(action === "disable" ? "Application disabled." : "Application deleted.");
     } else {
       await api(path, {
         method: "PATCH",
         body: JSON.stringify({ expected_revision: app.revision, redirect_uris: readUris("redirect_uris"),
           post_logout_redirect_uris: readUris("post_logout_redirect_uris") }),
       });
       setNotice("Application redirects saved.");
     }
     await load();
   } catch (error) {
     setNotice(error instanceof Error ? error.message : "Application update failed.");
   }
 };
 const currentEnvironment = data?.environments?.environments.find(item => item.id === realm);
 const searchTerm = search.trim().toLowerCase();
 const matchingApplicationSections = applicationSections.filter(item => item.label.toLowerCase().includes(searchTerm));
 const visibleGroups = sectionGroups.map(group => ({
   ...group,
   sections: group.sections.filter(item => item === "applications"
     ? sections.applications.toLowerCase().includes(searchTerm) || matchingApplicationSections.length > 0
     : !applicationSections.some(child => child.section === item) && sections[item].toLowerCase().includes(searchTerm)),
 })).filter(group => group.sections.length > 0);
 if (!data) {
   const requiresSignIn = error?.status === 401;
   const forbidden = error?.status === 403;
   return (
     <Box sx={{ minHeight: "100vh", display: "grid", placeItems: "center", bgcolor: identityColors.background, color: identityColors.ink, px: 2 }}>
       <Paper variant="outlined" sx={{ width: "min(100%, 520px)", p: { xs: 3, sm: 4 }, bgcolor: identityColors.paper, color: identityColors.ink, borderColor: identityColors.border }}>
         <Typography component="h1" variant="h4">
           {loading ? "Checking workspace access" : requiresSignIn ? "Sign in to your workspace" : forbidden ? "Workspace access required" : "Workspace unavailable"}
         </Typography>
         <Typography color="text.secondary" sx={{ mt: 1.5 }}>
           {loading ? "Verifying your signed-in session and workspace permissions…" : requiresSignIn ? "Your session is missing or expired. Sign in to continue." : forbidden ? "This account is not allowed to manage this workspace." : error?.message ?? "Workspace data could not be loaded."}
         </Typography>
         {loading ? <CircularProgress size={24} aria-label="Verifying access" sx={{ mt: 2 }} /> : null}
         {!loading ? <Button component={Link} variant="contained" sx={{ mt: 2 }} href={requiresSignIn ? `/browser/login?${new URLSearchParams({ return_to: `/dashboard?realm=${realm}` })}` : "/workspaces"}>
           {requiresSignIn ? "Sign in" : "Back to workspaces"}
         </Button> : null}
       </Paper>
     </Box>
   );
 }
 return (
   <Box sx={{
     minHeight: "100vh",
     bgcolor: identityColors.background,
     color: identityColors.ink,
     colorScheme: "light",
   }}>
     <Box component="a" href="#workspace-content" sx={{ position: "absolute", left: -10000, top: "auto", width: 1, height: 1, overflow: "hidden", "&:focus": { left: 16, top: 8, width: "auto", height: "auto", zIndex: 1400, p: 1.5, bgcolor: identityColors.paper, borderRadius: 1 } }}>
       Skip to workspace content
     </Box>
     <AppBar position="relative" color="inherit" sx={{ borderBottom: 1, borderColor: identityColors.border, bgcolor: identityColors.paper, color: identityColors.ink }}>
       <Toolbar disableGutters sx={{ width: "100%", minWidth: 0, px: { xs: 2, sm: 3 }, py: 1, minHeight: "68px !important", flexWrap: "wrap", justifyContent: "space-between", gap: 1 }}>
         <Link href="/" style={{ display: "inline-flex", minHeight: 44, alignItems: "center", color: "inherit", textDecoration: "none", fontWeight: 750, fontSize: "1.15rem", letterSpacing: "-.03em" }}>Identity</Link>
         <Box sx={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 1, flexWrap: "wrap", minWidth: 0, width: { xs: "100%", sm: "auto" }, flex: { xs: "1 1 100%", sm: "0 1 auto" } }}>
           {data?.environments && currentEnvironment ? (
             <Box component="details" sx={{ minWidth: 0, "@media (min-width:600px)":{"position":"relative"}}}>
               <Box component="summary" sx={{"display":"flex","minHeight":5.5,"maxWidth":"min(45vw,24rem)","cursor":"pointer","alignItems":"center","borderRadius":"8px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"px":1.5,"fontSize":"0.875rem","fontWeight":500}}>
                 <Box component="span" sx={{"overflow":"hidden","textOverflow":"ellipsis","whiteSpace":"nowrap"}}>{data.environments.workspace_name} / {environmentLabel(currentEnvironment.environment)}</Box>
               </Box>
               <Paper variant="outlined" sx={{ position: "absolute", insetInline: 16, zIndex: 1200, mt: 1, p: 1.5, width: { sm: 288 }, right: { sm: 16 }, left: { sm: "auto" } }}>
                 <Box component="nav" aria-label="Environments" sx={{ maxHeight: 224, overflowY: "auto" }}>
                   {data.environments.environments.map(item => <ListItemButton key={item.id} component={Link} href={`/dashboard?${new URLSearchParams({ realm: item.id, section })}`} selected={item.id === realm} sx={{ minHeight: 44, borderRadius: 1, overflowWrap: "anywhere" }}>{environmentLabel(item.environment)}</ListItemButton>)}
                 </Box>
                 <Divider sx={{ my: 1 }} />
                 <Button component={Link} href={`/workspaces/${data.environments.workspace_id}`} variant="text">Manage workspace environments</Button>
               </Paper>
             </Box>
           ) : null}
           {data?.summary && !loading ? <WorkspaceNotifications summary={data.summary} billingHref={sectionHref("billing")} /> : null}
           <Button component={Link} href="/swagger-ui/" variant="outlined" color="inherit" sx={{ display: { xs: "none", sm: "inline-flex" } }}>API docs</Button>
           <IconButton aria-label="Toggle navigation" aria-controls="workspace-navigation" aria-expanded={menuOpen} onClick={() => setMenuOpen(open => !open)} sx={{ display: { xs: "inline-flex", md: "none" }, color: "inherit" }}>
             {menuOpen ? <CloseRounded /> : <MenuRounded />}
           </IconButton>
           <IconButton component={Link} href={`/realms/${realm}/console/account`} aria-label="Account profile" sx={{ p: 0.25 }}>
             <Avatar sx={{ width: 36, height: 36, bgcolor: identityColors.primaryDark, color: identityColors.mint }}><ManageAccountsRounded fontSize="small" /></Avatar>
           </IconButton>
         </Box>
       </Toolbar>
     </AppBar>
     <Box sx={{ display: "grid", gridTemplateColumns: desktopDrawer ? "264px minmax(0,1fr)" : "minmax(0,1fr)" }}>
       {desktopDrawer || menuOpen ? <Drawer
         id="workspace-navigation"
         component="aside"
         variant={desktopDrawer ? "permanent" : "temporary"}
         open={desktopDrawer || menuOpen}
         onClose={() => setMenuOpen(false)}
         sx={{
           width: { md: 264 },
           flexShrink: 0,
           "& .MuiDrawer-paper": {
             boxSizing: "border-box",
             width: { xs: 288, md: 264 },
             top: "68px",
             height: "calc(100vh - 68px)",
             display: "flex",
             flexDirection: "column",
             overflow: "hidden",
             bgcolor: identityColors.paper,
             color: identityColors.ink,
             borderRight: `1px solid ${identityColors.border}`,
             backgroundImage: "none",
           },
           "& .MuiPaper-root": { bgcolor: identityColors.paper, color: identityColors.ink, borderColor: identityColors.border },
           "& .MuiTypography-root": { color: identityColors.ink },
           "& .MuiTypography-colorTextSecondary": { color: identityColors.muted },
           "& .MuiListItemButton-root.Mui-selected": { bgcolor: identityColors.primaryLight, color: identityColors.primary },
           "& .MuiListItemButton-root.Mui-selected .MuiListItemIcon-root": { color: identityColors.primary },
           "& .MuiListItemButton-root.Mui-selected:hover": { bgcolor: identityColors.primaryLight },
           "& .MuiListItemButton-root:hover": { bgcolor: identityColors.surface },
           "& .MuiListItemIcon-root": { color: identityColors.muted },
           "& .MuiInputBase-root": { color: identityColors.ink },
           "& .MuiInputLabel-root": { color: identityColors.muted },
         }}
       >
         <Box sx={{ p: 1.5, borderBottom: 1, borderColor: identityColors.border }}>
           <Paper variant="outlined" sx={{ display: "flex", alignItems: "center", gap: 1.25, p: 1.25, borderRadius: 2, bgcolor: identityColors.background }}>
             <Box aria-hidden="true" sx={{ width: 34, height: 34, flexShrink: 0, display: "grid", placeItems: "center", border: `1px solid ${identityColors.border}`, borderRadius: "50%", color: identityColors.primary, fontSize: 14, fontWeight: 700 }}>W</Box>
             <Box sx={{ minWidth: 0, flex: 1 }}>
               <Typography sx={{ fontSize: 13, fontWeight: 650, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{data?.environments?.tenant ?? data?.scope.name ?? "Workspace"}</Typography>
               <Typography variant="caption" color="text.secondary" sx={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{currentEnvironment ? `${currentEnvironment.name} · ${environmentLabel(currentEnvironment.environment)}` : "Buyer workspace"}</Typography>
             </Box>
             <ExpandMoreRounded fontSize="small" aria-hidden="true" />
           </Paper>
           <Typography variant="overline" color="text.secondary" sx={{ display: "block", mt: 1.5 }}>Organization scope</Typography>
           <Typography sx={{ mt: .25, fontWeight: 700, overflowWrap: "anywhere", fontSize: 14 }}>{data?.scope.name ?? "Workspace"}</Typography>
           <TextField type="search" label="Find a section" size="small" fullWidth value={search} onChange={event => setSearch(event.target.value)} sx={{ mt: 2 }} />
         </Box>
         <Box component="nav" aria-label="Workspace sections" sx={{ p: 1.25, display: "flex", flex: 1, flexDirection: "column", gap: 1.5, minHeight: 0, overflowX: "hidden", overflowY: "auto" }}>
           {visibleGroups.map(group => <Box component="section" aria-label={group.label} key={group.label} sx={{ minWidth: 0, flexShrink: 0 }}>
             <Typography variant="overline" color="text.secondary" sx={{ display: "block", px: 1.25, pb: .5, fontSize: 10, letterSpacing: 1.1, lineHeight: "24px", fontWeight: 700 }}>{group.label}</Typography>
             <Box sx={{ display: "flex", flexDirection: "column", gap: .25 }}>
               {group.sections.map(item => item === "applications" ? <Box key={item} sx={{ width: "100%", minWidth: 0, flexShrink: 0, borderRadius: 1.5, overflow: "hidden" }}>
                 <Box sx={{ display: "flex", minHeight: 44, alignItems: "center" }}>
                   <ListItemButton component={Link} href={sectionHref("applications")} selected={section === "applications" || applicationSections.some(child => child.section === section)} onClick={() => { setSearch(""); setApplicationsMenuOpen(true); setSecret(null); setNotice(""); }} sx={{ minHeight: 44, flex: 1, borderRadius: 1.5, px: 1.25 }}>
                     <ListItemIcon sx={{ minWidth: 36 }}><AppsRounded fontSize="small" /></ListItemIcon>
                     <ListItemText primary="Applications" sx={{ "& .MuiListItemText-primary": { fontSize: 13.5, fontWeight: 650 } }} />
                   </ListItemButton>
                   <IconButton aria-label="Toggle Applications submenu" aria-expanded={applicationsMenuOpen} onClick={() => setApplicationsMenuOpen(open => !open)} size="small" sx={{ mr: .5, color: identityColors.muted, width: 36, height: 36 }}>
                     {applicationsMenuOpen ? <ExpandLessRounded /> : <ExpandMoreRounded />}
                   </IconButton>
                 </Box>
                 {applicationsMenuOpen ? <List component="nav" aria-label="Applications submenu" disablePadding sx={{ pl: 2.25, pb: .5, borderLeft: `1px solid ${identityColors.border}`, ml: 2.4, my: .25 }}>
                   {matchingApplicationSections.map(child => <ListItemButton key={child.section} component={Link} href={sectionHref(child.section)} selected={section === child.section} onClick={() => { setSearch(""); setApplicationsMenuOpen(true); setSecret(null); setNotice(""); }} sx={{ minHeight: 38, borderRadius: 1.25, px: 1, my: .25 }}>
                     <ListItemIcon sx={{ minWidth: 30, "& .MuiSvgIcon-root": { fontSize: 17 } }}>{child.icon}</ListItemIcon>
                     <ListItemText primary={child.label} sx={{ "& .MuiListItemText-primary": { fontSize: 12.5, fontWeight: section === child.section ? 650 : 500 } }} />
                   </ListItemButton>)}
                 </List> : null}
               </Box> : <ListItemButton key={item} component={Link} href={sectionHref(item)} selected={section === item} onClick={() => { setSearch(""); setSecret(null); setNotice(""); }} sx={{ minHeight: 44, width: "100%", flexShrink: 0, borderRadius: 1.5, px: 1.25 }}>
                 <ListItemIcon sx={{ minWidth: 36 }}>{sectionIcons[item]}</ListItemIcon>
                 <ListItemText primary={sections[item]} sx={{ "& .MuiListItemText-primary": { fontSize: 13.5, fontWeight: 600 } }} />
                 {planned[item] ? <Chip label="Planned" size="small" variant="outlined" sx={{ color: identityColors.muted, borderColor: identityColors.border, bgcolor: identityColors.surface, fontSize: 10, height: 22, "& .MuiChip-label": { px: .75 } }} /> : null}
               </ListItemButton>)}
             </Box>
           </Box>)}
           {visibleGroups.length === 0 ? <Typography role="status" variant="body2" color="text.secondary" sx={{ p: 1.5 }}>No matching sections.</Typography> : null}
         </Box>
         <Divider sx={{ borderColor: identityColors.border }} />
         <Box sx={{ p: 1 }}>
           <ListItemButton component={Link} href={`/realms/${realm}/console/account`} sx={{ minHeight: 58, borderRadius: 1.5, px: 1.25 }}>
             <Avatar sx={{ width: 34, height: 34, bgcolor: identityColors.primaryDark, color: identityColors.mint, mr: 1.25 }}><ManageAccountsRounded fontSize="small" /></Avatar>
             <ListItemText primary="Account settings" secondary="Profile and sign-in" sx={{ "& .MuiListItemText-primary": { fontSize: 12.5, fontWeight: 650 }, "& .MuiListItemText-secondary": { color: identityColors.muted, fontSize: 11.5 } }} />
           </ListItemButton>
         </Box>
       </Drawer> : null}
       <Box component="main" id="workspace-content" tabIndex={-1} sx={{ minWidth: 0, px: { xs: 2, sm: 3.5, lg: 4.5 }, pb: 6, pt: { xs: 3, lg: 4 } }}>
         <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 2, flexWrap: "wrap", mb: 3 }}>
           <Typography component="h1" variant="h2" sx={{ fontSize: { xs: "1.8rem", sm: "2rem" } }}>{section === "applications" ? "Application" : sections[section]}</Typography>
           <Button variant="outlined" color="inherit" onClick={() => void load()} type="button">Refresh</Button>
         </Box>
         {notice ? <Alert severity="info" role="status" sx={{ mb: 2 }}>{notice}</Alert> : null}
         {secret && section === secretSection ? <Alert severity="warning" role="alert" sx={{ mb: 2 }}><Typography sx={{ fontWeight: 700 }}>Copy your client secret now</Typography><Box component="code" sx={{ display: "block", overflowX: "auto", mt: 1.5, p: 1.5, bgcolor: "action.hover", borderRadius: 1 }}>{secret}</Box><Typography variant="caption">It is never returned by this dashboard again.</Typography></Alert> : null}
         {loading ? <Paper variant="outlined" role="status" sx={{ p: 2.5, color: identityColors.muted }}>Loading authorized workspace data…</Paper> : error?.status === 401 ? <Paper variant="outlined" sx={{ p: 3 }}><Typography variant="h5">Sign in to your workspace</Typography><Button component={Link} variant="contained" sx={{ mt: 2 }} href={`/browser/login?${new URLSearchParams({ return_to: `/dashboard?realm=${realm}` })}`}>Sign in</Button></Paper> : error ? <Alert severity="error" role="alert"><Typography sx={{ fontWeight: 700 }}>{error.status === 403 ? "Access not available" : "Workspace data could not be loaded"}</Typography>{error.message}</Alert> : data && section === "settings" && data.environments ? <WorkspaceEnvironmentSettings environments={data.environments} currentEnvironment={currentEnvironment} /> : data ? <Body realm={realm} section={section} sectionHref={sectionHref} data={data} choosePlan={choosePlan} createApplication={createApplication} updateApplication={updateApplication} /> : null}
       </Box>
     </Box>
   </Box>
 );
}
function Body({realm, section, sectionHref, data, choosePlan, createApplication, updateApplication}: {
  realm: string;
  section: Section;
  sectionHref: (target: Section) => string;
  data: Workspace;
  choosePlan: (plan: string) => Promise<void>;
  createApplication: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  updateApplication: (event: FormEvent<HTMLFormElement>, app: Application, action: ApplicationAction) => Promise<void>;
}) {
 if (section === "activity") return <Activity realm={realm} />;
 if (section === "authentication") return <AuthenticationSettings realm={realm} />;
 if (section === "security") return <SecuritySettings realm={realm} summary={data.summary} sectionHref={sectionHref} />;
 if (section === "branding") return <BrandingSettings realm={realm} />;
 const plannedDetail = planned[section];
 if (plannedDetail) return <Locked title={sections[section]} detail={plannedDetail}/>;
 if (!data.summary && ["home", "applications", "apis", "sso", "application-profile", "billing"].includes(section)) {
   return <Box component="section" sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":3}}>
     <Box component="h2" sx={{"fontWeight":600,"color":identityColors.ink}}>Workspace owner access required</Box>
     <Box component="p" sx={{"mt":1,"fontSize":"0.875rem","color":identityColors.muted}}>Contact a workspace owner for access to applications, usage, and subscription controls.</Box>
   </Box>;
 }
 if (section === "home" && data.summary) {
   const summary = data.summary;
   const hasApplication = Boolean(data.applications?.length);
   return <Box component="div" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":2.5}}}>
     <Box component="section" sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.warning,"backgroundColor":identityColors.paper,"p":2.5}}>
       <Box component="h2" sx={{"fontWeight":600,"color":identityColors.ink}}>Current plan · {summary.effective_plan}</Box>
       <Box component="p" sx={{"mt":0.5,"fontSize":"0.875rem","color":identityColors.muted}}>Selected plan · {summary.selected_plan}. Status · {summary.subscription_state.replaceAll("_", " ")}. Plan requests are reviewed manually. Payment collection is unavailable.</Box>
       <Box component="a" sx={{"mt":1.5,"display":"inline-flex","minHeight":5.5,"alignItems":"center","borderRadius":"8px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"px":2,"fontSize":"0.875rem","fontWeight":600}} href={sectionHref("billing")}>View plans and usage</Box>
     </Box>
     <Box component="section" sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5,"@media (min-width:600px)":{"p":3}}}>
       <Box component="h2" sx={{"fontSize":"1.125rem","fontWeight":600,"color":identityColors.ink}}>Launch checklist</Box>
       <Box component="p" sx={{"mt":0.5,"fontSize":"0.875rem","color":identityColors.muted}}>{hasApplication ? "Application registered in this workspace." : "Start by registering an application in this workspace."}</Box>
       <Box component="div" sx={{"mt":2,"& > :not(:first-of-type)":{"borderTop":`1px solid ${identityColors.border}`},"borderColor":identityColors.border}}>
         <details open>
           <Box component="summary" sx={{"minHeight":5.5,"cursor":"pointer","py":1.5,"fontSize":"0.875rem","fontWeight":600}}>Build your integration</Box>
           <Box component="ul" sx={{"mb":1.5,"listStyleType":"disc","& > :not([hidden]) ~ :not([hidden])":{"marginTop":1},"pl":3,"fontSize":"0.875rem","color":identityColors.muted}}>
             <li>Review your selected and effective plans.</li>
             <li>{hasApplication ? "Application registration complete" : "Application registration pending"}</li>
             <li>Configure login and verify an authorization code flow with PKCE.</li>
           </Box>
           <Box component="a" sx={{"mb":1.5,"display":"inline-flex","minHeight":5.5,"alignItems":"center","borderRadius":"8px","backgroundColor":identityColors.primary,"px":2,"fontSize":"0.875rem","fontWeight":600,"color":identityColors.paper,"&:hover":{"backgroundColor":identityColors.primaryDark}}} href={sectionHref("applications")}>
             {hasApplication ? "View applications" : "Create application"}
           </Box>
         </details>
         <details>
           <Box component="summary" sx={{"minHeight":5.5,"cursor":"pointer","py":1.5,"fontSize":"0.875rem","fontWeight":600}}>Level up your integration</Box>
           <Box component="p" sx={{"pb":1.5,"fontSize":"0.875rem","color":identityColors.muted}}>Invite teammates, configure organization membership, and review sign-in and branding requirements.</Box>
         </details>
         <details>
           <Box component="summary" sx={{"minHeight":5.5,"cursor":"pointer","py":1.5,"fontSize":"0.875rem","fontWeight":600}}>Take it to production</Box>
           <Box component="p" sx={{"pb":1.5,"fontSize":"0.875rem","color":identityColors.muted}}>Review security policy, monitoring, and domain verification before using this environment with production data.</Box>
           <Box component="a" sx={{"mb":1.5,"display":"inline-flex","minHeight":5.5,"alignItems":"center","borderRadius":"8px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"px":2,"fontSize":"0.875rem","fontWeight":600}} href={sectionHref("settings")}>View workspace environments</Box>
         </details>
       </Box>
     </Box>
     <Box component="div" sx={{"display":"grid","gap":2,"@media (min-width:600px)":{"gridTemplateColumns":"repeat(2, minmax(0, 1fr))"},"@media (min-width:1536px)":{"gridTemplateColumns":"repeat(4, minmax(0, 1fr))"}}}>
       <Metric label="Monthly active users" value={`${summary.mau} / ${summary.mau_quota.toLocaleString()}`} detail="Draft target only; current plans do not enforce this limit"/>
       <Metric label="Applications" value={String(data.applications?.length ?? 0)} detail="Registered in this workspace"/>
       <Metric label="Organizations" value={String(summary.organizations)} detail="Tenant-wide hierarchy count"/>
       <Metric label="Security events" value={String(summary.recent_security_events)} detail="Relevant events in the past 7 days"/>
     </Box>
   </Box>;
 }
 if (section === "applications") return <Box component="div" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":2.5}}}>
   <Box component="section" id="application-setup" sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5,"@media (min-width:600px)":{"p":3}}}>
     <Box component="h2" sx={{"fontSize":"1.125rem","fontWeight":600,"color":identityColors.ink}}>Register an application</Box>
     <Box component="p" sx={{"mt":0.5,"fontSize":"0.875rem","color":identityColors.muted}}>Create an OAuth application. Redirects must be exact HTTPS URLs. Keep confidential client secrets on your server.</Box>
     <Box component="form" sx={{ mt: 2.5, display: "grid", gap: 2, "@media (min-width:900px)": { gridTemplateColumns: "repeat(2, minmax(0, 1fr))" } }} onSubmit={event => void createApplication(event)}>
       <TextField required fullWidth name="client_id" label="Application ID" placeholder="my-web-app" slotProps={{ htmlInput: { minLength: 2, maxLength: 160 } }} />
       <TextField required fullWidth type="url" name="redirect_uri" label="Callback URL" placeholder="https://app.example.com/callback" />
       <TextField fullWidth type="url" name="logout_uri" label="Logout URL (optional)" placeholder="https://app.example.com" />
       <FormControlLabel control={<Checkbox name="confidential" />} label="Confidential client" sx={{ minHeight: 56, ml: 0, color: identityColors.ink }} />
       <Button variant="contained" type="submit" sx={{ minHeight: 48, "@media (min-width:900px)": { gridColumn: "span 2" } }}>Create secure application</Button>
     </Box>
   </Box>
   <Box component="section" sx={{"overflow":"hidden","borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper}}>
     <Box component="div" sx={{"borderBottomWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"p":2.5}}><Box component="h2" sx={{"fontWeight":600,"color":identityColors.ink}}>Registered applications</Box><Box component="p" sx={{"mt":0.5,"fontSize":"0.875rem","color":identityColors.muted}}>Manage callback URLs, scopes, and secrets in Application Profile.</Box></Box>
     {data.applications?.map(app => <Box component="article" sx={{"display":"flex","flexWrap":"wrap","alignItems":"center","justifyContent":"space-between","gap":2,"borderBottomWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"p":2.5,"fontSize":"0.875rem"}} key={app.id}>
       <div><Box component="h3" sx={{"fontWeight":600,"color":identityColors.ink}}>{app.client_id}</Box><Box component="p" sx={{"mt":0.5,"color":identityColors.muted}}>{app.confidential ? "Confidential client" : "Public client"} · {app.enabled ? "Enabled" : "Disabled"}</Box></div>
       <Box component="a" sx={{"display":"inline-flex","minHeight":5.5,"alignItems":"center","borderRadius":"8px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"px":2,"fontWeight":600}} href={sectionHref("application-profile")}>Manage profile</Box>
     </Box>)}
     {data.applications?.length === 0 ? <Box component="p" sx={{"p":2.5,"fontSize":"0.875rem","color":identityColors.muted}}>No applications yet.</Box> : null}
   </Box>
 </Box>;
 if (section === "apis") return <Box component="div" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":2.5}}}>
   <Box component="section" sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5,"@media (min-width:600px)":{"p":3}}}>
     <Box component="h2" sx={{"fontSize":"1.125rem","fontWeight":600,"color":identityColors.ink}}>API access</Box>
     <Box component="p" sx={{"mt":1,"maxWidth":"48rem","fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.muted}}>Applications use OAuth authorization code with PKCE to receive user access tokens. This workspace currently models API access through enabled OAuth applications; it does not have a separate API resource-server registry.</Box>
     <Box component="a" sx={{"mt":2,"display":"inline-flex","minHeight":5.5,"alignItems":"center","borderRadius":"8px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"px":2,"fontSize":"0.875rem","fontWeight":600}} href="/swagger-ui/">Open API documentation</Box>
   </Box>
   {data.applications?.map(app => <Box component="article" key={app.id} sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5,"@media (min-width:600px)":{"p":3}}}>
     <Box component="div" sx={{"display":"flex","flexWrap":"wrap","alignItems":"center","justifyContent":"space-between","gap":1.5}}><div><Box component="h3" sx={{"fontWeight":600,"color":identityColors.ink}}>{app.client_id}</Box><Box component="p" sx={{"mt":0.5,"fontSize":"0.875rem","color":identityColors.muted}}>{app.enabled ? "API token requests enabled" : "Disabled · token requests blocked"} · {app.scope_assignments.length} assigned scopes</Box></div><Box component="a" href={sectionHref("application-profile")} sx={{"display":"inline-flex","minHeight":5.5,"alignItems":"center","borderRadius":"8px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"px":2,"fontSize":"0.875rem","fontWeight":600}}>Application profile</Box></Box>
     {app.enabled ? <ApplicationIntegration realm={realm} app={app} /> : null}
   </Box>)}
   {data.applications?.length === 0 ? <Box component="section" sx={{"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5,"fontSize":"0.875rem","color":identityColors.muted}}>Create an application before configuring API token access. <Box component="a" sx={{"fontWeight":600,"color":identityColors.primary,"textDecoration":"underline"}} href={sectionHref("applications")}>Register application</Box></Box> : null}
 </Box>;
 if (section === "sso") return <Box component="div" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":2}}}>
   <Box component="section" sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5}}><Box component="h2" sx={{"fontSize":"1.125rem","fontWeight":600,"color":identityColors.ink}}>Single sign-on integrations</Box><Box component="p" sx={{"mt":0.5,"fontSize":"0.875rem","color":identityColors.muted}}>Connect an external identity provider with OIDC and assign it to specific applications. This buyer setup currently supports OIDC connections.</Box></Box>
   <ConnectionsSettings realm={realm} />
 </Box>;
 if (section === "application-profile") return <Box component="div" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":2.5}}}>
   <Box component="section" sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5}}><Box component="h2" sx={{"fontSize":"1.125rem","fontWeight":600,"color":identityColors.ink}}>Application profiles</Box><Box component="p" sx={{"mt":0.5,"fontSize":"0.875rem","color":identityColors.muted}}>Edit each application’s callback URLs, logout URLs, assigned scopes, and confidential client secret.</Box></Box>
   {data.applications?.map(app => <Box component="article" key={app.id} sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5,"@media (min-width:600px)":{"p":3}}}>
     <Box component="h3" sx={{"fontWeight":600,"color":identityColors.ink}}>{app.client_id}</Box><Box component="p" sx={{"mt":0.5,"fontSize":"0.875rem","color":identityColors.muted}}>{app.confidential ? "Confidential" : "Public"} · {app.enabled ? "Enabled" : "Disabled"}</Box>
     <ApplicationControls key={app.revision} realm={realm} app={app} catalog={data.catalog} update={updateApplication} />
   </Box>)}
   {data.applications?.length === 0 ? <Box component="section" sx={{"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5,"fontSize":"0.875rem","color":identityColors.muted}}>No application profiles are available. <Box component="a" sx={{"fontWeight":600,"color":identityColors.primary,"textDecoration":"underline"}} href={sectionHref("applications")}>Register an application</Box>.</Box> : null}
 </Box>;
 if(section==="users")return <Box component="section" sx={{"overflow":"hidden","borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper}}><Box component="div" sx={{"borderBottomWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"p":2.5}}><Box component="h2" sx={{"fontWeight":600,"color":identityColors.ink}}>Workspace users</Box><AdministrationLink realm={realm}>Open user administration</AdministrationLink></Box><Box component="div" sx={{"overflowX":"auto"}}><Box component="table" sx={{"width":"100%","minWidth":"600px","textAlign":"left","fontSize":"0.875rem"}}><Box component="thead" sx={{"backgroundColor":identityColors.surface,"fontSize":"0.75rem","textTransform":"uppercase","letterSpacing":".025em","color":identityColors.muted}}><tr><Box component="th" sx={{"px":2.5,"py":1.5}}>User</Box><Box component="th" sx={{"px":2.5,"py":1.5}}>Organizations</Box><Box component="th" sx={{"px":2.5,"py":1.5}}>Status</Box></tr></Box><Box component="tbody" sx={{"& > :not(:first-of-type)":{"borderTop":`1px solid ${identityColors.border}`},"borderColor":identityColors.border}}>{data.users.map(user=><tr key={user.id}><Box component="td" sx={{"px":2.5,"py":2}}><b>{user.username}</b><Box component="span" sx={{"display":"block","fontSize":"0.75rem","color":identityColors.muted}}>{user.email??"No email"}</Box></Box><Box component="td" sx={{"px":2.5,"py":2,"color":identityColors.muted}}>{user.organizations.join(", ")||"—"}</Box><Box component="td" sx={{"px":2.5,"py":2}}>{user.enabled?"Enabled":"Disabled"}</Box></tr>)}</Box></Box></Box></Box>;
 if(section==="organizations")return <Box component="section" sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5}}><Box component="h2" sx={{"fontWeight":600,"color":identityColors.ink}}>Organization hierarchy</Box><AdministrationLink realm={realm}>Open organization administration</AdministrationLink><Box component="ul" sx={{"mt":2.5,"& > :not(:first-of-type)":{"borderTop":`1px solid ${identityColors.border}`},"borderColor":identityColors.border}}>{data.organizations.map(org=><Box component="li" sx={{"minHeight":6,"py":1.5,"fontSize":"0.875rem"}} key={org.id} style={{paddingLeft:`${Math.min(org.depth,6)*16}px`}}><Box component="span" sx={{"fontWeight":500,"color":identityColors.ink}}>{org.name}</Box><Box component="span" sx={{"ml":1.5,"fontSize":"0.75rem","color":identityColors.muted}}>Level {org.depth+1}</Box></Box>)}</Box></Box>;
 if (section === "billing" && data.summary) {
   const summary = data.summary;
   const threshold = usageThreshold(summary);
   return <Box component="div" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":2.5}}}>
     <Box component="section" sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5}}>
       <Box component="h2" sx={{"fontSize":"1.125rem","fontWeight":600,"color":identityColors.ink}}>Current usage</Box>
       <Box component="p" sx={{"mt":1,"fontSize":"0.875rem","color":identityColors.muted}}>Effective plan · {summary.effective_plan}. Selected plan · {summary.selected_plan}.</Box>
       <Box component="p" sx={{"mt":1,"fontWeight":600}}>{summary.mau.toLocaleString()} / {summary.mau_quota.toLocaleString()} monthly active users · draft target, not enforced</Box>
       {summary.mau_quota > 0 ? (
         <Box component="meter" sx={{"mt":1,"height":2,"width":"100%","maxWidth":"32rem"}} aria-label="Monthly active user allowance used"
           min={0} max={summary.mau_quota} value={Math.min(summary.mau, summary.mau_quota)} />
       ) : null}
       {threshold !== null ? <Box component="p" sx={{"mt":1,"fontSize":"0.875rem","color":identityColors.muted}}>Usage has reached {threshold}% of the draft plan target. No usage cap is enforced.</Box> : null}
     </Box>
     <Box component="section" sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5}}>
       <Box component="h2" sx={{"fontSize":"1.125rem","fontWeight":600,"color":identityColors.ink}}>Plans and billing</Box>
       <Box component="p" sx={{"mt":0.5,"fontSize":"0.875rem","color":identityColors.muted}}>Essentials and Professional use Paddle checkout when the workspace is configured. Access changes only after a verified payment event. Free and Enterprise are recorded as requests for now.</Box>
       <Box component="div" sx={{"mt":2.5,"display":"grid","gap":2,"@media (min-width:1200px)":{"gridTemplateColumns":"repeat(3, minmax(0, 1fr))"}}}>
         {plans.map(plan => <Box component="article" sx={{"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"p":2.5}} key={plan.id}>
           <Box component="p" sx={{"fontWeight":600,"color":identityColors.ink}}>{plan.name}</Box>
           <Box component="p" sx={{"mt":1,"fontSize":"1.5rem","fontWeight":600,"color":identityColors.ink}}>{plan.quota}</Box>
           <Box component="p" sx={{"mt":1.5,"minHeight":6,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.muted}}>{plan.detail}</Box>
                   <Button sx={{ mt: 2.5, width: "100%" }} onClick={() => void choosePlan(plan.id)} type="button" variant="text">{plan.id === "essentials" || plan.id === "professional" ? `Continue to ${plan.name} checkout` : `Request ${plan.name}`}</Button>
         </Box>)}
       </Box>
     </Box>
   </Box>;
 }
 return null;
}

function environmentLabel(environment: Environment["environment"]) {
  return { development: "Development", staging: "Stage", uat: "UAT", production: "Production" }[environment];
}

function WorkspaceEnvironmentSettings({ environments, currentEnvironment }: {
  environments: Environments;
  currentEnvironment: Environment | undefined;
}) {
  return <Paper variant="outlined" component="section" sx={{ p: { xs: 2.5, sm: 3.5 } }}>
    <Typography component="h2" variant="h5">Workspace environments</Typography>
    <Typography sx={{ mt: 1, color: "text.secondary" }}>{environments.workspace_name} has {environments.environments.length} configured environments. Choose an environment from the header or add another from workspace settings.</Typography>
    {currentEnvironment ? <Typography sx={{ mt: 2 }}>Current environment: <strong>{environmentLabel(currentEnvironment.environment)}</strong></Typography> : null}
    <Button component={Link} href={`/workspaces/${environments.workspace_id}`} sx={{ mt: 2 }}>Manage workspace environments</Button>
  </Paper>;
}

function ApplicationControls({ realm, app, catalog, update }: {
  realm: string;
  catalog: BuyerScope[];
  app: Application;
  update: (event: FormEvent<HTMLFormElement>, app: Application, action: ApplicationAction) => Promise<void>;
}) {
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
  return (
    <Box component="details" sx={{"mt":1}}>
      <Box component="summary" sx={{"minHeight":5.5,"cursor":"pointer","py":1.5,"fontWeight":600}}>Manage {app.client_id}</Box>
      {app.enabled ? <>
      <Box component="form" onSubmit={event => void submit(event, "redirects")} sx={{"display":"grid","maxWidth":"36rem","gap":1.5}}>
        <TextField label="Callback URLs, one per line" required fullWidth multiline minRows={4} name="redirect_uris" defaultValue={app.redirect_uris.join("\n")} />
        <TextField label="Logout URLs, one per line" fullWidth multiline minRows={3} name="post_logout_redirect_uris" defaultValue={app.post_logout_redirect_uris.join("\n")} />
        <Button type="submit" disabled={pending} sx={{ justifySelf: "start" }} variant="text">Save redirects</Button>
      </Box>
      {app.confidential ? (
        <Box component="form" onSubmit={event => void submit(event, "rotate")} sx={{"mt":2,"borderTopWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"pt":1.5}}>
          <FormControlLabel control={<Checkbox required name="confirmed" />} label="Replace the current client secret." />
          <Button  type="submit" disabled={pending}  variant="text">Rotate client secret</Button>
        </Box>
      ) : null}
      {catalog.length ? (
        <Box component="form" onSubmit={event => void submit(event, "scopes")} sx={{"mt":2,"display":"grid","maxWidth":"36rem","gap":1.5,"borderTopWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"pt":1.5}}>
          <Box component="h3" sx={{"fontWeight":600}}>Scope assignments</Box>
          <Box component="p" sx={{"color":identityColors.muted}}>Include openid when assigning scopes. Optional scopes are requested by the application.</Box>
          {catalog.map(scope => <Box component="label" key={scope.id} sx={{"display":"flex","alignItems":"center","justifyContent":"space-between","gap":1.5}}>
            {scope.name}
            <TextField select size="small" label={scope.name} name={scope.id} defaultValue={app.scope_assignments.find(item => item.scope_id === scope.id)?.kind ?? ""} sx={{ minWidth: 150 }}>
              <MenuItem value="">Unassigned</MenuItem><MenuItem value="default">Default</MenuItem><MenuItem value="optional">Optional</MenuItem>
            </TextField>
          </Box>)}
          <Button type="submit" disabled={pending} sx={{ justifySelf: "start" }} variant="text">Save scopes</Button>
        </Box>
      ) : <Box component="p" sx={{"mt":2,"color":identityColors.muted}}>This workspace has no configured scope catalog.</Box>}
      <ApplicationIntegration realm={realm} app={app}/>
      </> : null}
      <Box component="form" onSubmit={event => void submit(event, app.enabled ? "disable" : "delete")} sx={{"mt":2,"display":"grid","maxWidth":"36rem","gap":1.5,"borderTopWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"pt":1.5}}>
        <Box component="p" sx={{"color":identityColors.muted}}>{app.enabled ? "Disabling blocks sign-in and revokes existing grants." : "Deletion removes the application from the workspace and reserves its client ID."}</Box>
        <TextField label={`Enter ${app.client_id} to confirm`} name="confirm_client_id" required fullWidth slotProps={{ htmlInput: { maxLength: 160 } }} />
        <Button type="submit" disabled={pending} sx={{ justifySelf: "start" }} variant="text">
          {app.enabled ? "Disable application" : "Delete application"}
        </Button>
      </Box>
    </Box>
  );
}

type ActivityEvent = {
  id: string; action: string; actor_label: string; client_ip: string | null;
  user_agent: string | null; recorded_at: string;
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
  return action.replace(/[._]+/g, " ").replace(/^\w/, character => character.toUpperCase());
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
      .then(result => { if (!controller.signal.aborted) { setOverview(result); setOverviewError(""); } })
      .catch(caught => {
        if (!controller.signal.aborted) {
          setOverviewError(caught instanceof DashboardError && caught.status === 403
            ? "Workspace totals require tenant-root audit permission."
            : "Workspace totals could not be loaded.");
        }
      });
    return () => controller.abort();
  }, [realm]);
  useEffect(() => {
    const controller = new AbortController();
    setAnalytics(null);
    setAnalyticsError("");
    void api<ActivityAnalyticsData>(`/realms/${realm}/buyer-api/activity-analytics`, {}, controller.signal)
      .then(result => { if (!controller.signal.aborted) setAnalytics(result); })
      .catch(caught => {
        if (!controller.signal.aborted) setAnalyticsError(caught instanceof DashboardError && caught.status === 403
          ? "Analytics require workspace audit permission."
          : "Workspace analytics could not be loaded.");
      });
    return () => controller.abort();
  }, [realm]);
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ days: filters.days });
    if (filters.action) query.set("action", filters.action);
    void api<ActivityEvent[]>(`/realms/${realm}/buyer-api/activity?${query}`, {}, controller.signal)
      .then(result => { if (!controller.signal.aborted) setEvents(result); })
      .catch(error => {
        if (!controller.signal.aborted) setError(error instanceof DashboardError && error.status === 403
          ? "Viewing activity requires workspace audit permission."
          : "Workspace activity could not be loaded.");
      });
    return () => controller.abort();
  }, [realm, filters]);

  return <Box component="section" sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5}}>
    <Box component="h2" sx={{"fontSize":"1.125rem","fontWeight":600}}>Workspace audit activity</Box>
    <Box component="p" sx={{"mt":1,"fontSize":"0.875rem","color":identityColors.muted}}>Shows up to 100 events from the selected period. Sign-in records include browser, device, and client IP when available from a trusted proxy.</Box>
    <Box component="section" aria-label="Workspace totals" sx={{"mt":2.5}}>
      {overviewError ? <Box component="p" role="alert" sx={{"fontSize":"0.875rem","color":identityColors.error}}>{overviewError}</Box>
        : !overview ? <Box component="p" role="status" sx={{"fontSize":"0.875rem","color":identityColors.muted}}>Loading workspace totals…</Box>
        : <Box component="div" sx={{"display":"grid","gap":2,"@media (min-width:600px)":{"gridTemplateColumns":"repeat(2, minmax(0, 1fr))"},"@media (min-width:1536px)":{"gridTemplateColumns":"repeat(4, minmax(0, 1fr))"}}}>
          <Metric label="Users" value={overview.users.toLocaleString()} detail="Directory accounts across this workspace" />
          <Metric label="Applications" value={overview.applications.toLocaleString()} detail="Registered OAuth applications" />
          <Metric label="APIs" value={overview.api_clients.toLocaleString()} detail="Enabled applications that can request API tokens" />
          <Metric label="Connections" value={overview.connections.toLocaleString()} detail="Owner-configured identity providers" />
        </Box>}
    </Box>
    <ActivityAnalytics data={analytics} error={analyticsError} />
    <Box component="form" sx={{"my":2,"display":"flex","flexWrap":"wrap","alignItems":"flex-end","gap":1.5}} onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      setEvents(null);
      setError("");
      setFilters({ days: String(form.get("days")), action: String(form.get("action")).trim() });
    }}>
      <TextField select label="Time period" name="days" defaultValue="7" size="small">
        <MenuItem value="1">Past day</MenuItem><MenuItem value="7">Past 7 days</MenuItem><MenuItem value="30">Past 30 days</MenuItem>
      </TextField>
      <TextField label="Exact action" name="action" size="small" slotProps={{ htmlInput: { maxLength: 100 } }} placeholder="application.disabled" />
      <Button   type="submit" variant="text">Apply filters</Button>
    </Box>
    {error ? <Box component="p" role="alert" sx={{"fontSize":"0.875rem","color":identityColors.error}}>{error}</Box>
      : !events ? <Box component="p" role="status" sx={{"fontSize":"0.875rem","color":identityColors.muted}}>Loading audit activity…</Box>
      : events.length === 0 ? <Box component="p" sx={{"fontSize":"0.875rem","color":identityColors.muted}}>No matching events.</Box>
      : <Box component="div" role="region" aria-label="Recent workspace audit events" tabIndex={0} sx={{"overflowX":"auto","borderRadius":"8px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"&:focus-visible":{"outlineWidth":"2px","outlineStyle":"solid","outlineOffset":"2px","outlineColor":identityColors.primary}}}>
        <Box component="table" sx={{"width":"100%","minWidth":"920px","& > :not(:first-of-type)":{"borderTop":`1px solid ${identityColors.border}`},"borderColor":identityColors.border,"textAlign":"left","fontSize":"0.875rem"}}>
          <Box component="caption" sx={{"position":"absolute","width":"1px","height":"1px","p":0,"m":"-1px","overflow":"hidden","clip":"rect(0, 0, 0, 0)","whiteSpace":"nowrap","border":0}}>Recent workspace audit events</Box>
          <Box component="thead" sx={{"backgroundColor":identityColors.surface,"fontSize":"0.75rem","fontWeight":600,"textTransform":"uppercase","letterSpacing":".025em","color":identityColors.ink}}>
            <tr>
              <Box component="th" sx={{"px":2,"py":1.5}} scope="col">Event</Box>
              <Box component="th" sx={{"px":2,"py":1.5}} scope="col">Actor</Box>
              <Box component="th" sx={{"px":2,"py":1.5}} scope="col">Browser</Box>
              <Box component="th" sx={{"px":2,"py":1.5}} scope="col">Device</Box>
              <Box component="th" sx={{"px":2,"py":1.5}} scope="col">IP address</Box>
              <Box component="th" sx={{"px":2,"py":1.5}} scope="col">Time</Box>
            </tr>
          </Box>
          <Box component="tbody" sx={{"& > :not(:first-of-type)":{"borderTop":`1px solid ${identityColors.border}`},"borderColor":identityColors.border,"backgroundColor":identityColors.paper}}>
            {events.map(event => {
              const signIn = event.action === "session.started";
              return <Box component="tr" key={event.id} data-testid="activity-event" sx={{"verticalAlign":"top","&:hover":{"backgroundColor":"rgba(148, 163, 184, 0.08)"}}}>
                <Box component="th" sx={{"maxWidth":28,"px":2,"py":2,"fontWeight":600,"color":identityColors.ink}} scope="row">{activityAction(event.action)}</Box>
                <Box component="td" sx={{"maxWidth":28,"overflowWrap":"break-word","px":2,"py":2,"color":identityColors.ink}}>{event.actor_label}</Box>
                <Box component="td" sx={{"px":2,"py":2,"color":identityColors.muted}}>{signIn ? activityBrowser(event.user_agent) : <span aria-label="Not applicable">—</span>}</Box>
                <Box component="td" sx={{"px":2,"py":2,"color":identityColors.muted}}>{signIn ? activityDevice(event.user_agent) : <span aria-label="Not applicable">—</span>}</Box>
                <Box component="td" sx={{"whiteSpace":"nowrap","px":2,"py":2,"color":identityColors.muted}}>{signIn ? event.client_ip ?? (event.user_agent ? "Not provided by trusted proxy" : "Not recorded") : <span aria-label="Not applicable">—</span>}</Box>
                <Box component="td" sx={{"whiteSpace":"nowrap","px":2,"py":2,"color":identityColors.muted}}><time dateTime={event.recorded_at}>{new Date(event.recorded_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</time></Box>
              </Box>;
            })}
          </Box>
        </Box>
      </Box>}
  </Box>;
}

function AdministrationLink({ realm, children }: { realm: string; children: string }) {
  return <Box component="a" href={`/realms/${realm}/console/admin`}
    sx={{"display":"inline-flex","minHeight":5.5,"alignItems":"center","fontSize":"0.875rem","fontWeight":600,"color":identityColors.primary,"textDecoration":"underline"}}>
    {children}
  </Box>;
}

type AuthenticationPolicy = {
  otp: "conditional" | "required" | "role";
  otp_roles: string[];
  verify_email: boolean;
  terms_required: boolean;
  reset_password_allowed: boolean;
};

type AuthenticationRole = { id: string; name: string };

function SecuritySettings({ realm, summary, sectionHref }: {
  realm: string;
  summary: Summary | null;
  sectionHref: (target: Section) => string;
}) {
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
        setError(reason instanceof DashboardError && reason.status === 403
          ? "Viewing workspace security policy requires authentication-policy access."
          : "Workspace security policy could not be loaded from the identity service.");
      });
    return () => controller.abort();
  }, [realm]);

  if (error) return <Box component="p" role="alert" sx={{"color":identityColors.error}}>{error}</Box>;
  if (!policy || !roles || !securityPolicy) return <p role="status">Loading security policy…</p>;

  const roleNames = policy.otp_roles.map(id => roles.find(role => role.id === id)?.name ?? "Unavailable role");
  const mfaStatus = policy.otp === "required"
    ? "Required for every user"
    : policy.otp === "role"
      ? roleNames.length ? `Required for ${roleNames.join(", ")}` : "Role-based requirement needs configuration"
      : "Available to users who enrolled";
  const policyValid = securityPolicy.password_min_bytes >= 12 && securityPolicy.password_min_bytes <= 128
    && securityPolicy.session_lifetime_minutes >= 5 && securityPolicy.session_lifetime_minutes <= 1440
    && securityPolicy.login_max_attempts >= 3 && securityPolicy.login_max_attempts <= 20
    && securityPolicy.login_window_minutes >= 1 && securityPolicy.login_window_minutes <= 60
    && securityPolicy.login_lockout_minutes >= 1 && securityPolicy.login_lockout_minutes <= 1440;

  return <Box component="div" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":2.5}}}>
    <Box component="section" sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5,"@media (min-width:600px)":{"p":3}}}>
      <Box component="div" sx={{"display":"flex","flexWrap":"wrap","alignItems":"flex-start","justifyContent":"space-between","gap":2}}>
        <div>
          <Box component="h2" sx={{"fontSize":"1.125rem","fontWeight":600,"color":identityColors.ink}}>Workspace security policy</Box>
          <Box component="p" sx={{"mt":0.5,"maxWidth":"48rem","fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.muted}}>
            These values are enforced by the identity service for every environment in this workspace. Changes are audited.
          </Box>
        </div>
        <Box component="a" href={sectionHref("authentication")}
          sx={{"display":"inline-flex","minHeight":5.5,"alignItems":"center","borderRadius":"8px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"px":2,"fontSize":"0.875rem","fontWeight":600,"color":identityColors.primary}}>
          Configure sign-in requirements
        </Box>
      </Box>
    </Box>

    <section aria-labelledby="realm-security-heading">
      <Box component="h2" id="realm-security-heading" sx={{"mb":1.5,"fontSize":"1rem","fontWeight":600,"color":identityColors.ink}}>Authentication protections</Box>
      <Box component="div" sx={{"display":"grid","gap":2,"@media (min-width:600px)":{"gridTemplateColumns":"repeat(2, minmax(0, 1fr))"}}}>
        <SecurityStatus label="Multi-factor authentication" value={mfaStatus} good={policy.otp !== "conditional"} />
        <SecurityStatus label="Verified email" value={policy.verify_email ? "Required" : "Not required"} good={policy.verify_email} />
        <SecurityStatus label="Terms acceptance" value={policy.terms_required ? "Required" : "Not required"} good={policy.terms_required} />
        <SecurityStatus label="Password recovery" value={policy.reset_password_allowed ? "Allowed" : "Disabled"} good={!policy.reset_password_allowed} />
        <SecurityStatus label="Recent security events" value={summary ? String(summary.recent_security_events) : "Unavailable"}
          detail={summary ? "Relevant events recorded in the past 7 days" : "Subscription summary permission is unavailable"} good={summary !== null} />
      </Box>
    </section>

    <Box component="form" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":2.5},"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5,"@media (min-width:600px)":{"p":3}}}
      onSubmit={async event => {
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
          setError(reason instanceof DashboardError && reason.status === 403
            ? "Updating security policy requires workspace authentication-policy access."
            : "Security policy could not be saved. Check the values and try again.");
        } finally {
          setSaving(false);
        }
      }}>
      <div>
        <Box component="h2" sx={{"fontSize":"1.125rem","fontWeight":600,"color":identityColors.ink}}>Enforced workspace controls</Box>
        <Box component="p" sx={{"mt":0.5,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.muted}}>
          Password length is measured in UTF-8 bytes. Failed password attempts are counted by account; passkey attempts are blocked when that account is locked but do not add to the failure count.
        </Box>
      </div>
      <Box component="div" sx={{"display":"grid","gap":2,"@media (min-width:600px)":{"gridTemplateColumns":"repeat(2, minmax(0, 1fr))"},"@media (min-width:1536px)":{"gridTemplateColumns":"repeat(3, minmax(0, 1fr))"}}}>
        <TextField label="Minimum password length (bytes)" type="number" required value={securityPolicy.password_min_bytes} helperText="12–128 bytes. Existing passwords remain valid until changed." slotProps={{ htmlInput: { min: 12, max: 128 } }} onChange={event => setSecurityPolicy(current => current ? {...current, password_min_bytes: Number(event.target.value)} : current)} />
        <TextField label="Session lifetime (minutes)" type="number" required value={securityPolicy.session_lifetime_minutes} helperText="5 minutes–24 hours. Lowering it shortens existing sessions; increasing it does not extend them." slotProps={{ htmlInput: { min: 5, max: 1440 } }} onChange={event => setSecurityPolicy(current => current ? {...current, session_lifetime_minutes: Number(event.target.value)} : current)} />
        <TextField label="Failed logins before lockout" type="number" required value={securityPolicy.login_max_attempts} helperText="3–20 failed attempts." slotProps={{ htmlInput: { min: 3, max: 20 } }} onChange={event => setSecurityPolicy(current => current ? {...current, login_max_attempts: Number(event.target.value)} : current)} />
        <TextField label="Failed-login window (minutes)" type="number" required value={securityPolicy.login_window_minutes} helperText="1–60 minutes." slotProps={{ htmlInput: { min: 1, max: 60 } }} onChange={event => setSecurityPolicy(current => current ? {...current, login_window_minutes: Number(event.target.value)} : current)} />
        <TextField label="Lockout duration (minutes)" type="number" required value={securityPolicy.login_lockout_minutes} helperText="1 minute–24 hours." slotProps={{ htmlInput: { min: 1, max: 1440 } }} onChange={event => setSecurityPolicy(current => current ? {...current, login_lockout_minutes: Number(event.target.value)} : current)} />
      </Box>
      <Box component="div" sx={{"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.warning,"backgroundColor":identityColors.warningLight,"p":2,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.warning}}>
        <Box component="h3" sx={{"fontWeight":600}}>Protections not available in this deployment</Box>
        <Box component="ul" sx={{"mt":1,"listStyleType":"disc","& > :not([hidden]) ~ :not([hidden])":{"marginTop":0.5},"pl":2.5}}>
          <li>Breached-password screening</li>
          <li>Per-IP/global rate limiting and bot challenges</li>
          <li>Adaptive anomaly detection</li>
          <li>Configurable OAuth access-token lifetime (API tokens remain bounded by the active session)</li>
        </Box>
        <Box component="p" sx={{"mt":1,"fontSize":"0.75rem"}}>
          Account-based lockout is active, but is not a substitute for trusted edge rate limiting or independent security monitoring.
        </Box>
      </Box>
      {message ? <Box component="p" role="status" sx={{"fontSize":"0.875rem","color":identityColors.success}}>{message}</Box> : null}
      {error ? <Box component="p" role="alert" sx={{"fontSize":"0.875rem","color":identityColors.error}}>{error}</Box> : null}
      <Button  disabled={saving || !policyValid}
        
        type="submit" variant="text">{saving ? "Saving security policy…" : "Save security policy"}</Button>
    </Box>
  </Box>;
}

function SecurityStatus({ label, value, detail, good }: {
  label: string;
  value: string;
  detail?: string;
  good: boolean;
}) {
  return <Box component="article" sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5,"boxShadow":"0 1px 2px 0 rgb(0 0 0 / .05)"}}>
    <Box component="p" sx={{"fontSize":"0.875rem","fontWeight":500,"color":identityColors.muted}}>{label}</Box>
    <Box component="p" sx={[{"mt":1,"fontWeight":600}, good ? {"color":identityColors.success} : {"color":identityColors.ink}]}>{value}</Box>
    {detail ? <Box component="p" sx={{"mt":0.5,"fontSize":"0.75rem","lineHeight":"1.25rem","color":identityColors.muted}}>{detail}</Box> : null}
  </Box>;
}

type LoginBranding = { brand_name: string; welcome_message: string; primary_color: string; logo_url: string | null };
type BrandingTarget = { id: string; name: string };
type BrandingScopeData = { applications: BrandingTarget[]; organizations: BrandingTarget[] };
type CustomDomain = { id: string; domain: string; verification_token: string; challenge_url: string; verified: boolean; created_at: string; verified_at: string | null };
type BrandingLevel = "realm" | "application" | "organization";
const DEFAULT_BRANDING: LoginBranding = {
  brand_name: "Identity",
  welcome_message: "Use your account credentials or a passkey to continue to your organization.",
  primary_color: identityColors.primary,
  logo_url: null,
};

function BrandingSettings({ realm }: { realm: string }) {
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
    ]).then(([base, targets, configuredDomains]) => {
      setRealmBranding(base);
      setBranding(base);
      setScopeData(targets);
      setDomains(configuredDomains);
    })
      .catch((reason: unknown) => {
        if (reason instanceof DOMException && reason.name === "AbortError") return;
        setError(reason instanceof DashboardError && reason.status === 403
          ? "Branding settings require workspace owner access."
          : "Sign-in branding is unavailable for this workspace.");
      });
    return () => controller.abort();
  }, [realm]);
  if (error) return <Box component="p" role="alert" sx={{"color":identityColors.error}}>{error}</Box>;
  if (!branding || !scopeData) return <p role="status">Loading sign-in branding…</p>;
  const targets = scope === "application" ? scopeData.applications : scope === "organization" ? scopeData.organizations : [];
  const selectTarget = async (level: Exclude<BrandingLevel, "realm">, id: string) => {
    setScope(level); setTargetId(id); setMessage(""); setError("");
    if (!id) { setBranding(realmBranding); setHasOverride(false); return; }
    setLoadingTarget(true);
    try {
      const value = await api<LoginBranding | null>(`/realms/${realm}/buyer-api/branding/${level}/${id}`);
      setHasOverride(value !== null);
      setBranding(value ? {...value, logo_url: realmBranding.logo_url} : realmBranding);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Branding override could not be loaded.");
    } finally { setLoadingTarget(false); }
  };
  const selectLevel = (level: BrandingLevel) => {
    setScope(level); setTargetId(""); setMessage(""); setError("");
    setHasOverride(false);
    if (level === "realm") { setBranding(realmBranding); return; }
    const first = (level === "application" ? scopeData.applications : scopeData.organizations)[0];
    if (first) void selectTarget(level, first.id);
    else setBranding(realmBranding);
  };
  const targetName = targets.find(item => item.id === targetId)?.name;
  const scopeLabel = scope === "realm" ? "Workspace default" : `${scope === "application" ? "Application" : "Organization"} · ${targetName ?? "Choose a target"}`;
  return <Box component="div" sx={{"display":"grid","maxWidth":"64rem","gap":2.5,"@media (min-width:1536px)":{"gridTemplateColumns":"minmax(0,1fr) minmax(18rem,0.8fr)"}}}>
    <Box component="form" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":2},"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5,"@media (min-width:600px)":{"p":3}}}
      onSubmit={async event => {
        event.preventDefault(); setSaving(true); setMessage(""); setError("");
        try {
          if (scope === "realm") {
            await api(`/realms/${realm}/buyer-api/branding`, { method: "PUT", body: JSON.stringify(branding) });
            setRealmBranding(branding);
            setMessage("Workspace branding saved and audited.");
          } else {
            if (!targetId) throw new Error(`Select an ${scope} to customize.`);
            await api(`/realms/${realm}/buyer-api/branding/${scope}/${targetId}`, { method: "PUT", body: JSON.stringify(branding) });
            setHasOverride(true);
            setMessage(`${scope === "application" ? "Application" : "Organization"} branding saved and audited.`);
          }
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : "Branding update failed.");
        } finally { setSaving(false); }
      }}>
      <div><Box component="h2" sx={{"fontSize":"1.125rem","fontWeight":600,"color":identityColors.ink}}>Sign-in appearance</Box>
        <Box component="p" sx={{"mt":0.5,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.muted}}>Organization overrides take precedence over application overrides, which take precedence over this workspace default. Organization context changes appearance only; membership and authorization remain server-enforced separately.</Box></div>
      <TextField select label="Branding level" value={scope} onChange={event => selectLevel(event.target.value as BrandingLevel)}>
        <MenuItem value="realm">Workspace default</MenuItem><MenuItem value="application">Application override</MenuItem><MenuItem value="organization">Organization override</MenuItem>
      </TextField>
      {scope !== "realm" ? <TextField select label={scope === "application" ? "Application" : "Organization"} value={targetId} onChange={event => void selectTarget(scope, event.target.value)}>
        {targets.map(target => <MenuItem value={target.id} key={target.id}>{target.name}</MenuItem>)}
      </TextField> : null}
      {scope !== "realm" ? <Box component="p" sx={{"fontSize":"0.75rem","color":identityColors.muted}}>{hasOverride ? "This target has its own override." : "This target inherits workspace branding until you save an override."}</Box> : null}
      {loadingTarget ? <Box component="p" role="status" sx={{"fontSize":"0.875rem","color":identityColors.muted}}>Loading selected override…</Box> : null}
      <TextField label="Brand name" required value={branding.brand_name} slotProps={{ htmlInput: { maxLength: 80 } }} onChange={event => setBranding({...branding, brand_name: event.target.value})} />
      <TextField label="Welcome message" required multiline minRows={3} value={branding.welcome_message} slotProps={{ htmlInput: { maxLength: 180 } }} onChange={event => setBranding({...branding, welcome_message: event.target.value})} />
      <Box sx={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 120px", gap: 1.5, alignItems: "start" }}>
        <TextField label="Primary color hex value" required value={branding.primary_color} slotProps={{ htmlInput: { pattern: "#[0-9A-Fa-f]{6}", maxLength: 7 } }} helperText="Use a six-digit hex color, such as #087A4E." onChange={event => setBranding({...branding, primary_color: event.target.value})} />
        <TextField label="Choose primary color" type="color" value={/^#(?:[0-9]|[A-F]|[a-f]){6}$/.test(branding.primary_color) ? branding.primary_color : identityColors.primary} onChange={event => setBranding({...branding, primary_color: event.target.value.toUpperCase()})} />
      </Box>
      <Box component="section" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":1.5},"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"p":2}} aria-label="Logo upload">
        <div><Box component="h3" sx={{"fontSize":"0.875rem","fontWeight":600,"color":identityColors.ink}}>Sign-in logo</Box><Box component="p" sx={{"mt":0.5,"fontSize":"0.75rem","lineHeight":"1.25rem","color":identityColors.muted}}>Upload a PNG logo up to 1 MiB. It is served from this identity service and appears on the sign-in page.</Box></div>
        {branding.logo_url ? <Box component="img" src={branding.logo_url} alt={`${branding.brand_name} logo`} sx={{"maxHeight":10,"maxWidth":28,"borderRadius":"4px","objectFit":"contain"}} /> : <Box component="p" sx={{"fontSize":"0.875rem","color":identityColors.muted}}>No logo uploaded.</Box>}
        <Button component="label" variant="outlined" sx={{ justifySelf: "start" }}>Choose PNG logo
          <input hidden key={logoInputKey} type="file" accept="image/png,.png" onChange={event => setLogoFile(event.target.files?.[0] ?? null)} />
        </Button>
        <Box component="div" sx={{"display":"flex","flexWrap":"wrap","gap":1}}>
          <Button  type="button" disabled={!logoFile || saving || loadingTarget} onClick={async () => {
            if (!logoFile) return;
            setSaving(true); setError(""); setMessage("");
            try {
              if (logoFile.type !== "image/png" || logoFile.size > 1_048_576) throw new Error("Choose a PNG file no larger than 1 MiB.");
              const bytes = new Uint8Array(await logoFile.arrayBuffer());
              let binary = "";
              for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
              const result = await api<{logo_url: string}>(`/realms/${realm}/buyer-api/branding/logo`, { method: "PUT", body: JSON.stringify({ data_base64: btoa(binary) }) });
              setBranding({...branding, logo_url: result.logo_url}); setLogoFile(null); setLogoInputKey(value => value + 1); setMessage("Logo uploaded and audited.");
            } catch (reason) { setError(reason instanceof Error ? reason.message : "Logo upload failed."); }
            finally { setSaving(false); }
          }}  variant="text">Upload logo</Button>
          {branding.logo_url ? <Button  type="button" disabled={saving || loadingTarget} onClick={async () => {
            setSaving(true); setError(""); setMessage("");
            try { await api(`/realms/${realm}/buyer-api/branding`, { method: "DELETE" }); setBranding({...branding, logo_url: null}); setMessage("Logo cleared and audited."); }
            catch (reason) { setError(reason instanceof Error ? reason.message : "Logo could not be cleared."); }
            finally { setSaving(false); }
          }}  variant="text">Remove logo</Button> : null}
        </Box>
      </Box>
      {message ? <Box component="p" role="status" sx={{"fontSize":"0.875rem","color":identityColors.success}}>{message}</Box> : null}
      {error ? <Box component="p" role="alert" sx={{"fontSize":"0.875rem","color":identityColors.error}}>{error}</Box> : null}
      <Box component="div" sx={{"display":"flex","flexWrap":"wrap","gap":1.5}}>
        <Button  disabled={saving || loadingTarget}  type="submit" variant="text">{saving ? "Saving…" : `Save ${scope === "realm" ? "workspace default" : "override"}`}</Button>
        {scope !== "realm" && hasOverride ? <Button  disabled={saving || loadingTarget} onClick={async () => {
          setSaving(true); setError(""); setMessage("");
          try {
            await api(`/realms/${realm}/buyer-api/branding/${scope}/${targetId}`, { method: "DELETE" });
            setBranding(realmBranding); setHasOverride(false); setMessage("Override cleared. This target now inherits workspace branding.");
          } catch (reason) { setError(reason instanceof Error ? reason.message : "Override could not be cleared."); }
          finally { setSaving(false); }
        }}  type="button" variant="text">Clear override</Button> : null}
      </Box>
    </Box>
    <Box component="section" aria-label="Sign-in page preview" sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5,"@media (min-width:600px)":{"p":3}}}>
      <Box component="p" sx={{"fontSize":"0.75rem","fontWeight":600,"textTransform":"uppercase","letterSpacing":".025em","color":identityColors.muted}}>Preview · {scopeLabel}</Box>
      <Box component="div" sx={{"mt":2,"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5}}>
        <Box component="span" sx={{"fontSize":"1.125rem","fontWeight":600,"color":identityColors.ink}}>{branding.brand_name || "Brand name"}</Box>
        {branding.logo_url ? <Box component="img" src={branding.logo_url} alt="" sx={{"mt":1.5,"maxHeight":8,"maxWidth":24,"objectFit":"contain"}} /> : null}
        <Box component="h3" sx={{"mt":4,"fontSize":"1.5rem","fontWeight":700,"color":identityColors.ink}}>Sign in</Box>
        <Box component="p" sx={{"mt":1,"minHeight":6,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.muted}}>{branding.welcome_message || "Your welcome message appears here."}</Box>
        <Box component="div" sx={{"mt":2.5,"& > :not([hidden]) ~ :not([hidden])":{"marginTop":1.5}}}>
          <Box component="span" sx={{"display":"block","height":5.5,"borderRadius":"8px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper}} aria-hidden="true" />
          <Box component="span" sx={{"display":"block","height":5.5,"borderRadius":"8px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper}} aria-hidden="true" />
        <Box component="span" sx={{"display":"flex","minHeight":5.5,"alignItems":"center","justifyContent":"center","borderRadius":"8px","px":2,"fontSize":"0.875rem","fontWeight":600}} style={{ backgroundColor: /^#(?:[0-9]|[A-F]|[a-f]){6}$/.test(branding.primary_color) ? branding.primary_color : identityColors.primary, color: contrastTextColor(branding.primary_color) }}>Sign in</Box>
        </Box>
      </Box>
      <Box component="p" sx={{"mt":1.5,"fontSize":"0.75rem","lineHeight":"1.25rem","color":identityColors.muted}}>Preview uses the same brand name, welcome text, and button color as browser sign-in.</Box>
    </Box>
    <Box component="section" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":2},"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5,"@media (min-width:600px)":{"p":3},"@media (min-width:1536px)":{"gridColumn":"span 2 / span 2"}}} aria-label="Custom login domains">
      <div><Box component="h2" sx={{"fontSize":"1.125rem","fontWeight":600,"color":identityColors.ink}}>Custom login domains</Box><Box component="p" sx={{"mt":0.5,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.muted}}>Add a hostname, publish its challenge file over HTTPS, then verify public DNS resolution and a valid TLS certificate. Redirects and private network destinations are rejected.</Box></div>
      <Box component="form" sx={{"display":"flex","flexWrap":"wrap","gap":1.5}} onSubmit={async event => {
        event.preventDefault(); setSaving(true); setDomainError(""); setDomainMessage("");
        try {
          const created = await api<CustomDomain>(`/realms/${realm}/buyer-api/domains`, { method: "POST", body: JSON.stringify({ domain: domainInput }) });
          setDomains(current => [...current, created].sort((a, b) => a.domain.localeCompare(b.domain)));
          setDomainInput(""); setDomainMessage("Domain added. Publish the HTTPS challenge response before verifying.");
        } catch (reason) { setDomainError(reason instanceof Error ? reason.message : "Domain could not be added."); }
        finally { setSaving(false); }
      }}>
        <TextField required label="Domain hostname" sx={{ minWidth: 32, flex: "1 1 0%" }} slotProps={{ htmlInput: { maxLength: 253 } }} value={domainInput} onChange={event => setDomainInput(event.target.value)} placeholder="login.example.com" />
        <Button  disabled={saving}  sx={{ "alignSelf":"end" }} type="submit" variant="text">Add domain</Button>
      </Box>
      {domains.length ? <Box component="ul" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":1.5}}}>{domains.map(domain => <Box component="li" key={domain.id} sx={{"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"p":2}}>
        <Box component="div" sx={{"display":"flex","flexWrap":"wrap","alignItems":"center","justifyContent":"space-between","gap":1.5}}><div><Box component="p" sx={{"fontWeight":600,"color":identityColors.ink}}>{domain.domain}</Box><Box component="p" sx={{"mt":0.5,"fontSize":"0.875rem","color":identityColors.muted}}>{domain.verified ? `DNS and TLS verified${domain.verified_at ? ` · ${domain.verified_at}` : ""}` : "Pending HTTPS ownership check"}</Box></div>
          <Box component="div" sx={{"display":"flex","gap":1}}><Button  type="button" disabled={saving} onClick={async () => {
            setSaving(true); setDomainError(""); setDomainMessage("");
            try { await api(`/realms/${realm}/buyer-api/domains/${domain.id}/verify`, { method: "POST" }); setDomains(await api<CustomDomain[]>(`/realms/${realm}/buyer-api/domains`)); setDomainMessage(`${domain.domain} DNS and TLS ownership verified.`); }
            catch (reason) { setDomainError(reason instanceof Error ? reason.message : "Domain verification failed. Check the challenge file, public DNS, and certificate."); }
            finally { setSaving(false); }
          }}  variant="text">Verify DNS and TLS</Button><Button  type="button" disabled={saving} onClick={async () => {
            setSaving(true); setDomainError(""); setDomainMessage("");
            try { await api(`/realms/${realm}/buyer-api/domains/${domain.id}`, { method: "DELETE" }); setDomains(current => current.filter(item => item.id !== domain.id)); setDomainMessage("Custom domain removed and audited."); }
            catch (reason) { setDomainError(reason instanceof Error ? reason.message : "Domain could not be removed."); }
            finally { setSaving(false); }
          }}  variant="text">Remove</Button></Box>
        </Box>
        {!domain.verified ? <Box component="div" sx={{"mt":1.5,"borderRadius":"8px","backgroundColor":identityColors.surface,"p":1.5,"fontSize":"0.875rem"}}><p>Serve this exact URL over HTTPS with a successful response whose plain-text body is the token shown below:</p><Box component="code" sx={{"mt":1,"display":"block","overflowWrap":"anywhere","fontSize":"0.75rem"}}>{domain.challenge_url}</Box><Box component="code" sx={{"mt":0.5,"display":"block","overflowWrap":"anywhere","fontSize":"0.75rem"}}>{domain.verification_token}</Box></Box> : null}
      </Box>)}</Box> : <Box component="p" sx={{"borderRadius":"12px","borderWidth":"1px","borderStyle":"dashed","borderColor":identityColors.border,"p":2,"fontSize":"0.875rem","color":identityColors.muted}}>No custom login domains are configured.</Box>}
      <Box component="p" sx={{"fontSize":"0.75rem","lineHeight":"1.25rem","color":identityColors.muted}}>Verification proves domain control and a valid TLS endpoint. It does not route sign-in traffic: the deployment ingress must be configured for the domain and its certificate before users can access sign-in there.</Box>
      {domainMessage ? <Box component="p" role="status" sx={{"fontSize":"0.875rem","color":identityColors.success}}>{domainMessage}</Box> : null}
      {domainError ? <Box component="p" role="alert" sx={{"fontSize":"0.875rem","color":identityColors.error}}>{domainError}</Box> : null}
    </Box>
  </Box>;
}

function AuthenticationSettings({ realm }: { realm: string }) {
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
  if (error) return <Box component="p" role="alert" sx={{"color":identityColors.error}}>{error}</Box>;
  if (!policy || !roles) return <p role="status">Loading authentication policy…</p>;
  const roleIds = new Set(roles.map(role => role.id));
  const unavailableRoles = policy.otp_roles.filter(roleId => !roleIds.has(roleId));
  const roleSelectionInvalid = policy.otp === "role"
    && (policy.otp_roles.length === 0 || unavailableRoles.length > 0);
  return <Box component="div" sx={{"maxWidth":"56rem","& > :not([hidden]) ~ :not([hidden])":{"marginTop":2.5}}}>
  <Box component="form" sx={{"maxWidth":"42rem","& > :not([hidden]) ~ :not([hidden])":{"marginTop":2},"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5}}
    onSubmit={async event => {
      event.preventDefault();
      setSaving(true); setMessage(""); setError("");
      try {
        await api(`/realms/${realm}/buyer-api/authentication-policy`, {
          method: "PUT", body: JSON.stringify(policy),
        });
        setMessage("Authentication policy saved and audited.");
      } catch {
        setError("Policy update failed. Check workspace permissions and role selection.");
      } finally { setSaving(false); }
    }}>
    <Box component="h2" sx={{"fontSize":"1.125rem","fontWeight":600}}>Sign-in requirements</Box>
    <Box component="p" sx={{"fontSize":"0.875rem","color":identityColors.muted}}>These settings are enforced by the workspace authentication flow.</Box>
    <TextField select label="Multi-factor authentication" value={policy.otp} onChange={event => setPolicy({...policy, otp: event.target.value as AuthenticationPolicy["otp"], otp_roles: event.target.value === "role" ? policy.otp_roles : []})}>
      <MenuItem value="conditional">Allow users who enrolled to use MFA</MenuItem>
      <MenuItem value="required">Require MFA for every user</MenuItem>
      <MenuItem value="role">Require MFA for selected roles</MenuItem>
    </TextField>
    {policy.otp === "role" ? (
      <Box component="fieldset" aria-describedby="otp-role-description" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":1}}}>
        <Box component="legend" sx={{"fontSize":"0.875rem","fontWeight":600,"color":identityColors.ink}}>Roles that must use multi-factor authentication</Box>
        <Box component="p" id="otp-role-description" sx={{"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.muted}}>
          Select at least one tenant role. Members with any selected role must complete MFA.
        </Box>
        {roles.map(role => (
          <FormControlLabel key={role.id} control={<Checkbox checked={policy.otp_roles.includes(role.id)} onChange={event => {
            const checked = event.target.checked;
            setPolicy(current => current ? {
              ...current,
              otp_roles: checked ? [...new Set([...current.otp_roles, role.id])] : current.otp_roles.filter(roleId => roleId !== role.id),
            } : current);
          }} />} label={role.name} />
        ))}
        {unavailableRoles.map(roleId => (
          <FormControlLabel key={roleId} sx={{ color: identityColors.error }} control={<Checkbox checked onChange={() => setPolicy(current => current
            ? {...current, otp_roles: current.otp_roles.filter(id => id !== roleId)}
            : current)} />} label={`Unavailable role (${roleId}) · remove before saving`} />
        ))}
        {roles.length === 0 ? <Box component="p" sx={{"fontSize":"0.875rem","color":identityColors.muted}}>No tenant roles are available.</Box> : null}
        {policy.otp_roles.length === 0
          ? <Box component="p" role="alert" sx={{"fontSize":"0.875rem","color":identityColors.error}}>Select at least one role before saving.</Box>
          : unavailableRoles.length > 0
            ? <Box component="p" role="alert" sx={{"fontSize":"0.875rem","color":identityColors.error}}>Remove unavailable role selections before saving.</Box>
            : null}
      </Box>
    ) : null}
    <FormControlLabel control={<Checkbox checked={policy.verify_email} onChange={event => setPolicy({...policy, verify_email: event.target.checked})} />} label="Require verified email" />
    <FormControlLabel control={<Checkbox checked={policy.terms_required} onChange={event => setPolicy({...policy, terms_required: event.target.checked})} />} label="Require terms acceptance" />
    <FormControlLabel control={<Checkbox checked={policy.reset_password_allowed} onChange={event => setPolicy({...policy, reset_password_allowed: event.target.checked})} />} label="Allow password reset" />
    {message ? <p role="status">{message}</p> : null}
    {error ? <Box component="p" role="alert" sx={{"color":identityColors.error}}>{error}</Box> : null}
    <Button  disabled={saving || roleSelectionInvalid}  type="submit" variant="text">Save sign-in policy</Button>
  </Box>
  <ConnectionsSettings realm={realm} />
  </Box>;
}

function ConnectionsSettings({ realm }: { realm: string }) {
  const [connections, setConnections] = useState<BuyerConnection[]>([]);
  const [applications, setApplications] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError("");
    try {
      const [nextConnections, nextApplications] = await Promise.all([
        api<BuyerConnection[]>(`/realms/${realm}/buyer-api/connections`, {}, signal),
        api<Application[]>(`/realms/${realm}/buyer-api/applications`, {}, signal),
      ]);
      setConnections(nextConnections);
      setApplications(nextApplications);
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === "AbortError") return;
      setError(reason instanceof DashboardError && reason.status === 403
        ? "Connection settings require workspace owner access."
        : "OIDC connections could not be loaded.");
    } finally { setLoading(false); }
  }, [realm]);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);
  const mutate = async (path: string, options: RequestInit, success: string) => {
    setSaving(true); setError(""); setMessage("");
    try { await api(path, options); setMessage(success); await load(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Connection update failed."); }
    finally { setSaving(false); }
  };
  if (loading) return <p role="status">Loading authentication connections…</p>;
  if (error && !connections.length) return <Box component="section" sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5}}><Box component="p" role="alert" sx={{"color":identityColors.error}}>{error}</Box></Box>;
  return <Box component="div" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":2}}}>
    <Box component="section" sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5,"@media (min-width:600px)":{"p":3}}}>
      <Box component="h2" sx={{"fontSize":"1.125rem","fontWeight":600,"color":identityColors.ink}}>OIDC connections</Box>
      <Box component="p" sx={{"mt":0.5,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.muted}}>Create a social or enterprise OpenID Connect connection. The issuer is checked against safe HTTPS discovery. The client secret is encrypted at rest and never returned. Connections stay disabled until discovery passes, a secret is set, and at least one application is assigned.</Box>
      <Box component="form" sx={{"mt":2.5,"display":"grid","gap":2,"@media (min-width:900px)":{"gridTemplateColumns":"repeat(2, minmax(0, 1fr))"}}} onSubmit={async event => {
        event.preventDefault();
        const formElement = event.currentTarget;
        const form = new FormData(formElement);
        const secret = String(form.get("client_secret") ?? "");
        setSaving(true); setError(""); setMessage("");
        try {
          const created = await api<BuyerConnection>(`/realms/${realm}/buyer-api/connections`, {
            method: "POST", body: JSON.stringify({
              alias: form.get("alias"), display_name: form.get("display_name"),
              issuer: form.get("issuer"), client_id: form.get("client_id"),
            }),
          });
          await api(`/realms/${realm}/buyer-api/connections/${created.id}/secret`, {
            method: "PUT", body: JSON.stringify({ client_secret: secret }),
          });
          formElement.reset(); setMessage("OIDC connection created. Its secret was encrypted and will not be shown again."); await load();
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : "Connection creation failed. The connection may exist without a saved secret.");
          await load();
        } finally { setSaving(false); }
      }}>
        <TextField label="Connection alias" name="alias" required slotProps={{ htmlInput: { minLength: 2, maxLength: 100, pattern: "[A-Za-z0-9_-]+" } }} />
        <TextField label="Display name" name="display_name" required slotProps={{ htmlInput: { maxLength: 200 } }} />
        <TextField label="OIDC issuer URL" name="issuer" required type="url" placeholder="https://login.example.com/tenant" />
        <TextField label="Client ID" name="client_id" required slotProps={{ htmlInput: { maxLength: 250 } }} />
        <Box sx={{ "@media (min-width:900px)": { gridColumn: "span 2" } }}>
          <TextField label="Client secret" name="client_secret" type="password" required fullWidth autoComplete="new-password" slotProps={{ htmlInput: { minLength: 16, maxLength: 4096 } }} />
          <Typography variant="caption" color="text.secondary">Sent once over the same-origin session API, encrypted before database storage, and omitted from list responses and audit events.</Typography>
        </Box>
        <Button  disabled={saving}  type="submit" variant="text">{saving ? "Saving…" : "Create disabled OIDC connection"}</Button>
      </Box>
    </Box>
    {message ? <Box component="p" role="status" sx={{"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.success,"backgroundColor":identityColors.paper,"p":2,"fontSize":"0.875rem","color":identityColors.success}}>{message}</Box> : null}
    {error ? <Box component="p" role="alert" sx={{"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.error,"backgroundColor":identityColors.paper,"p":2,"fontSize":"0.875rem","color":identityColors.error}}>{error}</Box> : null}
    {connections.length ? connections.map(connection => <ConnectionCard key={connection.id} connection={connection} applications={applications} realm={realm} saving={saving} mutate={mutate} />)
      : <Box component="p" sx={{"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5,"fontSize":"0.875rem","color":identityColors.muted}}>No OIDC connections are configured for this workspace.</Box>}
  </Box>;
}

function ConnectionCard({ connection, applications, realm, saving, mutate }: {
  connection: BuyerConnection;
  applications: Application[];
  realm: string;
  saving: boolean;
  mutate: (path: string, options: RequestInit, success: string) => Promise<void>;
}) {
  const assigned = new Set(connection.application_ids);
  const ready = connection.validated && connection.secret_configured && assigned.size > 0;
  return <Box component="article" sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5,"@media (min-width:600px)":{"p":3}}}>
    <Box component="div" sx={{"display":"flex","flexWrap":"wrap","alignItems":"flex-start","justifyContent":"space-between","gap":1.5}}>
      <div><Box component="h3" sx={{"fontWeight":600,"color":identityColors.ink}}>{connection.display_name}</Box><Box component="p" sx={{"mt":0.5,"fontSize":"0.875rem","color":identityColors.muted}}>{connection.alias} · OIDC · {connection.enabled ? "Enabled" : "Disabled"}</Box></div>
      <FormControlLabel control={<Checkbox checked={connection.enabled} disabled={saving || (!connection.enabled && !ready)} onChange={event => void mutate(`/realms/${realm}/buyer-api/connections/${connection.id}`, { method: "PATCH", body: JSON.stringify({ enabled: event.target.checked }) }, event.target.checked ? "Connection enabled." : "Connection disabled; linked sessions were revoked.")} />} label="Enable connection" />
    </Box>
    <Box component="dl" sx={{"mt":2,"display":"grid","gap":1.5,"fontSize":"0.875rem","@media (min-width:600px)":{"gridTemplateColumns":"repeat(2, minmax(0, 1fr))"}}}>
      <div><Box component="dt" sx={{"fontSize":"0.75rem","fontWeight":600,"textTransform":"uppercase","letterSpacing":".025em","color":identityColors.muted}}>Issuer</Box><Box component="dd" sx={{"mt":0.5,"overflowWrap":"anywhere"}}>{connection.issuer}</Box></div>
      <div><Box component="dt" sx={{"fontSize":"0.75rem","fontWeight":600,"textTransform":"uppercase","letterSpacing":".025em","color":identityColors.muted}}>Client ID</Box><Box component="dd" sx={{"mt":0.5,"overflowWrap":"anywhere"}}>{connection.client_id}</Box></div>
      <div><Box component="dt" sx={{"fontSize":"0.75rem","fontWeight":600,"textTransform":"uppercase","letterSpacing":".025em","color":identityColors.muted}}>Discovery</Box><Box component="dd" sx={{"mt":0.5}}>{connection.validated ? "Validated" : "Not validated"}</Box></div>
      <div><Box component="dt" sx={{"fontSize":"0.75rem","fontWeight":600,"textTransform":"uppercase","letterSpacing":".025em","color":identityColors.muted}}>Client secret</Box><Box component="dd" sx={{"mt":0.5}}>{connection.secret_configured ? "Configured" : "Missing"}</Box></div>
    </Box>
    {connection.callback_uri ? <Box component="p" sx={{"mt":1.5,"fontSize":"0.875rem"}}>Register this exact callback with the provider: <Box component="code" sx={{"overflowWrap":"anywhere","fontSize":"0.75rem"}}>{connection.callback_uri}</Box></Box> : <Box component="p" sx={{"mt":1.5,"fontSize":"0.875rem","color":identityColors.muted}}>Set BROWSER_ORIGIN to show the exact broker callback URI.</Box>}
    <Box component="fieldset" sx={{"mt":2,"& > :not([hidden]) ~ :not([hidden])":{"marginTop":1}}}>
      <Box component="legend" sx={{"fontSize":"0.875rem","fontWeight":600,"color":identityColors.ink}}>Applications allowed to use this connection</Box>
      {applications.map(app => <FormControlLabel key={app.id} control={<Checkbox checked={assigned.has(app.id)} onChange={event => {
          const next = new Set(assigned);
          if (event.target.checked) next.add(app.id); else next.delete(app.id);
          void mutate(`/realms/${realm}/buyer-api/connections/${connection.id}/applications`, { method: "PUT", body: JSON.stringify({ application_ids: [...next] }) }, "Application access saved and audited.");
        }} />} label={app.client_id} />)}
      {applications.length === 0 ? <Box component="p" sx={{"fontSize":"0.875rem","color":identityColors.muted}}>Create an enabled application before enabling this connection.</Box> : null}
    </Box>
    <Box component="div" sx={{"mt":2,"display":"flex","flexWrap":"wrap","gap":1.5}}>
      <Button  type="button" disabled={saving} onClick={() => void mutate(`/realms/${realm}/buyer-api/connections/${connection.id}/validate`, { method: "POST" }, "Provider discovery validated and audited.")}  variant="text">Validate issuer</Button>
      <Box component="details" sx={{"minWidth":"min(100%,22rem)"}}>
        <Box component="summary" sx={{"display":"flex","minHeight":5.5,"cursor":"pointer","alignItems":"center","fontWeight":600,"color":identityColors.primary}}>Rotate client secret</Box>
        <Box component="form" sx={{"mt":1,"display":"flex","flexWrap":"wrap","gap":1}} onSubmit={event => {
          event.preventDefault(); const formElement = event.currentTarget;
          const secret = String(new FormData(formElement).get("secret") ?? "");
          void mutate(`/realms/${realm}/buyer-api/connections/${connection.id}/secret`, { method: "PUT", body: JSON.stringify({ client_secret: secret }) }, "Client secret encrypted and rotated.").then(() => formElement.reset());
        }}>
          <TextField id={`connection-secret-${connection.id}`} label="New client secret" name="secret" type="password" required autoComplete="new-password" slotProps={{ htmlInput: { minLength: 16, maxLength: 4096 } }} sx={{ minWidth: 0, flex: "1 1 0%" }} />
          <Button  type="submit" disabled={saving}  variant="text">Save secret</Button>
        </Box>
        {connection.secret_configured && !connection.enabled ? <Button  type="button" disabled={saving} onClick={() => void mutate(`/realms/${realm}/buyer-api/connections/${connection.id}/secret`, { method: "DELETE" }, "Connection secret cleared.")}  sx={{ "mt":1 }} variant="text">Clear stored secret</Button> : null}
      </Box>
    </Box>
    {!ready && !connection.enabled ? <Box component="p" sx={{"mt":1.5,"fontSize":"0.75rem","color":identityColors.muted}}>To enable: validate issuer discovery, configure the client secret, and assign at least one application.</Box> : null}
  </Box>;
}
