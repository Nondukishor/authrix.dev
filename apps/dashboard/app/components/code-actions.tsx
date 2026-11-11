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
  TextField,
  Typography,
} from "@mui/material";
import { type FormEvent, useCallback, useEffect, useMemo, useState } from "react";

type Trigger = "pre_registration" | "post_login" | "credentials_exchange";
type Runtime = { available: boolean; reason: string | null; isolation: string[] };
type Action = {
  id: string;
  name: string;
  trigger: Trigger;
  timeout_ms: number;
  enabled: boolean;
  active_version: number | null;
};
type Status = "draft" | "in_review" | "approved" | "rejected" | "published" | "retired";
type Version = {
  id: string;
  version: number;
  status: Status;
  source: string;
  module_sha256: string;
  module_bytes: number;
  notes: string | null;
  created_by: string;
  created_at: string;
  reviewed_by: string | null;
  review_note: string | null;
  published_at: string | null;
};
type Step = "submit" | "approve" | "reject" | "publish";

const triggers: Trigger[] = ["pre_registration", "post_login", "credentials_exchange"];
const triggerLabels: Record<Trigger, string> = {
  pre_registration: "Before registration",
  post_login: "After login",
  credentials_exchange: "During token exchange",
};
const statusLabels: Record<Status, string> = {
  draft: "Draft",
  in_review: "In review",
  approved: "Approved",
  rejected: "Rejected",
  published: "Published",
  retired: "Retired",
};
const stepLabels: Record<Step, string> = {
  submit: "Submit for review",
  approve: "Approve",
  reject: "Reject",
  publish: "Publish",
};
const starter = `(module
  (memory (export "memory") 1)
  ;; {"allow":true,"claims":{"tier":"gold"}}
  (data (i32.const 1024) "{\\"allow\\":true,\\"claims\\":{\\"tier\\":\\"gold\\"}}")
  (func (export "alloc") (param i32) (result i32) i32.const 4096)
  ;; Returns (pointer << 32) | length of the JSON answer.
  (func (export "run") (param i32 i32) (result i64)
    i64.const 0x0000040000000027))`;
const panel = { border: `1px solid ${identityColors.border}`, borderRadius: 2, bgcolor: identityColors.paper } as const;
const code = { m: 0, p: 1.5, overflowX: "auto", borderRadius: 1, bgcolor: identityColors.background, fontSize: 13 } as const;

function stepsFor(status: Status): Step[] {
  if (status === "draft") return ["submit"];
  if (status === "in_review") return ["approve", "reject"];
  if (status === "approved" || status === "retired") return ["publish"];
  return [];
}

