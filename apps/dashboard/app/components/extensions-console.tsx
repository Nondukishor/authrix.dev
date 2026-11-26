"use client";

import { api } from "@/lib/buyer-api";
import { useText } from "@identity/i18n/text";
import { identityColors } from "@identity/ui/tokens";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Paper,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { LoginTheme } from "./login-themes";

type RuntimeStatus = {
  available: boolean;
  reason: string | null;
  isolation: string[];
};

type CodeAction = {
  id: string;
  name: string;
  trigger: string;
  timeout_ms: number;
  enabled: boolean;
  active_version: number | null;
};

type FormAddon = {
  id: string;
  name: string;
  version: number;
  enabled: boolean;
  responses: number;
  fields: Array<{ key: string }>;
};

type HookAddon = {
  id: string;
  trigger: string;
  url: string;
  enabled: boolean;
  paused: boolean;
};

const panel = {
  border: `1px solid ${identityColors.border}`,
  borderRadius: 2,
  bgcolor: identityColors.paper,
} as const;

export function ExtensionsConsole({
  realm,
  codeActionsHref,
  formsHref,
  brandingHref,
  actionsHref,
}: {
  realm: string;
  codeActionsHref: string;
  formsHref: string;
  brandingHref: string;
  actionsHref: string;
}) {
  const tx = useText();
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [runtime, setRuntime] = useState<RuntimeStatus | null>(null);
  const [codeActions, setCodeActions] = useState<CodeAction[]>([]);
  const [themes, setThemes] = useState<LoginTheme[]>([]);
  const [forms, setForms] = useState<FormAddon[]>([]);
  const [hooks, setHooks] = useState<HookAddon[]>([]);

  const fetchAll = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const [rtRes, actRes, thRes, fmRes, hkRes] = await Promise.allSettled([
          api<RuntimeStatus>(`/realms/${realm}/buyer-api/actions/runtime`, {}, signal),
          api<CodeAction[]>(`/realms/${realm}/buyer-api/actions`, {}, signal),
          api<LoginTheme[]>(`/realms/${realm}/buyer-api/themes`, {}, signal),
          api<FormAddon[]>(`/realms/${realm}/buyer-api/forms`, {}, signal),
          api<HookAddon[]>(`/realms/${realm}/buyer-api/hooks`, {}, signal),
        ]);
        if (signal?.aborted) return;
        if (rtRes.status === "fulfilled") setRuntime(rtRes.value);
        if (actRes.status === "fulfilled") setCodeActions(actRes.value);
        if (thRes.status === "fulfilled") setThemes(thRes.value);
        if (fmRes.status === "fulfilled") setForms(fmRes.value);
        if (hkRes.status === "fulfilled") setHooks(hkRes.value);
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [realm],
  );

  const reload = useCallback(async () => {
    setLoading(true);
    setError("");
    await fetchAll();
  }, [fetchAll]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchAll(controller.signal);
    return () => controller.abort();
  }, [fetchAll]);

  const toggleCodeAction = async (action: CodeAction) => {
    setBusyId(action.id);
    setError("");
    setNotice("");
    try {
      await api(`/realms/${realm}/buyer-api/actions/${action.id}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled: !action.enabled }),
      });
      setNotice(`Code action "${action.name}" ${action.enabled ? "disabled" : "enabled"}.`);
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update code action.");
    } finally {
      setBusyId(null);
    }
  };

  const toggleForm = async (form: FormAddon) => {
    setBusyId(form.id);
    setError("");
    setNotice("");
    try {
      await api(`/realms/${realm}/buyer-api/forms/${form.id}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled: !form.enabled }),
      });
      setNotice(`Hosted form "${form.name}" ${form.enabled ? "disabled" : "enabled"}.`);
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update hosted form.");
    } finally {
      setBusyId(null);
    }
  };

  const activateTheme = async (theme: LoginTheme) => {
    setBusyId(theme.id);
    setError("");
    setNotice("");
    try {
      await api(`/realms/${realm}/buyer-api/login-theme`, {
        method: "PUT",
        body: JSON.stringify({ theme_id: theme.id }),
      });
      setNotice(`Login theme "${theme.name}" v${theme.version} activated for this environment.`);
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not activate theme.");
    } finally {
      setBusyId(null);
    }
  };

  const toggleHook = async (hook: HookAddon) => {
    setBusyId(hook.id);
    setError("");
    setNotice("");
    try {
      await api(`/realms/${realm}/buyer-api/hooks/${hook.id}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled: !hook.enabled }),
      });
      setNotice(`Webhook trigger "${hook.trigger}" ${hook.enabled ? "disabled" : "enabled"}.`);
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update webhook.");
    } finally {
      setBusyId(null);
    }
  };

  if (loading) {
    return (
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, py: 4 }}>
        <CircularProgress size={20} />
        <Typography variant="body2" sx={{ color: identityColors.muted }}>
          {tx("Loading workspace extensions…")}
        </Typography>
      </Box>
    );
  }

  return (
    <Stack spacing={3}>
      <Box
        sx={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: 2,
        }}
      >
        <Box>
          <Typography variant="h5" sx={{ fontWeight: 700, color: identityColors.ink }}>
            {tx("Workspace Extensions")}
          </Typography>
          <Typography variant="body2" sx={{ mt: 0.5, color: identityColors.muted }}>
            {tx(
              "Review, toggle, and manage versioned add-ons installed in this workspace environment: sandboxed code actions, login themes, hosted forms, and webhook triggers.",
            )}
          </Typography>
        </Box>
        <Button variant="outlined" onClick={() => void reload()}>
          {tx("Refresh")}
        </Button>
      </Box>

      {error ? <Alert severity="error">{tx(error)}</Alert> : null}
      {notice ? <Alert severity="success">{tx(notice)}</Alert> : null}

      {runtime ? (
        <Alert severity={runtime.available ? "success" : "info"}>
          {runtime.available
            ? tx(`Sandboxed WASM runner ready (${runtime.isolation.join(", ")}).`)
            : tx(
                `Sandboxed code action runner unavailable on this host (${runtime.reason ?? "confined Linux runner required"}). Declarative themes, forms, and webhooks remain active.`,
              )}
        </Alert>
      ) : null}

      <Paper elevation={0} sx={{ ...panel, p: 2.5 }}>
        <Stack direction="row" sx={{ mb: 1.5, justifyContent: "space-between", alignItems: "center" }}>
          <Typography variant="h6" sx={{ fontWeight: 650, color: identityColors.ink }}>
            {tx("Versioned Code Actions")}
          </Typography>
          <Button component={Link} href={codeActionsHref} size="small">
            {tx("Manage versions & rollback")}
          </Button>
        </Stack>
        {codeActions.length === 0 ? (
          <Typography variant="body2" sx={{ color: identityColors.muted }}>
            {tx("No code actions installed in this environment.")}
          </Typography>
        ) : (
          <Table size="small" aria-label={tx("Versioned code actions")}>
            <TableHead>
              <TableRow>
                <TableCell>{tx("Name")}</TableCell>
                <TableCell>{tx("Trigger")}</TableCell>
                <TableCell>{tx("Active version")}</TableCell>
                <TableCell>{tx("Enabled")}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {codeActions.map((act) => (
                <TableRow key={act.id}>
                  <TableCell sx={{ fontWeight: 600 }}>{act.name}</TableCell>
                  <TableCell>{act.trigger}</TableCell>
                  <TableCell>
                    {act.active_version !== null ? (
                      <Chip size="small" color="success" label={`v${act.active_version}`} />
                    ) : (
                      <Chip size="small" variant="outlined" label={tx("Draft only")} />
                    )}
                  </TableCell>
                  <TableCell>
                    <Switch
                      size="small"
                      checked={act.enabled}
                      disabled={busyId === act.id}
                      onChange={() => void toggleCodeAction(act)}
                      slotProps={{ input: { "aria-label": `Toggle ${act.name}` } }}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Paper>

      <Paper elevation={0} sx={{ ...panel, p: 2.5 }}>
        <Stack direction="row" sx={{ mb: 1.5, justifyContent: "space-between", alignItems: "center" }}>
          <Typography variant="h6" sx={{ fontWeight: 650, color: identityColors.ink }}>
            {tx("Login Theme Packages")}
          </Typography>
          <Button component={Link} href={brandingHref} size="small">
            {tx("Open Branding & Quick Theme")}
          </Button>
        </Stack>
        {themes.length === 0 ? (
          <Typography variant="body2" sx={{ color: identityColors.muted }}>
            {tx("No custom login theme packages installed.")}
          </Typography>
        ) : (
          <Table size="small" aria-label={tx("Installed login theme packages")}>
            <TableHead>
              <TableRow>
                <TableCell>{tx("Package")}</TableCell>
                <TableCell>{tx("Version")}</TableCell>
                <TableCell>{tx("Status")}</TableCell>
                <TableCell align="right">{tx("Action")}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {themes.map((theme) => {
                const active = theme.selected_by.includes(realm);
                return (
                  <TableRow key={theme.id}>
                    <TableCell sx={{ fontWeight: 600 }}>{theme.name}</TableCell>
                    <TableCell>{`v${theme.version}`}</TableCell>
                    <TableCell>
                      <Chip
                        size="small"
                        color={active ? "success" : "default"}
                        variant={active ? "filled" : "outlined"}
                        label={active ? tx("Active") : tx("Installed")}
                      />
                    </TableCell>
                    <TableCell align="right">
                      <Button
                        size="small"
                        variant="outlined"
                        disabled={active || busyId === theme.id}
                        onClick={() => void activateTheme(theme)}
                      >
                        {active ? tx("Active") : tx("Activate")}
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Paper>

      <Paper elevation={0} sx={{ ...panel, p: 2.5 }}>
        <Stack direction="row" sx={{ mb: 1.5, justifyContent: "space-between", alignItems: "center" }}>
          <Typography variant="h6" sx={{ fontWeight: 650, color: identityColors.ink }}>
            {tx("Hosted Sign-in Forms")}
          </Typography>
          <Button component={Link} href={formsHref} size="small">
            {tx("Edit forms")}
          </Button>
        </Stack>
        {forms.length === 0 ? (
          <Typography variant="body2" sx={{ color: identityColors.muted }}>
            {tx("No hosted sign-in forms configured.")}
          </Typography>
        ) : (
          <Table size="small" aria-label={tx("Hosted sign-in forms")}>
            <TableHead>
              <TableRow>
                <TableCell>{tx("Name")}</TableCell>
                <TableCell>{tx("Version")}</TableCell>
                <TableCell>{tx("Fields")}</TableCell>
                <TableCell>{tx("Enabled")}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {forms.map((form) => (
                <TableRow key={form.id}>
                  <TableCell sx={{ fontWeight: 600 }}>{form.name}</TableCell>
                  <TableCell>{`v${form.version}`}</TableCell>
                  <TableCell>{form.fields.length}</TableCell>
                  <TableCell>
                    <Switch
                      size="small"
                      checked={form.enabled}
                      disabled={busyId === form.id}
                      onChange={() => void toggleForm(form)}
                      slotProps={{ input: { "aria-label": `Toggle ${form.name}` } }}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Paper>

      <Paper elevation={0} sx={{ ...panel, p: 2.5 }}>
        <Stack direction="row" sx={{ mb: 1.5, justifyContent: "space-between", alignItems: "center" }}>
          <Typography variant="h6" sx={{ fontWeight: 650, color: identityColors.ink }}>
            {tx("Signed Webhook Extensions")}
          </Typography>
          <Button component={Link} href={actionsHref} size="small">
            {tx("Manage triggers")}
          </Button>
        </Stack>
        {hooks.length === 0 ? (
          <Typography variant="body2" sx={{ color: identityColors.muted }}>
            {tx("No signed webhook triggers installed.")}
          </Typography>
        ) : (
          <Table size="small" aria-label={tx("Signed webhook extensions")}>
            <TableHead>
              <TableRow>
                <TableCell>{tx("Trigger")}</TableCell>
                <TableCell>{tx("Endpoint")}</TableCell>
                <TableCell>{tx("Status")}</TableCell>
                <TableCell>{tx("Enabled")}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {hooks.map((hook) => (
                <TableRow key={hook.id}>
                  <TableCell sx={{ fontWeight: 600 }}>{hook.trigger}</TableCell>
                  <TableCell>{hook.url}</TableCell>
                  <TableCell>
                    <Chip
                      size="small"
                      color={hook.paused ? "warning" : hook.enabled ? "success" : "default"}
                      label={hook.paused ? tx("Paused") : hook.enabled ? tx("Active") : tx("Disabled")}
                    />
                  </TableCell>
                  <TableCell>
                    <Switch
                      size="small"
                      checked={hook.enabled}
                      disabled={busyId === hook.id}
                      onChange={() => void toggleHook(hook)}
                      slotProps={{ input: { "aria-label": `Toggle ${hook.trigger}` } }}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Paper>
    </Stack>
  );
}
