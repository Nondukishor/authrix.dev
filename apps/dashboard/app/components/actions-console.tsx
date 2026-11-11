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
  FormControl,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import { type FormEvent, useCallback, useEffect, useMemo, useState } from "react";

type Trigger = "pre_registration" | "post_registration" | "post_login" | "post_change_password" | "credentials_exchange";
type Hook = {
  id: string;
  trigger: Trigger;
  url: string;
  timeout_ms: number;
  enabled: boolean;
  /** Notification triggers only: events queue but are not sent. */
  paused: boolean;
  paused_reason: "manual" | "failures" | null;
  created_at: string;
  updated_at: string;
};
type HookWithSecret = { hook: Hook; secret: string };
type Delivery = {
  recorded_at: string;
  trigger: string | null;
  outcome: string | null;
  http_status: number | null;
  duration_ms: number | null;
};
type QueuedDelivery = {
  id: string;
  status: "pending" | "delivered" | "dead";
  attempts: number;
  next_attempt_at: string | null;
  last_outcome: string | null;
  last_http_status: number | null;
  created_at: string;
};

const triggerNames: Trigger[] = [
  "pre_registration",
  "post_registration",
  "post_login",
  "post_change_password",
  "credentials_exchange",
];
const triggerLabels: Record<Trigger, string> = {
  pre_registration: "Before registration",
  post_registration: "After registration",
  post_login: "After login",
  post_change_password: "After password change",
  credentials_exchange: "During token exchange",
};
const blockingTriggers = new Set<Trigger>(["pre_registration", "post_login", "credentials_exchange"]);
const panel = { border: `1px solid ${identityColors.border}`, borderRadius: 2, bgcolor: identityColors.paper } as const;

