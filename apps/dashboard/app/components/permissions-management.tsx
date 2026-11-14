"use client";

import { api } from "@/lib/buyer-api";
import { useText } from "@identity/i18n/text";
import { ConfirmDialog } from "@identity/ui/components/confirm-dialog";
import { identityColors } from "@identity/ui/tokens";
import AddRounded from "@mui/icons-material/AddRounded";
import DeleteOutlineRounded from "@mui/icons-material/DeleteOutlineRounded";
import EditRounded from "@mui/icons-material/EditRounded";
import SearchRounded from "@mui/icons-material/SearchRounded";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputAdornment,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import type { PermissionCatalogItem } from "./roles-management";

export type AppPermission = {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  /** Roles in this environment that list the permission. */
  roles: number;
};

const cell = { px: 2.5, py: 1.5 } as const;

/**
 * Application permissions a workspace defines for its own applications, next to the read-only
 * built-in console permissions.
 */
export function PermissionsManagementPage({ realm, canManage }: { realm: string; canManage: boolean }) {
  const tx = useText();
  const [permissions, setPermissions] = useState<AppPermission[]>([]);
  const [builtIn, setBuiltIn] = useState<PermissionCatalogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  /** `"new"` for the create form, a permission for the edit form. */
  const [form, setForm] = useState<AppPermission | "new" | null>(null);
  const [formError, setFormError] = useState("");
  const [removing, setRemoving] = useState<AppPermission | null>(null);
  const base = `/realms/${realm}/admin-api/app-permissions`;

  const load = useCallback(async () => {
    setError("");
    try {
      const [own, catalog] = await Promise.all([
        api<AppPermission[]>(base),
        api<PermissionCatalogItem[]>(`/realms/${realm}/admin-api/permissions`).catch(() => []),
      ]);
      setPermissions(own);
      setBuiltIn(catalog.filter((item) => item.permission.startsWith("admin:")));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load permissions");
    } finally {
      setLoading(false);
    }
  }, [base, realm]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount loader, as in the sibling pages.
    void load();
  }, [load]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return permissions.filter(
      (item) => !q || item.name.includes(q) || item.description.toLowerCase().includes(q),
    );
  }, [permissions, search]);

  const run = async (work: () => Promise<void>, done: string) => {
    setBusy(true);
    setError("");
    try {
      await work();
      setNotice(done);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The change could not be saved");
    } finally {
      setBusy(false);
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!form) return;
    const data = new FormData(event.currentTarget);
    const description = String(data.get("description") ?? "").trim();
    const name = String(data.get("name") ?? "").trim();
    setBusy(true);
    setFormError("");
    try {
      if (form === "new") {
        await api(base, { method: "POST", body: JSON.stringify({ name, description }) });
        setNotice(`Permission "${name}" created.`);
      } else {
        await api(`${base}/${form.id}`, { method: "PATCH", body: JSON.stringify({ description }) });
        setNotice(`Permission "${form.name}" updated.`);
      }
      setForm(null);
      await load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "The permission could not be saved");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box component="section" sx={{ display: "flex", flexDirection: "column", gap: 3 }}>
      {notice ? (
        <Alert severity="success" onClose={() => setNotice("")}>
          {notice}
        </Alert>
      ) : null}
      {error ? (
        <Alert severity="error" onClose={() => setError("")}>
          {error}
        </Alert>
      ) : null}

      <Box
        sx={{
          borderRadius: "12px",
          border: `1px solid ${identityColors.border}`,
          backgroundColor: identityColors.paper,
          overflow: "hidden",
        }}
      >
        <Box
          sx={{
            p: 2.5,
            borderBottom: `1px solid ${identityColors.border}`,
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 2,
          }}
        >
          <Box>
            <Typography component="h2" variant="h6" sx={{ fontWeight: 600, color: identityColors.ink }}>
              {tx("Application permissions")}
            </Typography>
            <Typography variant="body2" sx={{ color: identityColors.muted, maxWidth: 640 }}>
              {tx(
                "Permissions your own applications check, such as orders:read. Add them to roles to grant them. They never grant access to this console.",
              )}
            </Typography>
          </Box>
          {canManage ? (
            <Button
              variant="contained"
              startIcon={<AddRounded />}
              onClick={() => {
                setFormError("");
                setForm("new");
              }}
              sx={{ textTransform: "none" }}
            >
              {tx("Create permission")}
            </Button>
          ) : null}
        </Box>
        <Box sx={{ p: 2.5, borderBottom: `1px solid ${identityColors.border}` }}>
          <TextField
            size="small"
            type="search"
            label={tx("Search permissions")}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            slotProps={{
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchRounded fontSize="small" sx={{ color: identityColors.muted }} />
                  </InputAdornment>
                ),
              },
            }}
            sx={{ maxWidth: 360, width: "100%" }}
          />
        </Box>
        {loading ? (
          <Box sx={{ display: "flex", justifyContent: "center", py: 6 }}>
            <CircularProgress size={32} aria-label={tx("Loading permissions")} />
          </Box>
        ) : visible.length === 0 ? (
          <Typography variant="body2" sx={{ p: 4, textAlign: "center", color: identityColors.muted }}>
            {permissions.length
              ? tx("No permissions match your search.")
              : tx("No application permissions yet.")}
          </Typography>
        ) : (
          <Box sx={{ overflowX: "auto" }}>
            <Box component="table" sx={{ width: "100%", minWidth: 640, textAlign: "left", fontSize: "0.875rem", borderCollapse: "collapse" }}>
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
                  <Box component="th" scope="col" sx={cell}>{tx("Permission")}</Box>
                  <Box component="th" scope="col" sx={cell}>{tx("Roles")}</Box>
                  <Box component="th" scope="col" sx={cell}>{tx("Status")}</Box>
                  <Box component="th" scope="col" sx={{ ...cell, textAlign: "right" }}>{tx("Actions")}</Box>
                </tr>
              </Box>
              <Box component="tbody" sx={{ "& > tr": { borderTop: `1px solid ${identityColors.border}` } }}>
                {visible.map((item) => (
                  <tr key={item.id}>
                    <Box component="td" sx={cell}>
                      <Box component="code" sx={{ fontWeight: 600, color: identityColors.ink }}>
                        {item.name}
                      </Box>
                      <Typography sx={{ fontSize: "0.8125rem", color: identityColors.muted }}>
                        {item.description || tx("No description")}
                      </Typography>
                    </Box>
                    <Box component="td" sx={{ ...cell, fontVariantNumeric: "tabular-nums" }}>{item.roles}</Box>
                    <Box component="td" sx={cell}>
                      <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                        {canManage ? (
                          <Switch
                            size="small"
                            checked={item.enabled}
                            disabled={busy}
                            onChange={(event) => {
                              const enabled = event.target.checked;
                              void run(
                                () =>
                                  api(`${base}/${item.id}`, {
                                    method: "PATCH",
                                    body: JSON.stringify({ enabled }),
                                  }),
                                enabled
                                  ? `Permission "${item.name}" enabled.`
                                  : `Permission "${item.name}" disabled. It is no longer in effect.`,
                              );
                            }}
                            slotProps={{ input: { "aria-label": `${tx("Enabled")}: ${item.name}` } }}
                          />
                        ) : null}
                        <Chip
                          size="small"
                          label={item.enabled ? tx("Enabled") : tx("Disabled")}
                          sx={{
                            height: 22,
                            fontSize: "0.75rem",
                            backgroundColor: item.enabled ? identityColors.successLight : identityColors.errorLight,
                            color: item.enabled ? identityColors.success : identityColors.error,
                          }}
                        />
                      </Box>
                    </Box>
                    <Box component="td" sx={{ ...cell, textAlign: "right", whiteSpace: "nowrap" }}>
                      {canManage ? (
                        <>
                          <Tooltip title={tx("Edit")}>
                            <IconButton
                              aria-label={`${tx("Edit")}: ${item.name}`}
                              disabled={busy}
                              onClick={() => {
                                setFormError("");
                                setForm(item);
                              }}
                              sx={{ width: 40, height: 40 }}
                            >
                              <EditRounded fontSize="small" />
                            </IconButton>
                          </Tooltip>
                          <Tooltip title={tx("Delete")}>
                            <IconButton
                              aria-label={`${tx("Delete")}: ${item.name}`}
                              disabled={busy}
                              onClick={() => setRemoving(item)}
                              sx={{ width: 40, height: 40, color: identityColors.error }}
                            >
                              <DeleteOutlineRounded fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        </>
                      ) : null}
                    </Box>
                  </tr>
                ))}
              </Box>
            </Box>
          </Box>
        )}
      </Box>

      <Box
        component="details"
        sx={{
          borderRadius: "12px",
          border: `1px solid ${identityColors.border}`,
          backgroundColor: identityColors.paper,
          "& > summary": { cursor: "pointer", p: 2.5, fontWeight: 600, color: identityColors.ink },
        }}
      >
        <summary>
          {tx("Built-in console permissions")} ({builtIn.length})
        </summary>
        <Typography variant="body2" sx={{ px: 2.5, color: identityColors.muted }}>
          {tx("These control access to this console. They are fixed and cannot be edited, disabled or deleted.")}
        </Typography>
        <Box component="ul" sx={{ listStyle: "none", m: 0, p: 2.5, display: "grid", gap: 1.25 }}>
          {builtIn.map((item) => (
            <li key={item.permission}>
              <Box component="code" sx={{ fontWeight: 600, fontSize: "0.875rem", color: identityColors.ink }}>
                {item.permission}
              </Box>
              <Typography sx={{ fontSize: "0.8125rem", color: identityColors.muted }}>
                {item.category} · {item.description}
              </Typography>
            </li>
          ))}
        </Box>
      </Box>

      <ConfirmDialog
        open={removing !== null}
        title={tx("Delete permission")}
        description={
          removing
            ? `"${removing.name}" ${tx("will be deleted and removed from every role that lists it. This cannot be undone.")} ${tx("Roles")}: ${removing.roles}.`
            : ""
        }
        confirmLabel={tx("Delete")}
        cancelLabel={tx("Cancel")}
        destructive
        busy={busy}
        onClose={() => setRemoving(null)}
        onConfirm={() => {
          const target = removing;
          if (!target) return;
          void run(
            () => api(`${base}/${target.id}`, { method: "DELETE" }),
            `Permission "${target.name}" deleted.`,
          ).then(() => setRemoving(null));
        }}
      />

      <Dialog open={form !== null} onClose={() => (busy ? undefined : setForm(null))} fullWidth maxWidth="xs">
        {form !== null ? (
          <Box component="form" onSubmit={submit}>
            <DialogTitle>{form === "new" ? tx("Create permission") : tx("Edit permission")}</DialogTitle>
            <DialogContent sx={{ display: "grid", gap: 2, pt: "8px !important" }}>
              {formError ? <Alert severity="error">{formError}</Alert> : null}
              <TextField
                name="name"
                label={tx("Permission name")}
                required
                autoFocus={form === "new"}
                disabled={form !== "new"}
                defaultValue={form === "new" ? "" : form.name}
                helperText={
                  form === "new"
                    ? tx("Lower-case letters, digits and . _ : - only. The name cannot change later. admin: is reserved.")
                    : tx("The name cannot change. Applications check it.")
                }
                slotProps={{
                  htmlInput: { maxLength: 100, pattern: "[a-z0-9][a-z0-9._:\\-]*", spellCheck: false },
                }}
              />
              <TextField
                name="description"
                label={tx("Description")}
                multiline
                minRows={2}
                autoFocus={form !== "new"}
                defaultValue={form === "new" ? "" : form.description}
                slotProps={{ htmlInput: { maxLength: 500 } }}
              />
            </DialogContent>
            <DialogActions sx={{ px: 3, pb: 2 }}>
              <Button onClick={() => setForm(null)} disabled={busy} sx={{ textTransform: "none" }}>
                {tx("Cancel")}
              </Button>
              <Button type="submit" variant="contained" disabled={busy} sx={{ textTransform: "none" }}>
                {form === "new" ? tx("Create permission") : tx("Save Changes")}
              </Button>
            </DialogActions>
          </Box>
        ) : null}
      </Dialog>
    </Box>
  );
}
