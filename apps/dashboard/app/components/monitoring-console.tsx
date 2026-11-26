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
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControlLabel,
  Paper,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import Link from "next/link";
import { type FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import type { ActivityAnalyticsData } from "./activity-analytics";

type ActivitySummary = {
  total_users: number;
  applications: number;
  apis: number;
  connections: number;
};

type ActivityEvent = {
  id: string;
  action: string;
  actor_kind: string;
  actor_label: string;
  recorded_at: string;
  browser: string | null;
  device: string | null;
  ip_address: string | null;
};

type HookStatus = {
  id: string;
  trigger: string;
  url: string;
  enabled: boolean;
  paused: boolean;
  paused_reason: string | null;
};

type StreamStatus = {
  id: string;
  name: string;
  url: string;
  categories: string[];
  enabled: boolean;
  paused: boolean;
  paused_reason: string | null;
};

type StreamCreated = {
  stream: StreamStatus;
  secret: string;
};

const panel = {
  border: `1px solid ${identityColors.border}`,
  borderRadius: 2,
  bgcolor: identityColors.paper,
} as const;

const SECURITY_ACTION_PREFIXES = [
  "login.failed",
  "password.breach_check",
  "hook.paused",
  "stream.paused",
  "mfa.",
  "session.",
  "passwordless.",
  "workflow.step_failed",
];

function isAlertableEvent(action: string): boolean {
  return SECURITY_ACTION_PREFIXES.some((prefix) => action.startsWith(prefix));
}

export function MonitoringConsole({
  realm,
  streamsHref,
  activityHref,
}: {
  realm: string;
  streamsHref: string;
  activityHref: string;
}) {
  const tx = useText();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [summary, setSummary] = useState<ActivitySummary | null>(null);
  const [analytics, setAnalytics] = useState<ActivityAnalyticsData | null>(null);
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [hooks, setHooks] = useState<HookStatus[]>([]);
  const [streams, setStreams] = useState<StreamStatus[]>([]);

  // Client-evaluated operational alert thresholds.
  const [failedLoginThreshold, setFailedLoginThreshold] = useState("10");
  const [alertOnPausedDelivery, setAlertOnPausedDelivery] = useState(true);

  // Alert routing dialog (provisions a real HMAC-signed security+authentication event stream).
  const [routeOpen, setRouteOpen] = useState(false);
  const [routeName, setRouteName] = useState("security-alerts");
  const [routeUrl, setRouteUrl] = useState("");
  const [routing, setRouting] = useState(false);
  const [routeSecret, setRouteSecret] = useState("");
  const [secretCopied, setSecretCopied] = useState(false);

  const fetchAll = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const [sumRes, anaRes, actRes, hookRes, streamRes] = await Promise.allSettled([
          api<ActivitySummary>(`/realms/${realm}/buyer-api/activity-summary`, {}, signal),
          api<ActivityAnalyticsData>(`/realms/${realm}/buyer-api/activity-analytics`, {}, signal),
          api<ActivityEvent[]>(`/realms/${realm}/buyer-api/activity`, {}, signal),
          api<HookStatus[]>(`/realms/${realm}/buyer-api/hooks`, {}, signal),
          api<StreamStatus[]>(`/realms/${realm}/buyer-api/streams`, {}, signal),
        ]);
        if (signal?.aborted) return;
        if (sumRes.status === "fulfilled") setSummary(sumRes.value);
        if (anaRes.status === "fulfilled") setAnalytics(anaRes.value);
        if (actRes.status === "fulfilled") setEvents(actRes.value);
        if (hookRes.status === "fulfilled") setHooks(hookRes.value);
        if (streamRes.status === "fulfilled") setStreams(streamRes.value);
        if (
          sumRes.status === "rejected" &&
          anaRes.status === "rejected" &&
          actRes.status === "rejected"
        ) {
          setError("Monitoring metrics require workspace audit-read access.");
        }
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

  const metrics = useMemo(() => {
    const daily = analytics?.daily ?? [];
    const lastDay = daily.at(-1);
    const last7 = daily.slice(-7);
    const failed24h = lastDay?.failed_logins ?? 0;
    const failed7d = last7.reduce((acc, d) => acc + d.failed_logins, 0);
    const dau = lastDay?.daily_active_users ?? 0;
    const signups7d = last7.reduce((acc, d) => acc + d.signups, 0);
    const pausedHooks = hooks.filter((h) => h.paused).length;
    const pausedStreams = streams.filter((s) => s.paused).length;
    const alertStreams = streams.filter(
      (s) => s.enabled && !s.paused && s.categories.includes("security"),
    );
    return {
      failed24h,
      failed7d,
      dau,
      signups7d,
      pausedDeliveries: pausedHooks + pausedStreams,
      pausedHooks,
      pausedStreams,
      alertStreamCount: alertStreams.length,
    };
  }, [analytics, hooks, streams]);

  const parsedThreshold = Math.max(1, Number.parseInt(failedLoginThreshold, 10) || 10);
  const activeAlerts = useMemo(() => {
    const list: { severity: "error" | "warning"; title: string; detail: string }[] = [];
    if (metrics.failed24h >= parsedThreshold) {
      list.push({
        severity: "error",
        title: "Failed sign-in spike detected",
        detail: `${metrics.failed24h} failed password attempts recorded in the latest UTC day (threshold: ${parsedThreshold}).`,
      });
    }
    if (alertOnPausedDelivery && metrics.pausedDeliveries > 0) {
      list.push({
        severity: "warning",
        title: "Delivery pipeline paused after failures",
        detail: `${metrics.pausedHooks} hook(s) and ${metrics.pausedStreams} event stream(s) are currently paused.`,
      });
    }
    return list;
  }, [alertOnPausedDelivery, metrics, parsedThreshold]);

  const securityEvents = useMemo(
    () => events.filter((e) => isAlertableEvent(e.action)).slice(0, 15),
    [events],
  );

  const createAlertRoute = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedUrl = routeUrl.trim();
    if (!trimmedUrl.startsWith("https://")) {
      setError("Alert routing webhook URL must start with https://.");
      return;
    }
    setRouting(true);
    setError("");
    setNotice("");
    try {
      const created = await api<StreamCreated>(`/realms/${realm}/buyer-api/streams`, {
        method: "POST",
        body: JSON.stringify({
          name: routeName.trim() || "security-alerts",
          url: trimmedUrl,
          categories: ["security", "authentication"],
          timeout_ms: 2000,
          enabled: true,
        }),
      });
      setRouteSecret(created.secret);
      setSecretCopied(false);
      setRouteOpen(false);
      setRouteUrl("");
      setNotice("Security and authentication alert route created and audited.");
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create alert route.");
    } finally {
      setRouting(false);
    }
  };

  if (loading) {
    return (
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, py: 4 }}>
        <CircularProgress size={20} />
        <Typography variant="body2" sx={{ color: identityColors.muted }}>
          {tx("Loading workspace monitoring metrics…")}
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
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 2,
        }}
      >
        <Box>
          <Typography variant="h5" sx={{ fontWeight: 700, color: identityColors.ink }}>
            {tx("Monitoring & Alert Routing")}
          </Typography>
          <Typography variant="body2" sx={{ mt: 0.5, color: identityColors.muted }}>
            {tx(
              "Live authentication health, failed sign-in thresholds, delivery pipeline status, and HMAC-signed alert routing.",
            )}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1}>
          <Button variant="outlined" onClick={() => void reload()}>
            {tx("Refresh")}
          </Button>
          <Button variant="contained" onClick={() => setRouteOpen(true)}>
            {tx("Add alert route")}
          </Button>
        </Stack>
      </Box>

      {error ? <Alert severity="error">{tx(error)}</Alert> : null}
      {notice ? <Alert severity="success">{tx(notice)}</Alert> : null}

      {routeSecret ? (
        <Alert
          severity="warning"
          action={
            <Button
              size="small"
              color="inherit"
              onClick={() => {
                void navigator.clipboard?.writeText(routeSecret);
                setSecretCopied(true);
              }}
            >
              {secretCopied ? tx("Copied") : tx("Copy secret")}
            </Button>
          }
        >
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {tx("Save your one-time alert webhook signing secret now:")}
          </Typography>
          <Box component="code" sx={{ display: "block", mt: 0.5, wordBreak: "break-all" }}>
            {routeSecret}
          </Box>
        </Alert>
      ) : null}

      {activeAlerts.length === 0 ? (
        <Alert severity="success">
          {tx("All monitored authentication and delivery thresholds are healthy.")}
        </Alert>
      ) : (
        <Stack spacing={1.25}>
          {activeAlerts.map((item) => (
            <Alert key={item.title} severity={item.severity}>
              <strong>{tx(item.title)}:</strong> {item.detail}
            </Alert>
          ))}
        </Stack>
      )}

      <Box
        sx={{
          display: "grid",
          gap: 2,
          gridTemplateColumns: { xs: "1fr", sm: "repeat(2, 1fr)", lg: "repeat(4, 1fr)" },
        }}
      >
        <Paper elevation={0} sx={{ ...panel, p: 2.25 }}>
          <Typography variant="caption" sx={{ color: identityColors.muted, fontWeight: 600 }}>
            {tx("FAILED LOGINS (24H / 7D)")}
          </Typography>
          <Typography variant="h4" sx={{ mt: 0.75, fontWeight: 700, color: identityColors.ink }}>
            {metrics.failed24h} / {metrics.failed7d}
          </Typography>
          <Typography variant="caption" sx={{ color: identityColors.muted }}>
            {tx(`Alert threshold: ${parsedThreshold} / day`)}
          </Typography>
        </Paper>

        <Paper elevation={0} sx={{ ...panel, p: 2.25 }}>
          <Typography variant="caption" sx={{ color: identityColors.muted, fontWeight: 600 }}>
            {tx("DAILY ACTIVE USERS")}
          </Typography>
          <Typography variant="h4" sx={{ mt: 0.75, fontWeight: 700, color: identityColors.ink }}>
            {metrics.dau}
          </Typography>
          <Typography variant="caption" sx={{ color: identityColors.muted }}>
            {summary
              ? `${summary.total_users} total users · ${metrics.signups7d} signups (7d)`
              : tx("Latest UTC day")}
          </Typography>
        </Paper>

        <Paper elevation={0} sx={{ ...panel, p: 2.25 }}>
          <Typography variant="caption" sx={{ color: identityColors.muted, fontWeight: 600 }}>
            {tx("DELIVERY PIPELINES")}
          </Typography>
          <Stack direction="row" spacing={1} sx={{ mt: 0.75, alignItems: "center" }}>
            <Typography variant="h4" sx={{ fontWeight: 700, color: identityColors.ink }}>
              {hooks.length + streams.length}
            </Typography>
            <Chip
              size="small"
              color={metrics.pausedDeliveries > 0 ? "warning" : "success"}
              label={
                metrics.pausedDeliveries > 0
                  ? `${metrics.pausedDeliveries} paused`
                  : tx("Healthy")
              }
            />
          </Stack>
          <Typography variant="caption" sx={{ color: identityColors.muted }}>
            {`${hooks.length} hooks · ${streams.length} event streams`}
          </Typography>
        </Paper>

        <Paper elevation={0} sx={{ ...panel, p: 2.25 }}>
          <Typography variant="caption" sx={{ color: identityColors.muted, fontWeight: 600 }}>
            {tx("ACTIVE ALERT ROUTES")}
          </Typography>
          <Typography variant="h4" sx={{ mt: 0.75, fontWeight: 700, color: identityColors.ink }}>
            {metrics.alertStreamCount}
          </Typography>
          <Typography variant="caption" sx={{ color: identityColors.muted }}>
            <Link href={streamsHref} style={{ color: "inherit", textDecoration: "underline" }}>
              {tx("Manage in Event Streams")}
            </Link>
          </Typography>
        </Paper>
      </Box>

      <Paper elevation={0} sx={{ ...panel, p: 2.5 }}>
        <Typography variant="h6" sx={{ fontWeight: 650, color: identityColors.ink }}>
          {tx("Alert thresholds")}
        </Typography>
        <Typography variant="body2" sx={{ mt: 0.5, color: identityColors.muted }}>
          {tx(
            "Adjust live alert evaluation thresholds for this workspace environment and route security events to your incident receiver.",
          )}
        </Typography>
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={2}
          sx={{ mt: 2, alignItems: { sm: "center" } }}
        >
          <TextField
            label={tx("Daily failed-login alert threshold")}
            type="number"
            size="small"
            value={failedLoginThreshold}
            onChange={(e) => setFailedLoginThreshold(e.target.value)}
            slotProps={{ htmlInput: { min: 1, max: 10000 } }}
            sx={{ width: { xs: "100%", sm: 260 } }}
          />
          <FormControlLabel
            control={
              <Switch
                checked={alertOnPausedDelivery}
                onChange={(e) => setAlertOnPausedDelivery(e.target.checked)}
              />
            }
            label={tx("Alert when a hook or stream pauses on failure")}
          />
        </Stack>
      </Paper>

      <Paper elevation={0} sx={{ ...panel, p: 2.5 }}>
        <Box
          sx={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            mb: 1.5,
          }}
        >
          <Typography variant="h6" sx={{ fontWeight: 650, color: identityColors.ink }}>
            {tx("Recent security & authentication events")}
          </Typography>
          <Button component={Link} href={activityHref} size="small">
            {tx("View full activity")}
          </Button>
        </Box>
        {securityEvents.length === 0 ? (
          <Typography variant="body2" sx={{ color: identityColors.muted, py: 2 }}>
            {tx("No recent security or authentication alerts recorded.")}
          </Typography>
        ) : (
          <Box sx={{ overflowX: "auto" }}>
            <Table size="small" aria-label={tx("Recent security and authentication events")}>
              <TableHead>
                <TableRow>
                  <TableCell>{tx("Event")}</TableCell>
                  <TableCell>{tx("Actor")}</TableCell>
                  <TableCell>{tx("IP Address")}</TableCell>
                  <TableCell>{tx("Recorded")}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {securityEvents.map((ev) => (
                  <TableRow key={ev.id}>
                    <TableCell>
                      <Chip size="small" label={ev.action} variant="outlined" />
                    </TableCell>
                    <TableCell>{ev.actor_label}</TableCell>
                    <TableCell>{ev.ip_address ?? "—"}</TableCell>
                    <TableCell>{ev.recorded_at}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        )}
      </Paper>

      <Dialog open={routeOpen} onClose={() => setRouteOpen(false)} maxWidth="sm" fullWidth>
        <Box component="form" onSubmit={(e) => void createAlertRoute(e)}>
          <DialogTitle>{tx("Add alert routing webhook")}</DialogTitle>
          <DialogContent>
            <DialogContentText sx={{ mb: 2 }}>
              {tx(
                "Creates an HMAC-SHA256 signed event stream subscribed to security and authentication events. Private and non-HTTPS targets are blocked server-side.",
              )}
            </DialogContentText>
            <Stack spacing={2}>
              <TextField
                label={tx("Route name")}
                value={routeName}
                onChange={(e) => setRouteName(e.target.value)}
                required
                fullWidth
              />
              <TextField
                label={tx("HTTPS webhook URL")}
                type="url"
                placeholder="https://alerts.example.com/identity"
                value={routeUrl}
                onChange={(e) => setRouteUrl(e.target.value)}
                required
                fullWidth
              />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setRouteOpen(false)} disabled={routing}>
              {tx("Cancel")}
            </Button>
            <Button type="submit" variant="contained" disabled={routing}>
              {routing ? tx("Creating…") : tx("Create alert route")}
            </Button>
          </DialogActions>
        </Box>
      </Dialog>
    </Stack>
  );
}
