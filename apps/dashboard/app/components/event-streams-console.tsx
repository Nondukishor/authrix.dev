"use client";

import { api } from "@/lib/buyer-api";
import { useText } from "@identity/i18n/text";
import { identityColors } from "@identity/ui/tokens";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControl,
  FormControlLabel,
  FormGroup,
  FormLabel,
  Paper,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import { type FormEvent, useCallback, useEffect, useState } from "react";

export type StreamCategory =
  | "authentication"
  | "user_lifecycle"
  | "security"
  | "management";

type EventStream = {
  id: string;
  name: string;
  url: string;
  categories: StreamCategory[];
  timeout_ms: number;
  enabled: boolean;
  paused: boolean;
  paused_reason: "manual" | "failures" | null;
  created_at: string;
  updated_at: string;
};

type StreamWithSecret = {
  stream: EventStream;
  secret: string;
};

type StreamDeliveryLog = {
  recorded_at: string;
  category: string | null;
  event_type: string | null;
  outcome: string | null;
  http_status: number | null;
  duration_ms: number | null;
};

type QueuedStreamDelivery = {
  id: string;
  category: string;
  event_type: string;
  status: "pending" | "delivered" | "dead";
  attempts: number;
  next_attempt_at: string | null;
  last_outcome: string | null;
  last_http_status: number | null;
  created_at: string;
  delivered_at: string | null;
};

const categoryOptions: {
  id: StreamCategory;
  label: string;
  detail: string;
}[] = [
  {
    id: "authentication",
    label: "Authentication & sessions",
    detail: "Sign-ins, MFA challenges, OAuth/OIDC grants, passwordless, and session revocations.",
  },
  {
    id: "user_lifecycle",
    label: "User lifecycle",
    detail: "user.created, user.updated, user.deleted, invitations, email verification, and password changes.",
  },
  {
    id: "security",
    label: "Security & policy",
    detail: "Breached-password checks, account lockouts, signing-key rotations, and delivery pauses.",
  },
  {
    id: "management",
    label: "Workspace management",
    detail: "Organization, role, application, connection, branding, and extensibility configuration changes.",
  },
];

const categoryLabels: Record<StreamCategory, string> = {
  authentication: "Authentication & sessions",
  user_lifecycle: "User lifecycle",
  security: "Security & policy",
  management: "Workspace management",
};

const panel = {
  border: `1px solid ${identityColors.border}`,
  borderRadius: 2,
  bgcolor: identityColors.paper,
} as const;

function validHttpsEndpoint(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return (
      parsed.protocol === "https:" &&
      Boolean(parsed.hostname) &&
      !parsed.username &&
      !parsed.password &&
      !parsed.hash
    );
  } catch {
    return false;
  }
}

