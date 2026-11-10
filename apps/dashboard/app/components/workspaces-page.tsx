"use client";
import { sessionFetch } from "@/lib/session-fetch";

import { landingUrl } from "@identity/ui/utils/urls";
import { useText } from "@identity/i18n/text";


import { identityColors } from "@identity/ui/tokens";


import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Alert, AppBar, Box, Button, Card, CardActionArea, CardContent, Chip, CircularProgress, Container, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, TextField, Toolbar, Typography } from "@mui/material";
import ArrowBackRounded from "@mui/icons-material/ArrowBackRounded";
import ArrowForwardRounded from "@mui/icons-material/ArrowForwardRounded";
import AppsRounded from "@mui/icons-material/AppsRounded";
import AddRounded from "@mui/icons-material/AddRounded";
import LayersRounded from "@mui/icons-material/LayersRounded";

type EnvironmentName = "development" | "staging" | "uat" | "production";
type WorkspaceEnvironment = {
  id: string;
  name: string;
  environment: EnvironmentName;
  applications: number;
};
type Workspace = { id: string; name: string; environments: WorkspaceEnvironment[] };
type WorkspaceList = { tenant: string; workspaces: Workspace[] };
type AdminScope = {
  organization_id: string;
  permissions: { permission: string; subtree: boolean }[];
};

const environmentOptions: { value: EnvironmentName; label: string }[] = [
  { value: "development", label: "Development" },
  { value: "staging", label: "Stage" },
  { value: "uat", label: "UAT" },
  { value: "production", label: "Production" },
];

const environmentTone: Record<EnvironmentName, { color: string; border: string; bg: string }> = {
  development: { color: identityColors.primary, border: identityColors.border, bg: identityColors.primaryLight },
  staging: { color: identityColors.primaryDark, border: identityColors.border, bg: identityColors.primaryLight },
  uat: { color: identityColors.warning, border: identityColors.warning, bg: identityColors.warningLight },
  production: { color: identityColors.success, border: identityColors.success, bg: identityColors.primaryLight },
};

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await sessionFetch(path, { cache: "no-store", credentials: "same-origin", ...init });
  const text = await response.text();
  if (!response.ok) {
    let message = text;
    try {
      const parsed = JSON.parse(text) as { message?: string; error?: string };
      message = parsed.message ?? parsed.error ?? text;
    } catch { /* use the server's plain response */ }
    throw new Error(message || `Request failed (${response.status}).`);
  }
  return (text ? JSON.parse(text) : null) as T;
}

