"use client";

import { api } from "@/lib/buyer-api";
import { useText } from "@identity/i18n/text";
import { identityColors } from "@identity/ui/tokens";
import ArrowForwardRounded from "@mui/icons-material/ArrowForwardRounded";
import HowToRegRounded from "@mui/icons-material/HowToRegRounded";
import KeyRounded from "@mui/icons-material/KeyRounded";
import LoginRounded from "@mui/icons-material/LoginRounded";
import PasswordRounded from "@mui/icons-material/PasswordRounded";
import PersonAddAltRounded from "@mui/icons-material/PersonAddAltRounded";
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
  Paper,
  TextField,
  Typography,
} from "@mui/material";
import Link from "next/link";
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from "react";

type Trigger =
  "pre_registration" | "post_registration" | "post_login" | "post_change_password" | "credentials_exchange";

type Hook = {
  id: string;
  trigger: Trigger;
  url: string;
  timeout_ms: number;
  enabled: boolean;
  created_at: string;
  updated_at: string;
};

type HookWithSecret = { hook: Hook; secret: string };
type Template = {
  trigger: Trigger;
  title: string;
  description: string;
  behavior: string;
  icon: ReactNode;
  blocking: boolean;
};

const templates: Template[] = [
  {
    trigger: "pre_registration",
    title: "Before registration",
    description: "Check an account signup before the identity is created.",
    behavior: "Blocking: an error, denial, or timeout rejects registration.",
    icon: <PersonAddAltRounded />,
    blocking: true,
  },
  {
    trigger: "post_registration",
    title: "After registration",
    description: "Notify your system after a new account is created.",
    behavior: "Notification: delivery runs asynchronously and does not block signup.",
    icon: <HowToRegRounded />,
    blocking: false,
  },
  {
    trigger: "post_login",
    title: "After login",
    description:
      "Apply an external decision before tokens are issued; optionally add reviewed custom claims.",
    behavior: "Blocking: an error, denial, or timeout rejects sign-in.",
    icon: <LoginRounded />,
    blocking: true,
  },
  {
    trigger: "post_change_password",
    title: "After password change",
    description: "Notify your system after a password is changed or reset.",
    behavior: "Notification: delivery runs asynchronously and does not block the password change.",
    icon: <PasswordRounded />,
    blocking: false,
  },
  {
    trigger: "credentials_exchange",
    title: "During token exchange",
    description: "Apply an external decision during RFC 8693 token exchange.",
    behavior: "Blocking: an error, denial, or timeout rejects the exchange.",
    icon: <KeyRounded />,
    blocking: true,
  },
];

const panel = {
  border: `1px solid ${identityColors.border}`,
  borderRadius: 2,
  bgcolor: identityColors.paper,
} as const;

