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
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import Link from "next/link";
import { type FormEvent, useCallback, useEffect, useMemo, useState } from "react";

type Category = "all" | "sso" | "siem" | "webhooks" | "forms";

type CatalogItem = {
  id: string;
  name: string;
  vendor: string;
  category: Exclude<Category, "all">;
  license: string;
  permissions: string[];
  summary: string;
  kind: "stream" | "hook" | "form" | "connection_link";
  streamCategories?: string[];
  hookTrigger?: string;
  socialPreset?: string;
};

const CATALOG: CatalogItem[] = [
  {
    id: "siem-security-webhook",
    name: "SIEM Security Event Sink",
    vendor: "Core Identity",
    category: "siem",
    license: "Apache-2.0",
    permissions: ["admin:audit:read"],
    summary:
      "Stream redacted authentication and security audit events to your SIEM over HMAC-SHA256 signed HTTPS webhooks with retry and dead-letter queueing.",
    kind: "stream",
    streamCategories: ["security", "authentication"],
  },
  {
    id: "lifecycle-directory-sync",
    name: "User Lifecycle Sync Sink",
    vendor: "Core Identity",
    category: "siem",
    license: "Apache-2.0",
    permissions: ["admin:audit:read"],
    summary:
      "Push user creation, update, deletion, and workspace management events to downstream HR or billing systems.",
    kind: "stream",
    streamCategories: ["user_lifecycle", "management"],
  },
  {
    id: "post-login-claims-hook",
    name: "Post-Login Claims Enrichment",
    vendor: "Core Identity",
    category: "webhooks",
    license: "Apache-2.0",
    permissions: ["admin:authentication:manage"],
    summary:
      "Call an external HTTPS policy service after authentication to approve sign-in and attach reviewed custom claims (fail-closed).",
    kind: "hook",
    hookTrigger: "post_login",
  },
  {
    id: "pre-registration-gate",
    name: "Pre-Registration Domain & Abuse Gate",
    vendor: "Core Identity",
    category: "webhooks",
    license: "Apache-2.0",
    permissions: ["admin:authentication:manage"],
    summary:
      "Validate self-service signups against your allowlist or fraud service before creating a user account (fail-closed).",
    kind: "hook",
    hookTrigger: "pre_registration",
  },
  {
    id: "onboarding-profile-form",
    name: "Progressive Onboarding Profile Form",
    vendor: "Core Identity",
    category: "forms",
    license: "Apache-2.0",
    permissions: ["admin:authentication:manage"],
    summary:
      "Install a hosted sign-in form collecting Department and Job Title after login before issuing OAuth tokens.",
    kind: "form",
  },
  {
    id: "google-oidc-preset",
    name: "Google Workspace OIDC",
    vendor: "Google",
    category: "sso",
    license: "OIDC 1.0",
    permissions: ["admin:authentication:manage"],
    summary:
      "Verified OIDC social connection preset using pinned discovery, PKCE S256, nonce checks, and explicit account linking.",
    kind: "connection_link",
    socialPreset: "google",
  },
  {
    id: "microsoft-entra-preset",
    name: "Microsoft Entra ID",
    vendor: "Microsoft",
    category: "sso",
    license: "OIDC 1.0",
    permissions: ["admin:authentication:manage"],
    summary:
      "Single-tenant Entra OIDC preset requiring an exact tenant GUID (multi-tenant endpoints refused).",
    kind: "connection_link",
    socialPreset: "microsoft",
  },
  {
    id: "github-oauth-preset",
    name: "GitHub OAuth 2.0",
    vendor: "GitHub",
    category: "sso",
    license: "OAuth 2.0",
    permissions: ["admin:authentication:manage"],
    summary:
      "Pinned GitHub OAuth 2.0 adapter binding permanent numeric account IDs without email auto-linking.",
    kind: "connection_link",
    socialPreset: "github",
  },
];

const panel = {
  border: `1px solid ${identityColors.border}`,
  borderRadius: 2,
  bgcolor: identityColors.paper,
} as const;