export function EventStreamsConsole({ realm }: { realm: string }) {
  const tx = useText();
  const [streams, setStreams] = useState<EventStream[]>([]);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dialog, setDialog] = useState<"create" | "edit" | "delete" | "rotate" | null>(null);
  const [selected, setSelected] = useState<EventStream | null>(null);
  const [oneTimeSecret, setOneTimeSecret] = useState("");
  const [secretCopied, setSecretCopied] = useState(false);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [timeoutMs, setTimeoutMs] = useState("2000");
  const [categories, setCategories] = useState<StreamCategory[]>([
    "authentication",
    "user_lifecycle",
  ]);
  const [deliveries, setDeliveries] = useState<Record<string, StreamDeliveryLog[]>>({});
  const [queues, setQueues] = useState<Record<string, QueuedStreamDelivery[]>>({});
  const [deliveryLoading, setDeliveryLoading] = useState<string | null>(null);
  const base = `/realms/${realm}/buyer-api/streams`;

  const reload = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError("");
      try {
        setStreams(await api<EventStream[]>(base, {}, signal));
      } catch (cause) {
        setError(
          cause instanceof Error ? cause.message : "Could not load event streams.",
        );
      } finally {
        setLoading(false);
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
    setSelected(null);
    setName("");
    setUrl("");
    setTimeoutMs("2000");
    setCategories(["authentication", "user_lifecycle"]);
    setDialog("create");
  };

  const openEdit = (stream: EventStream) => {
    setSelected(stream);
    setName(stream.name);
    setUrl(stream.url);
    setTimeoutMs(String(stream.timeout_ms));
    setCategories(stream.categories);
    setError("");
    setDialog("edit");
  };

  const toggleCategory = (category: StreamCategory, checked: boolean) => {
    setCategories((current) =>
      checked
        ? current.includes(category)
          ? current
          : [...current, category]
        : current.filter((item) => item !== category),
    );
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
      setError(
        cause instanceof Error
          ? cause.message
          : "The event stream action could not be completed.",
      );
      return false;
    } finally {
      setWorking(false);
    }
  };

  const loadHistoryAndQueue = async (streamId: string) => {
    const [historyRows, queueRows] = await Promise.all([
      api<StreamDeliveryLog[]>(`${base}/${streamId}/deliveries`),
      api<QueuedStreamDelivery[]>(`${base}/${streamId}/queue`),
    ]);
    setDeliveries((current) => ({ ...current, [streamId]: historyRows }));
    setQueues((current) => ({ ...current, [streamId]: queueRows }));
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedName = name.trim();
    const trimmedUrl = url.trim();
    const numericTimeout = Number(timeoutMs);
    if (!trimmedName || trimmedName.length > 100) {
      setError("Enter a stream name between 1 and 100 characters.");
      return;
    }
    if (!validHttpsEndpoint(trimmedUrl)) {
      setError(
        "Use a public HTTPS endpoint and a timeout between 100 and 5000 milliseconds.",
      );
      return;
    }
    if (
      !Number.isInteger(numericTimeout) ||
      numericTimeout < 100 ||
      numericTimeout > 5000
    ) {
      setError(
        "Use a public HTTPS endpoint and a timeout between 100 and 5000 milliseconds.",
      );
      return;
    }
    if (categories.length === 0) {
      setError("Select at least one event category to stream.");
      return;
    }
    if (dialog === "create") {
      const ok = await mutate(
        async () => {
          const created = await api<StreamWithSecret>(base, {
            method: "POST",
            body: JSON.stringify({
              name: trimmedName,
              url: trimmedUrl,
              categories,
              timeout_ms: numericTimeout,
            }),
          });
          setOneTimeSecret(created.secret);
          setDialog("rotate");
        },
        "Event stream created.",
      );
      if (ok) setSelected(null);
    } else if (dialog === "edit" && selected) {
      const ok = await mutate(
        () =>
          api(`${base}/${selected.id}`, {
            method: "PATCH",
            body: JSON.stringify({
              name: trimmedName,
              url: trimmedUrl,
              categories,
              timeout_ms: numericTimeout,
            }),
          }),
        "Event stream settings saved.",
      );
      if (ok) closeDialog();
    }
  };

  const setEnabled = async (stream: EventStream, enabled: boolean) => {
    await mutate(
      () =>
        api(`${base}/${stream.id}`, {
          method: "PATCH",
          body: JSON.stringify({ enabled }),
        }),
      enabled ? "Event stream enabled." : "Event stream disabled.",
    );
  };

  const setPaused = async (stream: EventStream, paused: boolean) => {
    await mutate(
      () =>
        api(`${base}/${stream.id}`, {
          method: "PATCH",
          body: JSON.stringify({ paused }),
        }),
      paused
        ? "Stream deliveries paused. New events queue until you resume."
        : "Stream deliveries resumed.",
    );
  };

  const sendTest = async (stream: EventStream) => {
    await mutate(
      async () => {
        await api(`${base}/${stream.id}/test`, { method: "POST", body: "{}" });
        if (Object.hasOwn(deliveries, stream.id)) {
          await loadHistoryAndQueue(stream.id);
        }
      },
      stream.paused
        ? "Test event queued. Resume the stream to deliver it."
        : "Test event queued for delivery.",
    );
  };

  const retry = async (stream: EventStream, item: QueuedStreamDelivery) => {
    await mutate(
      async () => {
        await api(`${base}/${stream.id}/queue/${item.id}/retry`, {
          method: "POST",
          body: "{}",
        });
        await loadHistoryAndQueue(stream.id);
      },
      stream.paused
        ? "Delivery requeued. Resume the stream to send it."
        : "Delivery requeued.",
    );
  };

  const remove = async () => {
    if (!selected) return;
    const ok = await mutate(
      () => api(`${base}/${selected.id}`, { method: "DELETE" }),
      "Event stream deleted.",
    );
    if (ok) closeDialog();
  };

  const rotate = async () => {
    if (!selected) return;
    await mutate(
      async () => {
        const rotated = await api<StreamWithSecret>(
          `${base}/${selected.id}/rotate-secret`,
          { method: "POST" },
        );
        setOneTimeSecret(rotated.secret);
        setDialog("rotate");
      },
      "Signing secret rotated. Save the new secret now.",
    );
  };

  const toggleDeliveries = async (stream: EventStream) => {
    if (Object.hasOwn(deliveries, stream.id)) {
      setDeliveries((current) => {
        const next = { ...current };
        delete next[stream.id];
        return next;
      });
      setQueues((current) => {
        const next = { ...current };
        delete next[stream.id];
        return next;
      });
      return;
    }
    setDeliveryLoading(stream.id);
    setError("");
    try {
      await loadHistoryAndQueue(stream.id);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not load stream delivery history.",
      );
    } finally {
      setDeliveryLoading(null);
    }
  };

  return (
    <Box sx={{ display: "grid", gap: 2.5 }}>
      <Paper component="section" sx={{ ...panel, p: { xs: 2.5, sm: 3 } }}>
        <Box
          sx={{
            display: "flex",
            alignItems: { sm: "center" },
            justifyContent: "space-between",
            gap: 2,
            flexWrap: "wrap",
          }}
        >
          <Box sx={{ minWidth: 0, flex: "1 1 380px" }}>
            <Typography component="h2" variant="h6">
              {tx("Event streams & log sinks")}
            </Typography>
            <Typography sx={{ mt: 0.75, color: identityColors.muted }}>
              {tx(
                "Stream authentication logs, security signals, and user lifecycle events to external HTTPS webhook sinks. Payloads are HMAC-signed, redacted of secrets and tokens, and retried with bounded exponential backoff.",
              )}
            </Typography>
          </Box>
          <Button onClick={openCreate} disabled={loading}>
            {tx("Add event stream")}
          </Button>
        </Box>
      </Paper>

      {error ? (
        <Alert severity="error" role="alert">
          {tx(error)}
        </Alert>
      ) : null}
      {notice ? (
        <Alert severity="success" role="status">
          {tx(notice)}
        </Alert>
      ) : null}
      {loading ? (
        <Box
          role="status"
          sx={{ display: "flex", justifyContent: "center", py: 5 }}
        >
          <CircularProgress size={28} />
        </Box>
      ) : null}
      {!loading && streams.length === 0 ? (
        <Paper
          component="section"
          sx={{ ...panel, p: 4, textAlign: "center" }}
        >
          <Typography component="h3" sx={{ fontWeight: 650 }}>
            {tx("No event streams configured")}
          </Typography>
          <Typography sx={{ mt: 0.75, color: identityColors.muted }}>
            {tx(
              "Add an HTTPS webhook sink to export redacted audit logs and user lifecycle events from this environment.",
            )}
          </Typography>
          <Button sx={{ mt: 2 }} onClick={openCreate}>
            {tx("Add first event stream")}
          </Button>
        </Paper>
      ) : null}

      {streams.map((stream) => (
        <Paper
          component="article"
          key={stream.id}
          aria-label={stream.name}
          sx={{ ...panel, p: { xs: 2, sm: 2.5 } }}
        >
          <Box
            sx={{
              display: "flex",
              alignItems: "flex-start",
              justifyContent: "space-between",
              gap: 2,
              flexWrap: "wrap",
            }}
          >
            <Box sx={{ minWidth: 0, flex: "1 1 280px" }}>
              <Box
                sx={{
                  display: "flex",
                  alignItems: "center",
                  gap: 1,
                  flexWrap: "wrap",
                }}
              >
                <Typography component="h3" sx={{ fontWeight: 700 }}>
                  {stream.name}
                </Typography>
                <Chip
                  label={stream.enabled ? tx("Enabled") : tx("Disabled")}
                  size="small"
                  color={stream.enabled ? "success" : "default"}
                  variant="outlined"
                />
                {stream.paused ? (
                  <Chip
                    label={tx(
                      stream.paused_reason === "failures"
                        ? "Paused after failures"
                        : "Paused",
                    )}
                    size="small"
                    color="warning"
                    variant="outlined"
                  />
                ) : null}
              </Box>
              <Typography
                sx={{
                  mt: 0.75,
                  overflowWrap: "anywhere",
                  color: identityColors.muted,
                }}
              >
                {stream.url}
              </Typography>
              <Box
                sx={{
                  mt: 1,
                  display: "flex",
                  alignItems: "center",
                  gap: 0.75,
                  flexWrap: "wrap",
                }}
              >
                {stream.categories.map((category) => (
                  <Chip
                    key={category}
                    label={tx(categoryLabels[category] ?? category)}
                    size="small"
                    variant="outlined"
                  />
                ))}
              </Box>
              <Typography
                variant="body2"
                sx={{ mt: 0.75, color: identityColors.muted }}
              >
                {tx("Timeout")}: {stream.timeout_ms} ms ·{" "}
                {tx(
                  "Up to 6 attempts with exponential backoff; dead letters pause delivery automatically.",
                )}
              </Typography>
            </Box>
            <Box
              sx={{
                display: "flex",
                alignItems: "center",
                gap: 0.5,
                flexWrap: "wrap",
              }}
            >
              <Switch
                checked={stream.enabled}
                onChange={(_, checked) => void setEnabled(stream, checked)}
                slotProps={{
                  input: {
                    "aria-label": `${stream.enabled ? "Disable" : "Enable"} ${stream.name}`,
                  },
                }}
              />
              <Button
                onClick={() => void setPaused(stream, !stream.paused)}
                disabled={working}
              >
                {tx(stream.paused ? "Resume deliveries" : "Pause deliveries")}
              </Button>
              <Button
                onClick={() => void sendTest(stream)}
                disabled={working || !stream.enabled}
              >
                {tx("Send test event")}
              </Button>
              <Button onClick={() => openEdit(stream)}>{tx("Edit")}</Button>
              <Button
                onClick={() => {
                  setSelected(stream);
                  setError("");
                  setOneTimeSecret("");
                  setDialog("rotate");
                }}
              >
                {tx("Rotate secret")}
              </Button>
              <Button
                onClick={() => void toggleDeliveries(stream)}
                disabled={deliveryLoading === stream.id}
              >
                {deliveryLoading === stream.id
                  ? tx("Loading…")
                  : Object.hasOwn(deliveries, stream.id)
                    ? tx("Hide deliveries")
                    : tx("Delivery history")}
              </Button>
              <Button
                color="error"
                onClick={() => {
                  setSelected(stream);
                  setError("");
                  setDialog("delete");
                }}
              >
                {tx("Delete")}
              </Button>
            </Box>
          </Box>

          {Object.hasOwn(deliveries, stream.id) ? (
            <Box sx={{ mt: 2, overflowX: "auto" }}>
              <Typography component="h4" sx={{ mb: 1, fontWeight: 650 }}>
                {tx("Recent deliveries")}
              </Typography>
              {deliveries[stream.id].length ? (
                <Table size="small" aria-label={tx("Stream delivery history")}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{tx("Time (UTC)")}</TableCell>
                      <TableCell>{tx("Category")}</TableCell>
                      <TableCell>{tx("Event")}</TableCell>
                      <TableCell>{tx("Result")}</TableCell>
                      <TableCell>{tx("HTTP status")}</TableCell>
                      <TableCell>{tx("Duration")}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {deliveries[stream.id].map((delivery, index) => (
                      <TableRow key={`${delivery.recorded_at}-${index}`}>
                        <TableCell>{delivery.recorded_at}</TableCell>
                        <TableCell>{delivery.category ?? "—"}</TableCell>
                        <TableCell>{delivery.event_type ?? "—"}</TableCell>
                        <TableCell>
                          {delivery.outcome ?? tx("Unknown")}
                        </TableCell>
                        <TableCell>{delivery.http_status ?? "—"}</TableCell>
                        <TableCell>
                          {delivery.duration_ms === null
                            ? "—"
                            : `${delivery.duration_ms} ms`}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <Typography color="text.secondary">
                  {tx("No deliveries recorded yet.")}
                </Typography>
              )}

              {queues[stream.id] ? (
                <>
                  <Typography
                    component="h4"
                    sx={{ mt: 2, mb: 1, fontWeight: 650 }}
                  >
                    {tx("Delivery queue")}
                  </Typography>
                  {queues[stream.id].length ? (
                    <Table size="small" aria-label={tx("Stream delivery queue")}>
                      <TableHead>
                        <TableRow>
                          <TableCell>{tx("Event time (UTC)")}</TableCell>
                          <TableCell>{tx("Category")}</TableCell>
                          <TableCell>{tx("Event")}</TableCell>
                          <TableCell>{tx("State")}</TableCell>
                          <TableCell>{tx("Attempts")}</TableCell>
                          <TableCell>{tx("Last result")}</TableCell>
                          <TableCell>{tx("Next attempt (UTC)")}</TableCell>
                          <TableCell />
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {queues[stream.id].map((item) => (
                          <TableRow key={item.id}>
                            <TableCell>{item.created_at}</TableCell>
                            <TableCell>{item.category}</TableCell>
                            <TableCell>{item.event_type}</TableCell>
                            <TableCell>
                              {tx(
                                item.status === "dead"
                                  ? "Dead letter"
                                  : item.status === "pending"
                                    ? "Pending"
                                    : "Delivered",
                              )}
                            </TableCell>
                            <TableCell>{item.attempts}</TableCell>
                            <TableCell>
                              {item.last_outcome ?? "—"}
                              {item.last_http_status
                                ? ` (${item.last_http_status})`
                                : ""}
                            </TableCell>
                            <TableCell>{item.next_attempt_at ?? "—"}</TableCell>
                            <TableCell>
                              {item.status === "dead" ? (
                                <Button
                                  size="small"
                                  onClick={() => void retry(stream, item)}
                                  disabled={working}
                                >
                                  {tx("Retry")}
                                </Button>
                              ) : null}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  ) : (
                    <Typography color="text.secondary">
                      {tx("No queued events.")}
                    </Typography>
                  )}
                </>
              ) : null}
            </Box>
          ) : null}
        </Paper>
      ))}

      <Paper component="section" sx={{ ...panel, p: { xs: 2.5, sm: 3 } }}>
        <Typography component="h2" variant="h6">
          {tx("Stream receiver contract & redaction policy")}
        </Typography>
        <Typography sx={{ mt: 1, color: identityColors.muted }}>
          {tx(
            "Verify Identity-Signature using HMAC-SHA256 over the unix timestamp, a period, and the exact raw request body. Reject timestamps outside a five-minute window and deduplicate on Identity-Delivery-Id across retries.",
          )}
        </Typography>
        <Box
          component="pre"
          sx={{
            mt: 1.5,
            mb: 0,
            p: 1.5,
            overflowX: "auto",
            borderRadius: 1,
            bgcolor: identityColors.background,
            fontSize: 13,
          }}
        >
          {
            "Identity-Signature: t=<unix-seconds>,v1=<hex-hmac>\nIdentity-Stream-Id: <stream-id>\nIdentity-Delivery-Id: <unique-delivery-id>\nIdentity-Delivery-Attempt: <1-6>"
          }
        </Box>
        <Typography sx={{ mt: 1.5, color: identityColors.muted }}>
          {tx(
            "Sensitive fields (passwords, hashes, secrets, tokens, authorization headers, cookies, OTP/recovery codes, and private keys) are automatically scrubbed to [REDACTED] before storage and signing.",
          )}
        </Typography>
        <Box
          component="pre"
          sx={{
            mt: 1.5,
            mb: 0,
            p: 1.5,
            overflowX: "auto",
            borderRadius: 1,
            bgcolor: identityColors.background,
            fontSize: 13,
          }}
        >
          {
            '{"id":"<delivery-id>","stream_id":"<stream-id>","category":"user_lifecycle","event_type":"user.created","data":{"user":{"id":"...","username":"alice","enabled":true}}}'
          }
        </Box>
      </Paper>

      <Dialog
        open={dialog === "create" || dialog === "edit"}
        onClose={closeDialog}
        fullWidth
        maxWidth="sm"
      >
        <Box
          component="form"
          onSubmit={(event: FormEvent<HTMLFormElement>) => void save(event)}
        >
          <DialogTitle>
            {tx(dialog === "create" ? "Add event stream" : "Edit event stream")}
          </DialogTitle>
          <DialogContent
            sx={{ display: "grid", gap: 2, pt: "8px !important" }}
          >
            <DialogContentText>
              {tx(
                "Use a public HTTPS destination. Private, loopback, and link-local addresses are rejected by the SSRF guard.",
              )}
            </DialogContentText>
            <TextField
              label={tx("Stream name")}
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
              fullWidth
              autoFocus
            />
            <TextField
              label={tx("HTTPS endpoint URL")}
              type="url"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              required
              fullWidth
            />
            <TextField
              label={tx("Timeout (milliseconds)")}
              type="number"
              value={timeoutMs}
              onChange={(event) => setTimeoutMs(event.target.value)}
              slotProps={{ htmlInput: { min: 100, max: 5000, step: 100 } }}
              required
            />
            <FormControl component="fieldset" variant="standard">
              <FormLabel component="legend">
                {tx("Event categories")}
              </FormLabel>
              <FormGroup sx={{ mt: 0.5 }}>
                {categoryOptions.map((option) => (
                  <Box key={option.id} sx={{ py: 0.25 }}>
                    <FormControlLabel
                      control={
                        <Checkbox
                          checked={categories.includes(option.id)}
                          onChange={(_, checked) =>
                            toggleCategory(option.id, checked)
                          }
                        />
                      }
                      label={tx(option.label)}
                    />
                    <Typography
                      variant="body2"
                      sx={{ pl: 4, color: identityColors.muted }}
                    >
                      {tx(option.detail)}
                    </Typography>
                  </Box>
                ))}
              </FormGroup>
            </FormControl>
            {error ? (
              <Alert severity="error" role="alert">
                {tx(error)}
              </Alert>
            ) : null}
          </DialogContent>
          <DialogActions>
            <Button onClick={closeDialog} disabled={working}>
              {tx("Cancel")}
            </Button>
            <Button type="submit" disabled={working}>
              {working ? tx("Saving…") : tx("Save")}
            </Button>
          </DialogActions>
        </Box>
      </Dialog>

      <Dialog
        open={dialog === "delete"}
        onClose={closeDialog}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle>{tx("Delete event stream?")}</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {tx(
              "This stops future event deliveries to this sink and removes its queued items. Existing audit records remain available.",
            )}
          </DialogContentText>
          {error ? (
            <Alert severity="error" role="alert" sx={{ mt: 2 }}>
              {tx(error)}
            </Alert>
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={closeDialog} disabled={working}>
            {tx("Cancel")}
          </Button>
          <Button
            color="error"
            onClick={() => void remove()}
            disabled={working}
          >
            {working ? tx("Deleting…") : tx("Delete stream")}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={dialog === "rotate"}
        onClose={closeDialog}
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle>
          {tx(
            oneTimeSecret
              ? "Save your new signing secret"
              : "Rotate signing secret?",
          )}
        </DialogTitle>
        <DialogContent sx={{ display: "grid", gap: 2 }}>
          <DialogContentText>
            {tx(
              oneTimeSecret
                ? "This secret is shown once. Copy and store it securely; it cannot be retrieved later."
                : "The current signing secret will stop working immediately after rotation.",
            )}
          </DialogContentText>
          {oneTimeSecret ? (
            <TextField
              label={tx("Signing secret (shown once)")}
              value={oneTimeSecret}
              fullWidth
              multiline
              minRows={2}
              slotProps={{ input: { readOnly: true } }}
              onFocus={(event) => event.target.select()}
            />
          ) : null}
          {oneTimeSecret ? (
            <Button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(oneTimeSecret);
                  setSecretCopied(true);
                } catch {
                  setError(
                    "Clipboard access failed. Select the secret above and copy it manually.",
                  );
                }
              }}
            >
              {tx(secretCopied ? "Copied" : "Copy signing secret")}
            </Button>
          ) : null}
          {error ? (
            <Alert severity="error" role="alert">
              {tx(error)}
            </Alert>
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={closeDialog}>
            {tx(oneTimeSecret ? "Done" : "Cancel")}
          </Button>
          {!oneTimeSecret ? (
            <Button
              color="warning"
              onClick={() => void rotate()}
              disabled={working}
            >
              {working ? tx("Rotating…") : tx("Rotate secret")}
            </Button>
          ) : null}
        </DialogActions>
      </Dialog>
    </Box>
  );
}