export function CodeActionsConsole({ realm }: { realm: string }) {
  const tx = useText();
  const base = `/realms/${realm}/buyer-api/actions`;
  const [runtime, setRuntime] = useState<Runtime | null>(null);
  const [actions, setActions] = useState<Action[]>([]);
  const [versions, setVersions] = useState<Record<string, Version[]>>({});
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dialog, setDialog] = useState<"create" | "version" | "delete" | null>(null);
  const [selected, setSelected] = useState<Action | null>(null);
  const [name, setName] = useState("");
  const [trigger, setTrigger] = useState<Trigger | "">("");
  const [timeoutMs, setTimeoutMs] = useState("2000");
  const [source, setSource] = useState(starter);
  const [notes, setNotes] = useState("");

  const reload = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError("");
      try {
        const [status, list] = await Promise.all([
          api<Runtime>(`${base}/runtime`, {}, signal),
          api<Action[]>(base, {}, signal),
        ]);
        setRuntime(status);
        setActions(list);
      } catch (cause) {
        if (!signal?.aborted) setError(cause instanceof Error ? cause.message : "Could not load code actions.");
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [base],
  );

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- start the async API read on mount.
    void reload(controller.signal);
    return () => controller.abort();
  }, [reload]);

  const freeTriggers = useMemo(() => triggers.filter((t) => !actions.some((a) => a.trigger === t)), [actions]);

  const loadVersions = async (action: Action) => {
    const rows = await api<Version[]>(`${base}/${action.id}/versions`);
    setVersions((current) => ({ ...current, [action.id]: rows }));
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
      setError(cause instanceof Error ? cause.message : "The change could not be completed.");
      return false;
    } finally {
      setWorking(false);
    }
  };
  const closeDialog = () => {
    if (working) return;
    setDialog(null);
    setSelected(null);
    setTrigger("");
    setError("");
  };
  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const ms = Number(timeoutMs);
    if (!name.trim() || !trigger || !Number.isInteger(ms) || ms < 100 || ms > 10000) {
      setError("Enter a name, choose a trigger, and use a timeout between 100 and 10000 milliseconds.");
      return;
    }
    const ok = await mutate(
      () => api(base, { method: "POST", body: JSON.stringify({ name: name.trim(), trigger, timeout_ms: ms }) }),
      "Code action created. Add a version to start the review.",
    );
    if (ok) closeDialog();
  };
  const addVersion = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selected) return;
    const action = selected;
    const ok = await mutate(async () => {
      await api(`${base}/${action.id}/versions`, {
        method: "POST",
        body: JSON.stringify({ source, notes: notes.trim() || null }),
      });
      await loadVersions(action);
    }, "Draft version saved. Submit it for review when ready.");
    if (ok) closeDialog();
  };
  const runStep = async (action: Action, version: Version, step: Step) => {
    await mutate(async () => {
      await api(`${base}/${action.id}/versions/${version.id}/${step}`, { method: "POST", body: "{}" });
      await loadVersions(action);
    }, `Version ${version.version}: ${tx(stepLabels[step]).toLowerCase()} done.`);
  };
  const setEnabled = async (action: Action, enabled: boolean) => {
    await mutate(
      () => api(`${base}/${action.id}`, { method: "PATCH", body: JSON.stringify({ enabled }) }),
      enabled ? "Code action enabled." : "Code action disabled. It no longer runs.",
    );
  };
  const remove = async () => {
    if (!selected) return;
    const action = selected;
    const ok = await mutate(() => api(`${base}/${action.id}`, { method: "DELETE" }), "Code action deleted.");
    if (ok) closeDialog();
  };
  const toggleVersions = async (action: Action) => {
    if (versions[action.id]) {
      setVersions((current) => {
        const next = { ...current };
        delete next[action.id];
        return next;
      });
      return;
    }
    try {
      await loadVersions(action);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load versions.");
    }
  };

  return (
    <Box sx={{ display: "grid", gap: 2.5 }}>
      <Paper component="section" sx={{ ...panel, p: { xs: 2.5, sm: 3 } }}>
        <Box sx={{ display: "flex", alignItems: { sm: "center" }, justifyContent: "space-between", gap: 2, flexWrap: "wrap" }}>
          <Box sx={{ minWidth: 0, flex: "1 1 380px" }}>
            <Typography component="h2" variant="h6">{tx("Code actions")}</Typography>
            <Typography sx={{ mt: 0.75, color: identityColors.muted }}>
              {tx("Run reviewed WebAssembly on a blocking trigger. Each change is a new version that another administrator must approve before it can be published. Code runs in an isolated process with no network, files, clock, or secrets.")}
            </Typography>
          </Box>
          <Button
            onClick={() => {
              setName("");
              setTrigger(freeTriggers[0] ?? "");
              setTimeoutMs("2000");
              setError("");
              setNotice("");
              setDialog("create");
            }}
            disabled={loading || freeTriggers.length === 0}
          >
            {tx("New code action")}
          </Button>
        </Box>
      </Paper>

      {runtime && !runtime.available ? (
        <Alert severity="warning" role="alert">
          {tx("The isolated code runtime is unavailable, so versions can be drafted and reviewed but not published. Any published action denies its trigger until it is disabled.")}
          {runtime.reason ? ` (${runtime.reason})` : ""}
        </Alert>
      ) : null}
      {runtime?.available ? (
        <Alert severity="info">{tx("Isolated runtime active")}: {runtime.isolation.join(", ")}</Alert>
      ) : null}
      {error && !dialog ? <Alert severity="error" role="alert">{tx(error)}</Alert> : null}
      {notice ? <Alert severity="success" role="status">{notice}</Alert> : null}
      {loading ? <Box role="status" sx={{ display: "flex", justifyContent: "center", py: 5 }}><CircularProgress size={28} /></Box> : null}
      {!loading && actions.length === 0 ? (
        <Paper component="section" sx={{ ...panel, p: 4, textAlign: "center" }}>
          <Typography component="h3" sx={{ fontWeight: 650 }}>{tx("No code actions yet")}</Typography>
          <Typography sx={{ mt: 0.75, color: identityColors.muted }}>{tx("Create one per blocking trigger, then add a version for review.")}</Typography>
        </Paper>
      ) : null}

      {actions.map((action) => (
        <Paper component="article" key={action.id} aria-label={action.name} sx={{ ...panel, p: { xs: 2, sm: 2.5 } }}>
          <Box sx={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 2, flexWrap: "wrap" }}>
            <Box sx={{ minWidth: 0, flex: "1 1 280px" }}>
              <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                <Typography component="h3" sx={{ fontWeight: 700 }}>{action.name}</Typography>
                <Chip size="small" variant="outlined" label={tx(triggerLabels[action.trigger])} />
                <Chip size="small" variant="outlined" color={action.enabled ? "success" : "default"} label={tx(action.enabled ? "Enabled" : "Disabled")} />
                <Chip size="small" variant="outlined" label={action.active_version ? `${tx("Live version")} ${action.active_version}` : tx("Not published")} />
              </Box>
              <Typography variant="body2" sx={{ mt: 0.75, color: identityColors.warning }}>
                {tx("Blocking: a denial, error, timeout, or unavailable runtime denies the request.")}
              </Typography>
            </Box>
            <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, flexWrap: "wrap" }}>
              <Switch
                checked={action.enabled}
                onChange={(_, checked) => void setEnabled(action, checked)}
                slotProps={{ input: { "aria-label": `${action.enabled ? "Disable" : "Enable"} ${action.name}` } }}
              />
              <Button onClick={() => { setSelected(action); setSource(starter); setNotes(""); setError(""); setDialog("version"); }}>{tx("New version")}</Button>
              <Button onClick={() => void toggleVersions(action)}>{tx(versions[action.id] ? "Hide versions" : "Versions")}</Button>
              <Button color="error" onClick={() => { setSelected(action); setError(""); setDialog("delete"); }}>{tx("Delete")}</Button>
            </Box>
          </Box>
          {versions[action.id] ? (
            <Box sx={{ mt: 2, display: "grid", gap: 1.5 }}>
              {versions[action.id].length === 0 ? <Typography color="text.secondary">{tx("No versions yet.")}</Typography> : null}
              {versions[action.id].map((version) => (
                <Box key={version.id} component="section" aria-label={`Version ${version.version}`} sx={{ border: `1px solid ${identityColors.border}`, borderRadius: 1.5, p: 1.5 }}>
                  <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                    <Typography sx={{ fontWeight: 650 }}>{tx("Version")} {version.version}</Typography>
                    <Chip size="small" label={tx(statusLabels[version.status])} color={version.status === "published" ? "success" : version.status === "rejected" ? "error" : "default"} />
                    <Typography variant="body2" sx={{ color: identityColors.muted }}>
                      SHA-256 {version.module_sha256.slice(0, 12)}… · {version.module_bytes} B · {version.created_at}
                    </Typography>
                    <Box sx={{ flex: 1 }} />
                    {stepsFor(version.status).map((step) => (
                      <Button key={step} size="small" color={step === "reject" ? "error" : "primary"} disabled={working || (step === "publish" && !runtime?.available)} onClick={() => void runStep(action, version, step)}>
                        {tx(step === "publish" && version.status === "retired" ? "Roll back to this version" : stepLabels[step])}
                      </Button>
                    ))}
                  </Box>
                  {version.notes ? <Typography variant="body2" sx={{ mt: 0.75 }}>{tx("Notes")}: {version.notes}</Typography> : null}
                  {version.review_note ? <Typography variant="body2" sx={{ mt: 0.5 }}>{tx("Review")}: {version.review_note}</Typography> : null}
                  <Box component="details" sx={{ mt: 1 }}>
                    <Box component="summary" sx={{ cursor: "pointer" }}>{tx("Source")}</Box>
                    <Box component="pre" sx={{ ...code, mt: 1 }}>{version.source}</Box>
                  </Box>
                </Box>
              ))}
            </Box>
          ) : null}
        </Paper>
      ))}

      <Paper component="section" sx={{ ...panel, p: { xs: 2.5, sm: 3 } }}>
        <Typography component="h2" variant="h6">{tx("Execution contract")}</Typography>
        <Typography sx={{ mt: 1, color: identityColors.muted }}>
          {tx("Write WebAssembly text. The module may not import anything. It exports memory, alloc(len) returning a buffer for the JSON input, and run(ptr, len) returning (pointer << 32) | length of a JSON answer. Limits: 256 KiB module, 16 MiB memory, 20 million fuel units, 8 KiB answer, and the action's timeout.")}
        </Typography>
        <Box component="pre" sx={{ ...code, mt: 1.5 }}>
          {'input:  {"trigger":"post_login","realm_id":"…","event":{"user":{…},"client":{…},"scope":"…"}}\nanswer: {"allow":true,"claims":{"tier":"gold"}}  or  {"allow":false,"reason":"…"}'}
        </Box>
        <Typography sx={{ mt: 1.5, color: identityColors.muted }}>
          {tx("The action runs before the trigger's webhook. Reserved protocol claims are refused, and a webhook cannot replace a claim the action set.")}
        </Typography>
      </Paper>

      <Dialog open={dialog === "create"} onClose={closeDialog} fullWidth maxWidth="sm">
        <Box component="form" onSubmit={(event: FormEvent<HTMLFormElement>) => void create(event)}>
          <DialogTitle>{tx("New code action")}</DialogTitle>
          <DialogContent sx={{ display: "grid", gap: 2, pt: "8px !important" }}>
            <TextField label={tx("Name")} value={name} onChange={(event) => setName(event.target.value)} required autoFocus />
            <FormControl fullWidth required>
              <InputLabel id="code-action-trigger-label">{tx("Trigger")}</InputLabel>
              <Select labelId="code-action-trigger-label" label={tx("Trigger")} value={trigger} onChange={(event) => setTrigger(event.target.value as Trigger)}>
                {freeTriggers.map((item) => <MenuItem key={item} value={item}>{tx(triggerLabels[item])}</MenuItem>)}
              </Select>
            </FormControl>
            <TextField label={tx("Timeout (milliseconds)")} type="number" value={timeoutMs} onChange={(event) => setTimeoutMs(event.target.value)} slotProps={{ htmlInput: { min: 100, max: 10000, step: 100 } }} required />
            {error ? <Alert severity="error" role="alert">{tx(error)}</Alert> : null}
          </DialogContent>
          <DialogActions>
            <Button onClick={closeDialog} disabled={working}>{tx("Cancel")}</Button>
            <Button type="submit" disabled={working}>{working ? tx("Saving…") : tx("Create")}</Button>
          </DialogActions>
        </Box>
      </Dialog>

      <Dialog open={dialog === "version"} onClose={closeDialog} fullWidth maxWidth="md">
        <Box component="form" onSubmit={(event: FormEvent<HTMLFormElement>) => void addVersion(event)}>
          <DialogTitle>{tx("New version")}</DialogTitle>
          <DialogContent sx={{ display: "grid", gap: 2, pt: "8px !important" }}>
            <DialogContentText>{tx("The source is compiled and checked now. It does not run until another administrator approves it and it is published.")}</DialogContentText>
            <TextField
              label={tx("WebAssembly text")}
              value={source}
              onChange={(event) => setSource(event.target.value)}
              multiline
              minRows={12}
              required
              slotProps={{ htmlInput: { spellCheck: false, style: { fontFamily: "monospace", fontSize: 13 } } }}
            />
            <TextField label={tx("Notes for reviewers")} value={notes} onChange={(event) => setNotes(event.target.value)} multiline minRows={2} />
            {error ? <Alert severity="error" role="alert">{tx(error)}</Alert> : null}
          </DialogContent>
          <DialogActions>
            <Button onClick={closeDialog} disabled={working}>{tx("Cancel")}</Button>
            <Button type="submit" disabled={working}>{working ? tx("Saving…") : tx("Save draft")}</Button>
          </DialogActions>
        </Box>
      </Dialog>

      <Dialog open={dialog === "delete"} onClose={closeDialog} fullWidth maxWidth="xs">
        <DialogTitle>{tx("Delete code action?")}</DialogTitle>
        <DialogContent>
          <DialogContentText>{tx("This deletes every version and stops the action. Audit records remain available.")}</DialogContentText>
          {error ? <Alert severity="error" role="alert" sx={{ mt: 2 }}>{tx(error)}</Alert> : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={closeDialog} disabled={working}>{tx("Cancel")}</Button>
          <Button color="error" onClick={() => void remove()} disabled={working}>{working ? tx("Deleting…") : tx("Delete action")}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