export function MarketplaceConsole({
  realm,
  authHref,
  streamsHref,
  actionsHref,
  formsHref,
}: {
  realm: string;
  authHref: string;
  streamsHref: string;
  actionsHref: string;
  formsHref: string;
}) {
  const tx = useText();
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState<Category>("all");
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [oneTimeSecret, setOneTimeSecret] = useState("");

  const [installedStreams, setInstalledStreams] = useState<string[]>([]);
  const [installedHooks, setInstalledHooks] = useState<string[]>([]);
  const [installedForms, setInstalledForms] = useState<string[]>([]);
  const [installedPresets, setInstalledPresets] = useState<string[]>([]);

  const [activeItem, setActiveItem] = useState<CatalogItem | null>(null);
  const [targetUrl, setTargetUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const fetchAll = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const [stRes, hkRes, fmRes, cnRes] = await Promise.allSettled([
          api<Array<{ name: string; categories: string[] }>>(`/realms/${realm}/buyer-api/streams`, {}, signal),
          api<Array<{ trigger: string }>>(`/realms/${realm}/buyer-api/hooks`, {}, signal),
          api<Array<{ name: string }>>(`/realms/${realm}/buyer-api/forms`, {}, signal),
          api<Array<{ preset?: string | null; alias: string }>>(`/realms/${realm}/buyer-api/connections`, {}, signal),
        ]);
        if (signal?.aborted) return;
        if (stRes.status === "fulfilled") {
          setInstalledStreams(stRes.value.map((s) => s.name));
        }
        if (hkRes.status === "fulfilled") {
          setInstalledHooks(hkRes.value.map((h) => h.trigger));
        }
        if (fmRes.status === "fulfilled") {
          setInstalledForms(fmRes.value.map((f) => f.name));
        }
        if (cnRes.status === "fulfilled") {
          setInstalledPresets(
            cnRes.value
              .map((c) => c.preset || c.alias)
              .filter((v): v is string => Boolean(v)),
          );
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [realm],
  );

  const reload = useCallback(async () => {
    setLoading(true);
    await fetchAll();
  }, [fetchAll]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchAll(controller.signal);
    return () => controller.abort();
  }, [fetchAll]);

  const isInstalled = useCallback(
    (item: CatalogItem): boolean => {
      if (item.kind === "stream") return installedStreams.includes(item.id);
      if (item.kind === "hook" && item.hookTrigger) {
        return installedHooks.includes(item.hookTrigger);
      }
      if (item.kind === "form") return installedForms.includes(item.name);
      if (item.kind === "connection_link" && item.socialPreset) {
        return installedPresets.includes(item.socialPreset);
      }
      return false;
    },
    [installedForms, installedHooks, installedPresets, installedStreams],
  );

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return CATALOG.filter((item) => {
      if (category !== "all" && item.category !== category) return false;
      if (!needle) return true;
      return (
        item.name.toLowerCase().includes(needle) ||
        item.summary.toLowerCase().includes(needle) ||
        item.vendor.toLowerCase().includes(needle)
      );
    });
  }, [category, query]);

  const installIntegration = async (event: FormEvent) => {
    event.preventDefault();
    if (!activeItem) return;
    setSubmitting(true);
    setError("");
    setNotice("");
    setOneTimeSecret("");
    try {
      if (activeItem.kind === "stream") {
        const trimmed = targetUrl.trim();
        if (!trimmed.startsWith("https://")) {
          setError("Integration webhook URL must use https://.");
          setSubmitting(false);
          return;
        }
        const created = await api<{ secret: string }>(`/realms/${realm}/buyer-api/streams`, {
          method: "POST",
          body: JSON.stringify({
            name: activeItem.id,
            url: trimmed,
            categories: activeItem.streamCategories ?? ["security"],
            timeout_ms: 2000,
            enabled: true,
          }),
        });
        setOneTimeSecret(created.secret);
        setNotice(`${activeItem.name} installed in Event Streams.`);
      } else if (activeItem.kind === "hook" && activeItem.hookTrigger) {
        const trimmed = targetUrl.trim();
        if (!trimmed.startsWith("https://")) {
          setError("Hook webhook URL must use https://.");
          setSubmitting(false);
          return;
        }
        const created = await api<{ secret: string }>(`/realms/${realm}/buyer-api/hooks`, {
          method: "POST",
          body: JSON.stringify({
            trigger: activeItem.hookTrigger,
            url: trimmed,
            timeout_ms: 2000,
            enabled: true,
          }),
        });
        setOneTimeSecret(created.secret);
        setNotice(`${activeItem.name} installed in Actions.`);
      } else if (activeItem.kind === "form") {
        await api(`/realms/${realm}/buyer-api/forms`, {
          method: "POST",
          body: JSON.stringify({
            name: activeItem.name,
            description: activeItem.summary,
            enabled: true,
            fields: [
              { key: "department", label: "Department", type: "text", required: true },
              { key: "job_title", label: "Job title", type: "text", required: false },
            ],
          }),
        });
        setNotice(`${activeItem.name} installed in Hosted Forms.`);
      }
      setActiveItem(null);
      setTargetUrl("");
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not install integration.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, py: 4 }}>
        <CircularProgress size={20} />
        <Typography variant="body2" sx={{ color: identityColors.muted }}>
          {tx("Loading integration catalog…")}
        </Typography>
      </Box>
    );
  }

  return (
    <Stack spacing={3}>
      <Box>
        <Typography variant="h5" sx={{ fontWeight: 700, color: identityColors.ink }}>
          {tx("Marketplace")}
        </Typography>
        <Typography variant="body2" sx={{ mt: 0.5, color: identityColors.muted }}>
          {tx(
            "Curated, permission-reviewed integrations backed by this workspace's SSO, Event Stream, Hook, and Hosted Form APIs.",
          )}
        </Typography>
      </Box>

      {error ? <Alert severity="error">{tx(error)}</Alert> : null}
      {notice ? <Alert severity="success">{tx(notice)}</Alert> : null}
      {oneTimeSecret ? (
        <Alert severity="warning">
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {tx("Save your one-time HMAC signing secret:")}
          </Typography>
          <Box component="code" sx={{ display: "block", mt: 0.5, wordBreak: "break-all" }}>
            {oneTimeSecret}
          </Box>
        </Alert>
      ) : null}

      <Stack
        direction={{ xs: "column", md: "row" }}
        spacing={1.5}
        sx={{ alignItems: { md: "center" }, justifyContent: "space-between" }}
      >
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap" }}>
          {(
            [
              ["all", "All"],
              ["sso", "Social & SSO"],
              ["siem", "SIEM & Sinks"],
              ["webhooks", "Webhooks"],
              ["forms", "Forms"],
            ] as const
          ).map(([id, label]) => (
            <Chip
              key={id}
              label={tx(label)}
              color={category === id ? "primary" : "default"}
              variant={category === id ? "filled" : "outlined"}
              onClick={() => setCategory(id)}
            />
          ))}
        </Stack>
        <TextField
          size="small"
          placeholder={tx("Search integrations…")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          sx={{ width: { xs: "100%", md: 280 } }}
        />
      </Stack>

      <Box
        sx={{
          display: "grid",
          gap: 2,
          gridTemplateColumns: { xs: "1fr", md: "repeat(2, 1fr)" },
        }}
      >
        {filtered.map((item) => {
          const installed = isInstalled(item);
          const manageHref =
            item.kind === "stream"
              ? streamsHref
              : item.kind === "hook"
                ? actionsHref
                : item.kind === "form"
                  ? formsHref
                  : authHref;
          return (
            <Paper
              key={item.id}
              elevation={0}
              sx={{
                ...panel,
                p: 2.5,
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                gap: 2,
              }}
            >
              <Box>
                <Stack direction="row" spacing={1} sx={{ justifyContent: "space-between", alignItems: "center" }}>
                  <Typography variant="subtitle1" sx={{ fontWeight: 650, color: identityColors.ink }}>
                    {tx(item.name)}
                  </Typography>
                  <Chip
                    size="small"
                    color={installed ? "success" : "default"}
                    variant={installed ? "filled" : "outlined"}
                    label={installed ? tx("Installed") : tx("Available")}
                  />
                </Stack>
                <Typography variant="caption" sx={{ color: identityColors.muted, display: "block", mt: 0.25 }}>
                  {`${item.vendor} · ${item.license} · ${item.permissions.join(", ")}`}
                </Typography>
                <Typography variant="body2" sx={{ mt: 1.25, color: identityColors.muted }}>
                  {tx(item.summary)}
                </Typography>
              </Box>
              <Stack direction="row" spacing={1}>
                {item.kind === "connection_link" || installed ? (
                  <Button component={Link} href={manageHref} variant="outlined" size="small">
                    {installed ? tx("Manage") : tx("Configure in Authentication")}
                  </Button>
                ) : (
                  <Button
                    variant="contained"
                    size="small"
                    onClick={() => {
                      setActiveItem(item);
                      setTargetUrl("");
                      setError("");
                    }}
                  >
                    {tx("Install")}
                  </Button>
                )}
              </Stack>
            </Paper>
          );
        })}
      </Box>

      <Dialog open={Boolean(activeItem)} onClose={() => setActiveItem(null)} maxWidth="sm" fullWidth>
        <Box component="form" onSubmit={(e) => void installIntegration(e)}>
          <DialogTitle>{activeItem ? tx(`Install ${activeItem.name}`) : ""}</DialogTitle>
          <DialogContent>
            <DialogContentText sx={{ mb: 2 }}>
              {activeItem ? tx(activeItem.summary) : ""}
            </DialogContentText>
            {activeItem && (activeItem.kind === "stream" || activeItem.kind === "hook") ? (
              <TextField
                label={tx("HTTPS endpoint URL")}
                type="url"
                placeholder="https://receiver.example.com/webhook"
                value={targetUrl}
                onChange={(e) => setTargetUrl(e.target.value)}
                required
                fullWidth
              />
            ) : (
              <Typography variant="body2" sx={{ color: identityColors.muted }}>
                {tx(
                  "This installs a versioned hosted form with Department (required) and Job title (optional) fields.",
                )}
              </Typography>
            )}
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setActiveItem(null)} disabled={submitting}>
              {tx("Cancel")}
            </Button>
            <Button type="submit" variant="contained" disabled={submitting}>
              {submitting ? tx("Installing…") : tx("Confirm install")}
            </Button>
          </DialogActions>
        </Box>
      </Dialog>
    </Stack>
  );
}