export function WorkspacesPage({ workspaceId }: { workspaceId?: string }) {
  const tx = useText();

  const [data, setData] = useState<WorkspaceList | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [createWorkspaceOpen, setCreateWorkspaceOpen] = useState(false);
  const [createEnvironmentOpen, setCreateEnvironmentOpen] = useState(false);
  const [createScope, setCreateScope] = useState<AdminScope | null>(null);
  const [scopeLoading, setScopeLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const [createdMessage, setCreatedMessage] = useState("");

  const loadWorkspaces = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await requestJson<WorkspaceList>("/api-backend/buyer-api/workspaces"));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Your workspaces could not be loaded. Try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- existing fetch-on-mount loader; tracked for migration to a data-fetching hook.
  useEffect(() => { void loadWorkspaces(); }, [loadWorkspaces]);

  const selectedWorkspace = data?.workspaces.find(item => item.id === workspaceId) ?? null;
  const contextEnvironment = selectedWorkspace?.environments[0] ?? data?.workspaces.flatMap(item => item.environments)[0] ?? null;
  const permissionDialogOpen = createWorkspaceOpen || createEnvironmentOpen;
  useEffect(() => {
    if (!permissionDialogOpen || !contextEnvironment) return;
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- existing fetch-on-mount loader; tracked for migration to a data-fetching hook.
    setScopeLoading(true);
    setCreateScope(null);
    setCreateError("");
    void requestJson<AdminScope[]>(`/api-backend/realms/${contextEnvironment.id}/admin-api/scopes`, { signal: controller.signal })
      .then(scopes => {
        const authorized = scopes.find(scope => scope.permissions.some(item => item.permission === "admin:realms:manage"));
        if (!authorized) throw new Error("You do not have permission to manage workspaces. Contact a workspace owner.");
        setCreateScope(authorized);
      })
      .catch(caught => {
        if (!controller.signal.aborted) setCreateError(caught instanceof Error ? caught.message : "Workspace permissions could not be loaded.");
      })
      .finally(() => { if (!controller.signal.aborted) setScopeLoading(false); });
    return () => controller.abort();
  }, [permissionDialogOpen, contextEnvironment]);

  const canCreateProduction = useMemo(
    () => Boolean(createScope?.permissions.some(item => item.permission === "admin:environments:promote")),
    [createScope],
  );

  async function createWorkspace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!createScope || !contextEnvironment || creating) return;
    const name = String(new FormData(event.currentTarget).get("name") ?? "").trim();
    setCreating(true);
    setCreateError("");
    setCreatedMessage("");
    try {
      const created = await requestJson<Workspace>(`/api-backend/realms/${contextEnvironment.id}/buyer-api/workspaces`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      setCreatedMessage(`Workspace ${created.name} is ready with Development.`);
      await loadWorkspaces();
    } catch (caught) {
      setCreateError(caught instanceof Error ? caught.message : "Workspace could not be created. Try again.");
    } finally {
      setCreating(false);
    }
  }

  async function createEnvironment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!createScope || !contextEnvironment || !selectedWorkspace || creating) return;
    const environment = String(new FormData(event.currentTarget).get("environment") ?? "");
    setCreating(true);
    setCreateError("");
    setCreatedMessage("");
    try {
      const created = await requestJson<WorkspaceEnvironment>(`/api-backend/realms/${contextEnvironment.id}/buyer-api/workspaces/${selectedWorkspace.id}/environments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ environment }),
      });
      setCreatedMessage(`${created.name} environment added to ${selectedWorkspace.name}.`);
      await loadWorkspaces();
    } catch (caught) {
      setCreateError(caught instanceof Error ? caught.message : "Environment could not be added. Try again.");
    } finally {
      setCreating(false);
    }
  }

  const hasEnvironment = (environment: EnvironmentName) => Boolean(selectedWorkspace?.environments.some(item => item.environment === environment));
  const heading = workspaceId ? selectedWorkspace?.name ?? "Workspace" : "Choose a workspace";

  return <Box sx={{ minHeight: "calc(100dvh - 48px)", bgcolor: identityColors.background, color: identityColors.ink }}>
    <AppBar position="static" sx={{ bgcolor: identityColors.paper, color: identityColors.ink, borderBottom: `1px solid ${identityColors.border}` }}>
      <Toolbar sx={{ width: "100%", px: { xs: 2, sm: 3 } }}>
        <Typography component={Link} href={landingUrl()} sx={{ color: "inherit", textDecoration: "none", fontWeight: 750, fontSize: "1.1rem" }}>{tx("Identity")}</Typography>
        <Box sx={{ flexGrow: 1 }} />
      </Toolbar>
    </AppBar>
    <Container maxWidth="lg" sx={{ py: { xs: 5, md: 8 } }}>
      {workspaceId ? <Button component={Link} href="/workspaces" startIcon={<ArrowBackRounded />} sx={{ mb: 3 }}>{tx("All workspaces")}</Button> : null}
      <Box sx={{ maxWidth: 720, mb: 4 }}>
        <Typography variant="overline" sx={{ color: identityColors.primary }}>{workspaceId ? tx("Project workspace") : tx("Workspace access")}</Typography>
        <Typography component="h1" variant="h2" sx={{ mt: 1, color: identityColors.ink }}>{tx(heading)}</Typography>
        <Typography sx={{ mt: 1.5, color: identityColors.muted }}>
          {workspaceId ? tx("Choose an environment to manage its authentication applications and settings.") : <>{tx("Select a project workspace in ")}<strong>{data?.tenant ?? "your account"}</strong>{tx(".")}</>}
        </Typography>
      </Box>
      {loading ? <Box role="status" sx={{ display: "flex", alignItems: "center", gap: 1.5, color: identityColors.muted }}><CircularProgress size={20} />{tx("Loading your workspaces…")}</Box> : null}
      {error ? <Alert severity="error" role="alert" action={<Button color="inherit" component={Link} href="/buyer-login">{tx("Sign in")}</Button>}>{tx(error)}</Alert> : null}
      {!workspaceId && data?.workspaces.length === 0 ? <Alert severity="info" action={<Button component={Link} href={landingUrl("/pricing")} color="inherit" startIcon={<AddRounded />}>{tx("Create workspace")}</Button>}>{tx("No workspaces are available for this account yet. Choose a plan to create one.")}</Alert> : null}
      {!workspaceId && data && data.workspaces.length > 0 ? <Box component="section" aria-label={tx("Available workspaces")} sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(2, minmax(0, 1fr))", lg: "repeat(3, minmax(0, 1fr))" }, gap: 2 }}>
        {data.workspaces.map(workspace => <Card key={workspace.id} variant="outlined" sx={{ bgcolor: identityColors.paper, color: identityColors.ink, borderColor: identityColors.border, transition: "border-color 160ms, transform 160ms", "&:hover": { borderColor: identityColors.primary, transform: "translateY(-2px)" } }}>
          <CardActionArea component={Link} href={`/workspaces/${workspace.id}`} aria-label={tx(`Open workspace ${workspace.name}`)} sx={{ height: "100%" }}>
            <CardContent sx={{ minHeight: 188, display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 1.5, p: 2.5 }}>
              <Box sx={{ display: "flex", width: "100%", alignItems: "center", gap: 1.25 }}>
                <Box sx={{ width: 40, height: 40, display: "grid", placeItems: "center", borderRadius: 2, bgcolor: identityColors.surface, color: identityColors.primary }}><AppsRounded /></Box>
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Typography component="h2" sx={{ fontWeight: 650, color: identityColors.ink, overflowWrap: "anywhere" }}>{workspace.name}</Typography>
                  <Typography variant="body2" sx={{ color: identityColors.muted }}>{workspace.environments.length} {workspace.environments.length === 1 ? tx("environment") : tx("environments")}</Typography>
                </Box>
                <ArrowForwardRounded sx={{ color: identityColors.muted }} />
              </Box>
              <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.75 }}>
                {workspace.environments.map(environment => <Chip key={environment.id} label={tx(environmentOptions.find(item => item.value === environment.environment)?.label ?? environment.name)} size="small" variant="outlined" sx={{ color: environmentTone[environment.environment].color, borderColor: environmentTone[environment.environment].border, bgcolor: environmentTone[environment.environment].bg }} />)}
              </Box>
              <Typography variant="body2" sx={{ color: identityColors.muted, mt: "auto" }}>{tx("Choose an environment")}</Typography>
            </CardContent>
          </CardActionArea>
        </Card>)}
        <Card variant="outlined" sx={{ bgcolor: identityColors.paper, color: identityColors.ink, borderColor: identityColors.border, borderStyle: "dashed", transition: "border-color 160ms, background-color 160ms", "&:hover": { borderColor: identityColors.primary, bgcolor: identityColors.primaryLight } }}>
          <CardActionArea component="button" type="button" onClick={() => { setCreateScope(null); setCreatedMessage(""); setCreateWorkspaceOpen(true); }} aria-label={tx("Create another workspace")} sx={{ height: "100%", minHeight: 172, textAlign: "left" }}>
            <CardContent sx={{ minHeight: 172, display: "flex", flexDirection: "column", alignItems: "flex-start", justifyContent: "center", gap: 1.25, p: 2.5 }}>
              <Box sx={{ width: 40, height: 40, display: "grid", placeItems: "center", borderRadius: 2, bgcolor: identityColors.surface, color: identityColors.primary }}><AddRounded /></Box>
              <Typography component="h2" sx={{ fontWeight: 650, color: identityColors.ink }}>{tx("Create another workspace")}</Typography>
              <Typography variant="body2" sx={{ color: identityColors.muted }}>{tx("Start a new project and add its environments.")}</Typography>
            </CardContent>
          </CardActionArea>
        </Card>
      </Box> : null}
      {workspaceId && !loading && !error && !selectedWorkspace ? <Alert severity="error">{tx("This workspace is unavailable in your account.")}</Alert> : null}
      {workspaceId && selectedWorkspace ? <Alert severity="info" sx={{ mb: 2 }}>{tx("Each environment has its own sign-in configuration and applications. Users, organizations, roles, and memberships are currently shared across environments in this workspace.")}</Alert> : null}
      {workspaceId && selectedWorkspace ? <Box component="section" aria-label={tx(`${selectedWorkspace.name} environments`)} sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(2, minmax(0, 1fr))", lg: "repeat(3, minmax(0, 1fr))" }, gap: 2 }}>
        {selectedWorkspace.environments.map(environment => <Card key={environment.id} variant="outlined" sx={{ bgcolor: identityColors.paper, color: identityColors.ink, borderColor: identityColors.border, transition: "border-color 160ms, transform 160ms", "&:hover": { borderColor: environmentTone[environment.environment].color, transform: "translateY(-2px)" } }}>
          <CardActionArea component={Link} href={`/dashboard?realm=${environment.id}`} aria-label={tx(`Open ${environmentOptions.find(item => item.value === environment.environment)?.label} environment`)} sx={{ height: "100%" }}>
            <CardContent sx={{ minHeight: 176, display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 1.5, p: 2.5 }}>
              <Box sx={{ width: 40, height: 40, display: "grid", placeItems: "center", borderRadius: 2, bgcolor: environmentTone[environment.environment].bg, color: environmentTone[environment.environment].color }}><LayersRounded /></Box>
              <Chip label={tx(environmentOptions.find(item => item.value === environment.environment)?.label ?? environment.name)} size="small" variant="outlined" sx={{ color: environmentTone[environment.environment].color, borderColor: environmentTone[environment.environment].border, bgcolor: environmentTone[environment.environment].bg }} />
              <Typography sx={{ color: identityColors.muted, mt: "auto" }}>{environment.applications} {environment.applications === 1 ? tx("application") : tx("applications")}</Typography>
              <Typography variant="body2" sx={{ color: identityColors.muted }}>{tx("Open environment")}</Typography>
            </CardContent>
          </CardActionArea>
        </Card>)}
        <Card variant="outlined" sx={{ bgcolor: identityColors.paper, color: identityColors.ink, borderColor: identityColors.border, borderStyle: "dashed", transition: "border-color 160ms, background-color 160ms", "&:hover": { borderColor: identityColors.primary, bgcolor: identityColors.primaryLight } }}>
          <CardActionArea component="button" type="button" onClick={() => { setCreateScope(null); setCreatedMessage(""); setCreateEnvironmentOpen(true); }} aria-label={tx("Add an environment")} sx={{ height: "100%", minHeight: 176, textAlign: "left" }}>
            <CardContent sx={{ minHeight: 176, display: "flex", flexDirection: "column", alignItems: "flex-start", justifyContent: "center", gap: 1.25, p: 2.5 }}>
              <Box sx={{ width: 40, height: 40, display: "grid", placeItems: "center", borderRadius: 2, bgcolor: identityColors.surface, color: identityColors.primary }}><AddRounded /></Box>
              <Typography component="h2" sx={{ fontWeight: 650, color: identityColors.ink }}>{tx("Add an environment")}</Typography>
              <Typography variant="body2" sx={{ color: identityColors.muted }}>{tx("Add Stage, UAT, or Production to this workspace.")}</Typography>
            </CardContent>
          </CardActionArea>
        </Card>
      </Box> : null}
    </Container>

    <Dialog open={createWorkspaceOpen} onClose={() => !creating && setCreateWorkspaceOpen(false)} fullWidth maxWidth="sm" aria-labelledby="create-workspace-title">
      <Box component="form" onSubmit={createWorkspace}>
        <DialogTitle id="create-workspace-title">{tx("Create a workspace")}</DialogTitle>
        <DialogContent sx={{ display: "grid", gap: 2, pt: "8px !important" }}>
          <Typography variant="body2" color="text.secondary">{tx("A Development environment is created first. You can add Stage, UAT, and Production afterward.")}</Typography>
          <TextField label={tx("Workspace name")} name="name" required fullWidth autoFocus slotProps={{ htmlInput: { minLength: 2, maxLength: 100, pattern: "[A-Za-z0-9_-]+" } }} helperText={tx("Use letters, numbers, hyphens, or underscores.")} />
          {scopeLoading ? <Box role="status" sx={{ display: "flex", alignItems: "center", gap: 1 }}><CircularProgress size={18} /><Typography variant="body2">{tx("Checking workspace permissions…")}</Typography></Box> : null}
          {createError ? <Alert severity="error" role="alert">{createError}</Alert> : null}
          {createdMessage ? <Alert severity="success" role="status">{createdMessage}</Alert> : null}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button type="button" disabled={creating} onClick={() => setCreateWorkspaceOpen(false)}>{createdMessage ? tx("Done") : tx("Cancel")}</Button>
          <Button type="submit" disabled={creating || scopeLoading || !createScope}>{creating ? tx("Creating…") : tx("Create workspace")}</Button>
        </DialogActions>
      </Box>
    </Dialog>

    <Dialog open={createEnvironmentOpen} onClose={() => !creating && setCreateEnvironmentOpen(false)} fullWidth maxWidth="sm" aria-labelledby="add-environment-title">
      <Box component="form" onSubmit={createEnvironment}>
        <DialogTitle id="add-environment-title">{tx("Add an environment")}</DialogTitle>
        <DialogContent sx={{ display: "grid", gap: 2, pt: "8px !important" }}>
          <Typography variant="body2" color="text.secondary">{tx("Add a sign-in environment to ")}{selectedWorkspace?.name}{tx(". Users, organizations, roles, and memberships are shared across environments.")}</Typography>
          <TextField select label={tx("Environment")} name="environment" defaultValue="" required fullWidth>
            {environmentOptions.map(item => <MenuItem key={item.value} value={item.value} disabled={hasEnvironment(item.value) || (item.value === "production" && !canCreateProduction)}>{tx(item.label)}{hasEnvironment(item.value) ? tx(" · already added") : item.value === "production" && !canCreateProduction ? tx(" · requires production permission") : tx("")}</MenuItem>)}
          </TextField>
          {scopeLoading ? <Box role="status" sx={{ display: "flex", alignItems: "center", gap: 1 }}><CircularProgress size={18} /><Typography variant="body2">{tx("Checking workspace permissions…")}</Typography></Box> : null}
          {createError ? <Alert severity="error" role="alert">{createError}</Alert> : null}
          {createdMessage ? <Alert severity="success" role="status">{createdMessage}</Alert> : null}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button type="button" disabled={creating} onClick={() => setCreateEnvironmentOpen(false)}>{createdMessage ? tx("Done") : tx("Cancel")}</Button>
          <Button type="submit" disabled={creating || scopeLoading || !createScope}>{creating ? tx("Adding…") : tx("Add environment")}</Button>
        </DialogActions>
      </Box>
    </Dialog>
  </Box>;
}