export function ActionsConsole({ realm }: { realm: string }) {
  const tx = useText();
  const [hooks, setHooks] = useState<Hook[]>([]);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dialog, setDialog] = useState<"create" | "edit" | "delete" | "rotate" | null>(null);
  const [selected, setSelected] = useState<Hook | null>(null);
  const [oneTimeSecret, setOneTimeSecret] = useState("");
  const [secretCopied, setSecretCopied] = useState(false);
  const [url, setUrl] = useState("");
  const [timeoutMs, setTimeoutMs] = useState("2000");
  const [trigger, setTrigger] = useState<Trigger | "">("");
  const [deliveries, setDeliveries] = useState<Record<string, Delivery[]>>({});
  const [deliveryLoading, setDeliveryLoading] = useState<string | null>(null);
  const [queues, setQueues] = useState<Record<string, QueuedDelivery[]>>({});
  const base = `/realms/${realm}/buyer-api/hooks`;

  const reload = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      setHooks(await api<Hook[]>(base, {}, signal));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load action triggers.");
    } finally {
      setLoading(false);
    }
  }, [base]);

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- start the async API read on mount.
    void reload(controller.signal);
    return () => controller.abort();
  }, [reload]);

  const availableTriggers = useMemo(() => triggerNames.filter((name) => !hooks.some((hook) => hook.trigger === name)), [hooks]);
  const closeDialog = () => {
    if (working) return;
    setDialog(null);
    setSelected(null);
    setOneTimeSecret("");
    setSecretCopied(false);
    setError("");
  };
  const openCreate = () => {
    setError("");
    setNotice("");
    setTrigger(availableTriggers[0] ?? "");
    setUrl("");
    setTimeoutMs("2000");
    setDialog("create");
  };
  const openEdit = (hook: Hook) => {
    setSelected(hook);
    setUrl(hook.url);
    setTimeoutMs(String(hook.timeout_ms));
    setError("");
    setDialog("edit");
  };
  const mutate = async (run: () => Promise<unknown>, success: string) => {
    setWorking(true);
    setError("");
    setNotice("");
    try {
      await run();
      await reload();
      setNotice(success);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The action could not be completed.");
      return false;
    } finally {
      setWorking(false);
    }
  };
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!url.trim() || !Number.isInteger(Number(timeoutMs)) || Number(timeoutMs) < 100 || Number(timeoutMs) > 5000) {
      setError("Use a public HTTPS endpoint and a timeout between 100 and 5000 milliseconds.");
      return;
    }
    if (dialog === "create" && trigger) {
      const result = await mutate(
        async () => {
          const created = await api<HookWithSecret>(base, {
            method: "POST",
            body: JSON.stringify({ trigger, url: url.trim(), timeout_ms: Number(timeoutMs) }),
          });
          setOneTimeSecret(created.secret);
          setDialog("rotate");
        },
        "Webhook trigger created.",
      );
      if (result) setSelected(null);
    } else if (dialog === "edit" && selected) {
      const result = await mutate(
        () => api(`${base}/${selected.id}`, {
          method: "PATCH",
          body: JSON.stringify({ url: url.trim(), timeout_ms: Number(timeoutMs) }),
        }),
        "Webhook settings saved.",
      );
      if (result) closeDialog();
    }
  };
  const setEnabled = async (hook: Hook, enabled: boolean) => {
    await mutate(
      () => api(`${base}/${hook.id}`, { method: "PATCH", body: JSON.stringify({ enabled }) }),
      enabled ? "Trigger enabled." : "Trigger disabled.",
    );
  };
  const setPaused = async (hook: Hook, paused: boolean) => {
    await mutate(
      () => api(`${base}/${hook.id}`, { method: "PATCH", body: JSON.stringify({ paused }) }),
      paused ? "Deliveries paused. New events are queued until you resume." : "Deliveries resumed.",
    );
  };
  const loadQueue = async (hook: Hook) => {
    const rows = await api<QueuedDelivery[]>(`${base}/${hook.id}/queue`);
    setQueues((current) => ({ ...current, [hook.id]: rows }));
  };
  const retry = async (hook: Hook, delivery: QueuedDelivery) => {
    await mutate(async () => {
      await api(`${base}/${hook.id}/queue/${delivery.id}/retry`, { method: "POST", body: "{}" });
      await loadQueue(hook);
    }, hook.paused ? "Delivery requeued. Resume the trigger to send it." : "Delivery requeued.");
  };
  const remove = async () => {
    if (!selected) return;
    const result = await mutate(() => api(`${base}/${selected.id}`, { method: "DELETE" }), "Webhook trigger deleted.");
    if (result) closeDialog();
  };
  const rotate = async () => {
    if (!selected) return;
    await mutate(async () => {
      const rotated = await api<HookWithSecret>(`${base}/${selected.id}/rotate-secret`, { method: "POST" });
      setOneTimeSecret(rotated.secret);
      setDialog("rotate");
    }, "Signing secret rotated. Save the new secret now.");
  };
  const toggleDeliveries = async (hook: Hook) => {
    if (Object.hasOwn(deliveries, hook.id)) {
      setDeliveries((current) => {
        const next = { ...current };
        delete next[hook.id];
        return next;
      });
      setQueues((current) => {
        const next = { ...current };
        delete next[hook.id];
        return next;
      });
      return;
    }
    setDeliveryLoading(hook.id);
    setError("");
    try {
      const rows = await api<Delivery[]>(`${base}/${hook.id}/deliveries`);
      if (!blockingTriggers.has(hook.trigger)) await loadQueue(hook);
      setDeliveries((current) => ({ ...current, [hook.id]: rows }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load delivery history.");
    } finally {
      setDeliveryLoading(null);
    }
  };

  return (
    <Box sx={{ display: "grid", gap: 2.5 }}>
      <Paper component="section" sx={{ ...panel, p: { xs: 2.5, sm: 3 } }}>
        <Box sx={{ display: "flex", alignItems: { sm: "center" }, justifyContent: "space-between", gap: 2, flexWrap: "wrap" }}>
          <Box sx={{ minWidth: 0, flex: "1 1 380px" }}>
            <Typography component="h2" variant="h6">{tx("Signed webhook triggers")}</Typography>
            <Typography sx={{ mt: 0.75, color: identityColors.muted }}>
              {tx("Connect an HTTPS endpoint to supported identity events. Requests are signed, tenant-scoped, and audited. To run reviewed code instead, use Actions → Code.")}
            </Typography>
          </Box>
          <Button onClick={openCreate} disabled={loading || availableTriggers.length === 0}>
            {tx("Add trigger")}
          </Button>
        </Box>
      </Paper>

      {error ? <Alert severity="error" role="alert">{tx(error)}</Alert> : null}
      {notice ? <Alert severity="success" role="status">{tx(notice)}</Alert> : null}
      {loading ? <Box role="status" sx={{ display: "flex", justifyContent: "center", py: 5 }}><CircularProgress size={28} /></Box> : null}
      {!loading && hooks.length === 0 ? (
        <Paper component="section" sx={{ ...panel, p: 4, textAlign: "center" }}>
          <Typography component="h3" sx={{ fontWeight: 650 }}>{tx("No webhook triggers configured")}</Typography>
          <Typography sx={{ mt: 0.75, color: identityColors.muted }}>{tx("Add a public HTTPS endpoint to receive a signed event from this environment.")}</Typography>
          <Button sx={{ mt: 2 }} onClick={openCreate}>{tx("Add first trigger")}</Button>
        </Paper>
      ) : null}

      {hooks.map((hook) => (
        <Paper component="article" key={hook.id} sx={{ ...panel, p: { xs: 2, sm: 2.5 } }}>
          <Box sx={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 2, flexWrap: "wrap" }}>
            <Box sx={{ minWidth: 0, flex: "1 1 280px" }}>
              <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                <Typography component="h3" sx={{ fontWeight: 700 }}>{tx(triggerLabels[hook.trigger])}</Typography>
                <Chip label={hook.enabled ? tx("Enabled") : tx("Disabled")} size="small" color={hook.enabled ? "success" : "default"} variant="outlined" />
                {hook.paused ? (
                  <Chip
                    label={tx(hook.paused_reason === "failures" ? "Paused after failures" : "Paused")}
                    size="small"
                    color="warning"
                    variant="outlined"
                  />
                ) : null}
              </Box>
              <Typography sx={{ mt: 0.75, overflowWrap: "anywhere", color: identityColors.muted }}>{hook.url}</Typography>
              <Typography variant="body2" sx={{ mt: 0.5, color: identityColors.muted }}>{tx("Timeout")}: {hook.timeout_ms} ms</Typography>
              <Typography variant="body2" sx={{ mt: 0.75, color: blockingTriggers.has(hook.trigger) ? identityColors.warning : identityColors.muted }}>
                {tx(blockingTriggers.has(hook.trigger)
                  ? "Blocking trigger: a denial, error, or timeout will deny the request."
                  : "Notification trigger: delivery runs asynchronously with up to six attempts, then the event is dead-lettered and the trigger pauses.")}
              </Typography>
            </Box>
            <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, flexWrap: "wrap" }}>
              <Switch checked={hook.enabled} onChange={(_, checked) => void setEnabled(hook, checked)} slotProps={{ input: { "aria-label": `${hook.enabled ? "Disable" : "Enable"} ${tx(triggerLabels[hook.trigger])}` } }} />
              {!blockingTriggers.has(hook.trigger) ? (
                <Button onClick={() => void setPaused(hook, !hook.paused)} disabled={working}>
                  {tx(hook.paused ? "Resume deliveries" : "Pause deliveries")}
                </Button>
              ) : null}
              <Button onClick={() => openEdit(hook)}>{tx("Edit")}</Button>
              <Button onClick={() => { setSelected(hook); setError(""); setDialog("rotate"); setOneTimeSecret(""); }}>{tx("Rotate secret")}</Button>
              <Button onClick={() => void toggleDeliveries(hook)} disabled={deliveryLoading === hook.id}>
                {deliveryLoading === hook.id ? tx("Loading…") : Object.hasOwn(deliveries, hook.id) ? tx("Hide deliveries") : tx("Delivery history")}
              </Button>
              <Button color="error" onClick={() => { setSelected(hook); setError(""); setDialog("delete"); }}>{tx("Delete")}</Button>
            </Box>
          </Box>
          {Object.hasOwn(deliveries, hook.id) ? (
            <Box sx={{ mt: 2, overflowX: "auto" }}>
              <Typography component="h4" sx={{ mb: 1, fontWeight: 650 }}>{tx("Recent deliveries")}</Typography>
              {deliveries[hook.id].length ? (
                <Table size="small" aria-label={tx("Webhook delivery history")}>
                  <TableHead><TableRow><TableCell>{tx("Time (UTC)")}</TableCell><TableCell>{tx("Result")}</TableCell><TableCell>{tx("HTTP status")}</TableCell><TableCell>{tx("Duration")}</TableCell></TableRow></TableHead>
                  <TableBody>{deliveries[hook.id].map((delivery, index) => (
                    <TableRow key={`${delivery.recorded_at}-${index}`}>
                      <TableCell>{delivery.recorded_at}</TableCell><TableCell>{delivery.outcome ?? tx("Unknown")}</TableCell>
                      <TableCell>{delivery.http_status ?? "—"}</TableCell><TableCell>{delivery.duration_ms === null ? "—" : `${delivery.duration_ms} ms`}</TableCell>
                    </TableRow>
                  ))}</TableBody>
                </Table>
              ) : <Typography color="text.secondary">{tx("No deliveries recorded yet.")}</Typography>}
              {queues[hook.id] ? (
                <>
                  <Typography component="h4" sx={{ mt: 2, mb: 1, fontWeight: 650 }}>{tx("Delivery queue")}</Typography>
                  {queues[hook.id].length ? (
                    <Table size="small" aria-label={tx("Webhook delivery queue")}>
                      <TableHead><TableRow><TableCell>{tx("Event time (UTC)")}</TableCell><TableCell>{tx("State")}</TableCell><TableCell>{tx("Attempts")}</TableCell><TableCell>{tx("Last result")}</TableCell><TableCell>{tx("Next attempt (UTC)")}</TableCell><TableCell /></TableRow></TableHead>
                      <TableBody>{queues[hook.id].map((item) => (
                        <TableRow key={item.id}>
                          <TableCell>{item.created_at}</TableCell>
                          <TableCell>{tx(item.status === "dead" ? "Dead letter" : item.status === "pending" ? "Pending" : "Delivered")}</TableCell>
                          <TableCell>{item.attempts}</TableCell>
                          <TableCell>{item.last_outcome ?? "—"}{item.last_http_status ? ` (${item.last_http_status})` : ""}</TableCell>
                          <TableCell>{item.next_attempt_at ?? "—"}</TableCell>
                          <TableCell>{item.status === "dead" ? <Button size="small" onClick={() => void retry(hook, item)} disabled={working}>{tx("Retry")}</Button> : null}</TableCell>
                        </TableRow>
                      ))}</TableBody>
                    </Table>
                  ) : <Typography color="text.secondary">{tx("No queued events.")}</Typography>}
                </>
              ) : null}
            </Box>
          ) : null}
        </Paper>
      ))}

      <Paper component="section" sx={{ ...panel, p: { xs: 2.5, sm: 3 } }}>
        <Typography component="h2" variant="h6">{tx("Webhook receiver contract")}</Typography>
        <Typography sx={{ mt: 1, color: identityColors.muted }}>
          {tx("Verify Identity-Signature using HMAC-SHA256 over the timestamp, a period, and the exact raw request body. Reject timestamps outside the five-minute replay window and deduplicate Identity-Delivery-Id: retries and manual redeliveries reuse it with a fresh signature.")}
        </Typography>
        <Box component="pre" sx={{ mt: 1.5, mb: 0, p: 1.5, overflowX: "auto", borderRadius: 1, bgcolor: identityColors.background, fontSize: 13 }}>
          {"Identity-Signature: t=<unix-seconds>,v1=<hex-hmac>\nIdentity-Delivery-Id: <unique-delivery-id>\nIdentity-Delivery-Attempt: <1-6>"}
        </Box>
        <Typography sx={{ mt: 1.5, color: identityColors.muted }}>
          {tx("Blocking triggers require a successful JSON response with allow set to true. Invalid responses, denials, or timeouts reject the request. Only post-login and token-exchange triggers may add non-reserved claims.")}
        </Typography>
        <Box component="pre" sx={{ mt: 1.5, mb: 0, p: 1.5, overflowX: "auto", borderRadius: 1, bgcolor: identityColors.background, fontSize: 13 }}>
          {'{"allow":true,"claims":{"workspace_role":"member"}}'}
        </Box>
      </Paper>

      <Dialog open={dialog === "create" || dialog === "edit"} onClose={closeDialog} fullWidth maxWidth="sm">
        <Box component="form" onSubmit={(event: FormEvent<HTMLFormElement>) => void save(event)}>
          <DialogTitle>{tx(dialog === "create" ? "Add webhook trigger" : "Edit webhook trigger")}</DialogTitle>
          <DialogContent sx={{ display: "grid", gap: 2, pt: "8px !important" }}>
            <DialogContentText>{tx("Use a public HTTPS URL. The API rejects private or unsafe network destinations.")}</DialogContentText>
            {dialog === "create" ? (
              <FormControl fullWidth required>
                <InputLabel id="action-trigger-label">{tx("Trigger")}</InputLabel>
                <Select labelId="action-trigger-label" label={tx("Trigger")} value={trigger} onChange={(event) => setTrigger(event.target.value as Trigger)}>
                  {availableTriggers.map((item) => <MenuItem key={item} value={item}>{tx(triggerLabels[item])}</MenuItem>)}
                </Select>
              </FormControl>
            ) : null}
            {dialog === "create" && trigger ? (
              <DialogContentText>
                {tx(blockingTriggers.has(trigger)
                  ? "This trigger blocks the request. The request is denied if your endpoint denies it, returns an invalid response, errors, or times out."
                  : "This notification is delivered asynchronously and does not block the user's request.")}
              </DialogContentText>
            ) : null}
            <TextField label={tx("HTTPS endpoint URL")} type="url" value={url} onChange={(event) => setUrl(event.target.value)} required fullWidth autoFocus />
            <TextField label={tx("Timeout (milliseconds)")} type="number" value={timeoutMs} onChange={(event) => setTimeoutMs(event.target.value)} slotProps={{ htmlInput: { min: 100, max: 5000, step: 100 } }} required />
            {error ? <Alert severity="error">{tx(error)}</Alert> : null}
          </DialogContent>
          <DialogActions>
            <Button onClick={closeDialog} disabled={working}>{tx("Cancel")}</Button>
            <Button type="submit" disabled={working || (dialog === "create" && !trigger)}>{working ? tx("Saving…") : tx("Save")}</Button>
          </DialogActions>
        </Box>
      </Dialog>

      <Dialog open={dialog === "delete"} onClose={closeDialog} fullWidth maxWidth="xs">
        <DialogTitle>{tx("Delete webhook trigger?")}</DialogTitle>
        <DialogContent>
          <DialogContentText>{tx("This stops future deliveries for this environment. Existing audit records remain available.")}</DialogContentText>
          {error ? <Alert severity="error" sx={{ mt: 2 }}>{tx(error)}</Alert> : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={closeDialog} disabled={working}>{tx("Cancel")}</Button>
          <Button color="error" onClick={() => void remove()} disabled={working}>{working ? tx("Deleting…") : tx("Delete trigger")}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={dialog === "rotate"} onClose={closeDialog} fullWidth maxWidth="sm">
        <DialogTitle>{tx(oneTimeSecret ? "Save your new signing secret" : "Rotate signing secret?")}</DialogTitle>
        <DialogContent sx={{ display: "grid", gap: 2 }}>
          <DialogContentText>
            {tx(oneTimeSecret ? "This secret is shown once. Copy and store it securely; it cannot be retrieved later." : "The current signing secret will stop working immediately after rotation.")}
          </DialogContentText>
          {oneTimeSecret ? <TextField label={tx("Signing secret (shown once)")} value={oneTimeSecret} fullWidth multiline minRows={2} slotProps={{ input: { readOnly: true } }} onFocus={(event) => event.target.select()} /> : null}
          {oneTimeSecret ? (
            <Button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(oneTimeSecret);
                  setSecretCopied(true);
                } catch {
                  setError("Clipboard access failed. Select the secret above and copy it manually.");
                }
              }}
            >
              {tx(secretCopied ? "Copied" : "Copy signing secret")}
            </Button>
          ) : null}
          {error ? <Alert severity="error">{tx(error)}</Alert> : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={closeDialog}>{tx(oneTimeSecret ? "Done" : "Cancel")}</Button>
          {!oneTimeSecret ? <Button color="warning" onClick={() => void rotate()} disabled={working}>{working ? tx("Rotating…") : tx("Rotate secret")}</Button> : null}
        </DialogActions>
      </Dialog>
    </Box>
  );
}