export function ActionsLibrary({
  realm,
  sectionHref,
}: {
  realm: string;
  sectionHref: (target: "actions") => string;
}) {
  const tx = useText();
  const base = `/realms/${realm}/buyer-api/hooks`;
  const [hooks, setHooks] = useState<Hook[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [working, setWorking] = useState(false);
  const [selected, setSelected] = useState<Template | null>(null);
  const [url, setUrl] = useState("");
  const [timeoutMs, setTimeoutMs] = useState("2000");
  const [configureOpen, setConfigureOpen] = useState(false);
  const [oneTimeSecret, setOneTimeSecret] = useState("");
  const [secretOpen, setSecretOpen] = useState(false);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError("");
      try {
        setHooks(await api<Hook[]>(base, {}, signal));
      } catch (cause) {
        if (!signal?.aborted) {
          setError(cause instanceof Error ? cause.message : "Could not load webhook templates.");
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [base],
  );

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- start the async API read on mount.
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const startConfigure = (template: Template) => {
    setSelected(template);
    setUrl("");
    setTimeoutMs("2000");
    setError("");
    setNotice("");
    setConfigureOpen(true);
  };

  const closeConfigure = () => {
    if (working) return;
    setConfigureOpen(false);
    setSelected(null);
    setError("");
  };

  const configure = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selected) return;

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url.trim());
    } catch {
      setError("Enter a valid public HTTPS endpoint URL.");
      return;
    }
    if (parsedUrl.protocol !== "https:" || !parsedUrl.hostname || parsedUrl.username || parsedUrl.password) {
      setError("Enter a valid public HTTPS endpoint URL without embedded credentials.");
      return;
    }
    if (!Number.isInteger(Number(timeoutMs)) || Number(timeoutMs) < 100 || Number(timeoutMs) > 5000) {
      setError("Set a timeout between 100 and 5000 milliseconds.");
      return;
    }

    setWorking(true);
    setError("");
    setNotice("");
    try {
      const created = await api<HookWithSecret>(base, {
        method: "POST",
        body: JSON.stringify({
          trigger: selected.trigger,
          url: parsedUrl.toString(),
          timeout_ms: Number(timeoutMs),
        }),
      });
      setHooks((current) => [...current.filter((hook) => hook.trigger !== selected.trigger), created.hook]);
      setOneTimeSecret(created.secret);
      setConfigureOpen(false);
      setSecretOpen(true);
      setNotice("Webhook template configured.");
      setSelected(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The webhook template could not be configured.");
    } finally {
      setWorking(false);
    }
  };

  const closeSecret = () => {
    setSecretOpen(false);
    setOneTimeSecret("");
  };

  return (
    <Box sx={{ display: "grid", gap: 2.5 }}>
      <Paper
        component="section"
        aria-labelledby="action-library-title"
        sx={{ ...panel, p: { xs: 2.5, sm: 3 } }}
      >
        <Typography id="action-library-title" component="h2" variant="h5" sx={{ fontWeight: 700 }}>
          {tx("Webhook template library")}
        </Typography>
        <Typography sx={{ mt: 1, maxWidth: "56rem", color: identityColors.muted, lineHeight: 1.65 }}>
          {tx(
            "Choose a template to configure one signed webhook for an identity event. Requests use the existing tenant-authorized endpoint, encrypted one-time signing secret, and server-side HTTPS destination checks. Templates do not install or execute buyer-provided code.",
          )}
        </Typography>
        <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1, mt: 2 }}>
          <Chip label={tx("5 webhook templates")} variant="outlined" />
          <Chip label={tx(`${hooks.length} configured`)} variant="outlined" />
          <Button component={Link} href={sectionHref("actions")} endIcon={<ArrowForwardRounded />}>
            {tx("Manage triggers")}
          </Button>
        </Box>
      </Paper>

      {error && !configureOpen ? (
        <Alert
          severity="error"
          role="alert"
          action={
            <Button color="inherit" size="small" onClick={() => void load()}>
              {tx("Retry")}
            </Button>
          }
        >
          {tx(error)}
        </Alert>
      ) : null}
      {notice ? (
        <Alert severity="success" role="status">
          {tx(notice)}
        </Alert>
      ) : null}

      {loading ? (
        <Box role="status" sx={{ display: "flex", justifyContent: "center", py: 5 }}>
          <CircularProgress size={28} />
        </Box>
      ) : error && hooks.length === 0 ? null : (
        <Box
          component="section"
          aria-label={tx("Available webhook templates")}
          sx={{
            display: "grid",
            gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "repeat(2, minmax(0, 1fr))" },
            gap: 2,
          }}
        >
          {templates.map((template) => {
            const hook = hooks.find((item) => item.trigger === template.trigger);
            return (
              <Paper
                component="article"
                key={template.trigger}
                sx={{
                  ...panel,
                  p: { xs: 2.25, sm: 2.75 },
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "flex-start",
                  minWidth: 0,
                }}
              >
                <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1.5, width: "100%" }}>
                  <Box
                    aria-hidden="true"
                    sx={{
                      display: "grid",
                      placeItems: "center",
                      width: 42,
                      height: 42,
                      flexShrink: 0,
                      borderRadius: 1.5,
                      bgcolor: identityColors.primaryLight,
                      color: identityColors.primary,
                      "& .MuiSvgIcon-root": { fontSize: 22 },
                    }}
                  >
                    {template.icon}
                  </Box>
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Typography
                      component="h3"
                      sx={{ fontSize: 16, fontWeight: 700, color: identityColors.ink }}
                    >
                      {tx(template.title)}
                    </Typography>
                    <Typography sx={{ mt: 0.5, fontSize: 14, lineHeight: 1.6, color: identityColors.muted }}>
                      {tx(template.description)}
                    </Typography>
                  </Box>
                  <Chip
                    label={tx(hook ? (hook.enabled ? "Configured" : "Disabled") : "Available")}
                    size="small"
                    color={hook ? (hook.enabled ? "success" : "default") : "primary"}
                    variant="outlined"
                  />
                </Box>
                <Typography
                  sx={{
                    mt: 2,
                    pl: 1.5,
                    borderLeft: `3px solid ${template.blocking ? identityColors.warning : identityColors.primary}`,
                    fontSize: 13.5,
                    lineHeight: 1.55,
                    color: identityColors.muted,
                  }}
                >
                  {tx(template.behavior)}
                </Typography>
                <Box sx={{ mt: "auto", pt: 2 }}>
                  {hook ? (
                    <Button component={Link} href={sectionHref("actions")} endIcon={<ArrowForwardRounded />}>
                      {tx("Manage trigger")}
                    </Button>
                  ) : (
                    <Button variant="contained" onClick={() => startConfigure(template)} disabled={working}>
                      {tx("Configure template")}
                    </Button>
                  )}
                </Box>
              </Paper>
            );
          })}
        </Box>
      )}

      <Paper component="section" sx={{ ...panel, p: { xs: 2.5, sm: 3 } }}>
        <Typography component="h2" variant="h6">
          {tx("How signed webhooks work")}
        </Typography>
        <Typography sx={{ mt: 0.75, color: identityColors.muted, lineHeight: 1.65 }}>
          {tx(
            "Every delivery includes an HMAC-SHA256 signature and unique delivery ID. Verify the signature against the exact raw request body, reject timestamps outside the five-minute replay window, and deduplicate delivery IDs. Blocking templates fail closed if the receiver denies, errors, or times out.",
          )}
        </Typography>
        <Button component={Link} href={sectionHref("actions")} sx={{ mt: 1 }}>
          {tx("View receiver setup and delivery history")}
        </Button>
      </Paper>

      <Dialog open={configureOpen} onClose={closeConfigure} fullWidth maxWidth="sm">
        <Box component="form" onSubmit={(event: FormEvent<HTMLFormElement>) => void configure(event)}>
          <DialogTitle>
            {tx(
              selected ? `Configure ${selected.title.toLowerCase()} webhook` : "Configure webhook template",
            )}
          </DialogTitle>
          <DialogContent sx={{ display: "grid", gap: 2, pt: "8px !important" }}>
            <DialogContentText>
              {tx(
                "The server independently validates the destination and rejects private or unsafe network addresses. The signing secret is shown once after setup.",
              )}
            </DialogContentText>
            {error ? (
              <Alert severity="error" role="alert">
                {tx(error)}
              </Alert>
            ) : null}
            <TextField
              label={tx("HTTPS endpoint URL")}
              type="url"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              required
              fullWidth
              autoComplete="url"
            />
            <TextField
              label={tx("Timeout (milliseconds)")}
              type="number"
              value={timeoutMs}
              onChange={(event) => setTimeoutMs(event.target.value)}
              slotProps={{ htmlInput: { min: 100, max: 5000, step: 100 } }}
              required
              fullWidth
            />
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2.5 }}>
            <Button onClick={closeConfigure} disabled={working}>
              {tx("Cancel")}
            </Button>
            <Button type="submit" variant="contained" disabled={working || !selected}>
              {working ? tx("Saving…") : tx("Create webhook")}
            </Button>
          </DialogActions>
        </Box>
      </Dialog>

      <Dialog open={secretOpen} onClose={closeSecret} fullWidth maxWidth="sm">
        <DialogTitle>{tx("Save your new signing secret")}</DialogTitle>
        <DialogContent sx={{ display: "grid", gap: 2, pt: "8px !important" }}>
          <Alert severity="warning">
            {tx("This secret is shown once. Copy it to your receiver now; it cannot be retrieved later.")}
          </Alert>
          <TextField
            label={tx("Signing secret (shown once)")}
            value={oneTimeSecret}
            fullWidth
            slotProps={{ input: { readOnly: true } }}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button variant="contained" onClick={closeSecret}>
            {tx("Done")}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
