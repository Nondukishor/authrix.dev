"use client";

import { api } from "@/lib/buyer-api";
import { useText } from "@identity/i18n/text";
import { identityColors } from "@identity/ui/tokens";
import AddRounded from "@mui/icons-material/AddRounded";
import AdminPanelSettingsRounded from "@mui/icons-material/AdminPanelSettingsRounded";
import CheckRounded from "@mui/icons-material/CheckRounded";
import CloseRounded from "@mui/icons-material/CloseRounded";
import DeleteOutlineRounded from "@mui/icons-material/DeleteOutlineRounded";
import PeopleAltRounded from "@mui/icons-material/PeopleAltRounded";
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
  Drawer,
  IconButton,
  InputAdornment,
  MenuItem,
  Tab,
  Tabs,
  TextField,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import type { OrganizationNode } from "./organizations";

export type PermissionCatalogItem = {
  permission: string;
  category: string;
  description: string;
};

export type RoleSummary = {
  id: string;
  name: string;
  is_system: boolean;
  permissions: string[];
  assigned_users_count: number;
};

export type RoleUserAssignment = {
  id: string;
  user_id: string;
  username: string;
  email: string | null;
  organization_id: string;
  organization_name: string;
  scope: string;
};

export type RoleDetail = {
  id: string;
  name: string;
  is_system: boolean;
  permissions: string[];
  assignments: RoleUserAssignment[];
};

export type SimpleUser = {
  id: string;
  username: string;
  email: string | null;
  organizations: string[];
};

export function RolesManagementPage({
  realm,
  rootOrgId,
  organizations,
  users,
  canManage,
  onReload,
}: {
  realm: string;
  rootOrgId: string;
  organizations: OrganizationNode[];
  users: SimpleUser[];
  canManage: boolean;
  onReload?: () => Promise<void>;
}) {
  const tx = useText();
  const [roles, setRoles] = useState<RoleSummary[]>([]);
  const [catalog, setCatalog] = useState<PermissionCatalogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [fetchedRoles, fetchedCatalog] = await Promise.all([
        api<RoleSummary[]>(`/realms/${realm}/admin-api/roles`),
        api<PermissionCatalogItem[]>(`/realms/${realm}/admin-api/permissions`).catch(() => []),
      ]);
      setRoles(fetchedRoles);
      setCatalog(fetchedCatalog);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load roles");
    } finally {
      setLoading(false);
    }
  }, [realm]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount
    void loadData();
  }, [loadData]);

  const filteredRoles = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return roles;
    return roles.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.permissions.some((p) => p.toLowerCase().includes(q)),
    );
  }, [roles, search]);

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
          borderRadius: "16px",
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
            <Typography variant="h6" sx={{ fontWeight: 600, color: identityColors.ink }}>
              {tx("Roles & Permissions")}
            </Typography>
            <Typography variant="body2" sx={{ color: identityColors.muted }}>
              {tx("Create roles, define permissions, and assign them to users across organizations.")}
            </Typography>
          </Box>
          {canManage ? (
            <Button
              variant="contained"
              startIcon={<AddRounded />}
              onClick={() => setCreateOpen(true)}
              sx={{ textTransform: "none", borderRadius: "8px" }}
            >
              {tx("Create Role")}
            </Button>
          ) : null}
        </Box>

        <Box sx={{ p: 2.5, borderBottom: `1px solid ${identityColors.border}` }}>
          <TextField
            size="small"
            placeholder={tx("Search roles by name or permission…")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            slotProps={{
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchRounded fontSize="small" sx={{ color: identityColors.muted }} />
                  </InputAdornment>
                ),
              },
            }}
            sx={{ maxWidth: 400, width: "100%" }}
          />
        </Box>

        {loading ? (
          <Box sx={{ display: "flex", justifyContent: "center", py: 6 }}>
            <CircularProgress size={32} />
          </Box>
        ) : filteredRoles.length === 0 ? (
          <Box sx={{ p: 4, textAlign: "center" }}>
            <Typography variant="body2" sx={{ color: identityColors.muted }}>
              {search ? tx("No roles match your search.") : tx("No roles available in this realm.")}
            </Typography>
          </Box>
        ) : (
          <Box sx={{ overflowX: "auto" }}>
            <Box
              component="table"
              sx={{ width: "100%", minWidth: 640, textAlign: "left", fontSize: "0.875rem" }}
            >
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
                  <Box component="th" sx={{ px: 2.5, py: 1.5 }}>
                    {tx("Role")}
                  </Box>
                  <Box component="th" sx={{ px: 2.5, py: 1.5 }}>
                    {tx("Type")}
                  </Box>
                  <Box component="th" sx={{ px: 2.5, py: 1.5 }}>
                    {tx("Permissions")}
                  </Box>
                  <Box component="th" sx={{ px: 2.5, py: 1.5 }}>
                    {tx("Assigned Users")}
                  </Box>
                  <Box component="th" sx={{ px: 2.5, py: 1.5, textAlign: "right" }}>
                    {tx("Actions")}
                  </Box>
                </tr>
              </Box>
              <Box
                component="tbody"
                sx={{
                  "& > :not(:first-of-type)": { borderTop: `1px solid ${identityColors.border}` },
                }}
              >
                {filteredRoles.map((role) => (
                  <tr
                    key={role.id}
                    style={{ cursor: "pointer" }}
                    onClick={() => setSelectedRoleId(role.id)}
                  >
                    <Box component="td" sx={{ px: 2.5, py: 2 }}>
                      <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                        <AdminPanelSettingsRounded
                          fontSize="small"
                          sx={{ color: role.is_system ? identityColors.primary : identityColors.muted }}
                        />
                        <Typography sx={{ fontWeight: 600, color: identityColors.ink, fontSize: "0.875rem" }}>
                          {role.name}
                        </Typography>
                      </Box>
                    </Box>
                    <Box component="td" sx={{ px: 2.5, py: 2 }}>
                      <Chip
                        size="small"
                        label={role.is_system ? tx("System") : tx("Custom")}
                        sx={{
                          fontSize: "0.75rem",
                          height: 22,
                          backgroundColor: role.is_system
                            ? identityColors.primaryLight
                            : identityColors.surface,
                          color: role.is_system ? identityColors.primaryDark : identityColors.ink,
                        }}
                      />
                    </Box>
                    <Box component="td" sx={{ px: 2.5, py: 2, maxWidth: 320 }}>
                      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}>
                        {role.permissions.slice(0, 3).map((p) => (
                          <Chip
                            key={p}
                            size="small"
                            label={p}
                            sx={{
                              fontSize: "0.7rem",
                              height: 20,
                              backgroundColor: identityColors.surface,
                              color: identityColors.ink,
                            }}
                          />
                        ))}
                        {role.permissions.length > 3 ? (
                          <Chip
                            size="small"
                            label={`+${role.permissions.length - 3}`}
                            sx={{
                              fontSize: "0.7rem",
                              height: 20,
                              backgroundColor: identityColors.border,
                              color: identityColors.muted,
                            }}
                          />
                        ) : null}
                        {role.permissions.length === 0 ? (
                          <Typography variant="caption" sx={{ color: identityColors.muted }}>
                            {tx("No permissions assigned")}
                          </Typography>
                        ) : null}
                      </Box>
                    </Box>
                    <Box component="td" sx={{ px: 2.5, py: 2 }}>
                      <Box sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
                        <PeopleAltRounded fontSize="small" sx={{ color: identityColors.muted, fontSize: 16 }} />
                        <Typography sx={{ fontSize: "0.875rem", color: identityColors.ink }}>
                          {role.assigned_users_count}
                        </Typography>
                      </Box>
                    </Box>
                    <Box component="td" sx={{ px: 2.5, py: 2, textAlign: "right" }}>
                      <Button
                        size="small"
                        variant="outlined"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedRoleId(role.id);
                        }}
                        sx={{ textTransform: "none", fontSize: "0.75rem", py: 0.25 }}
                      >
                        {tx("Manage")}
                      </Button>
                    </Box>
                  </tr>
                ))}
              </Box>
            </Box>
          </Box>
        )}
      </Box>

      {createOpen ? (
        <CreateRoleDialog
          realm={realm}
          catalog={catalog}
          onClose={() => setCreateOpen(false)}
          onCreated={async (newRole) => {
            setCreateOpen(false);
            setNotice(`Role "${newRole.name}" created with ${newRole.permissions.length} permission(s).`);
            await loadData();
            if (onReload) await onReload();
          }}
        />
      ) : null}

      {selectedRoleId ? (
        <RoleDetailDrawer
          realm={realm}
          roleId={selectedRoleId}
          catalog={catalog}
          organizations={organizations}
          rootOrgId={rootOrgId}
          users={users}
          canManage={canManage}
          onClose={() => setSelectedRoleId(null)}
          onUpdated={async (msg) => {
            setNotice(msg);
            await loadData();
            if (onReload) await onReload();
          }}
          onDeleted={async (name) => {
            setSelectedRoleId(null);
            setNotice(`Role "${name}" deleted.`);
            await loadData();
            if (onReload) await onReload();
          }}
        />
      ) : null}
    </Box>
  );
}

function CreateRoleDialog({
  realm,
  catalog,
  onClose,
  onCreated,
}: {
  realm: string;
  catalog: PermissionCatalogItem[];
  onClose: () => void;
  onCreated: (role: RoleSummary) => Promise<void>;
}) {
  const tx = useText();
  const [name, setName] = useState("");
  const [selectedPermissions, setSelectedPermissions] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState("");
  const [customPermission, setCustomPermission] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const categories = useMemo(() => {
    const cats = new Map<string, PermissionCatalogItem[]>();
    for (const item of catalog) {
      const list = cats.get(item.category) ?? [];
      list.push(item);
      cats.set(item.category, list);
    }
    return cats;
  }, [catalog]);

  const togglePermission = (perm: string) => {
    setSelectedPermissions((prev) => {
      const next = new Set(prev);
      if (next.has(perm)) {
        next.delete(perm);
      } else {
        next.add(perm);
      }
      return next;
    });
  };

  const addCustom = () => {
    const p = customPermission.trim();
    if (!p) return;
    setSelectedPermissions((prev) => new Set(prev).add(p));
    setCustomPermission("");
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Role name is required");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const created = await api<RoleSummary>(`/realms/${realm}/admin-api/roles`, {
        method: "POST",
        body: JSON.stringify({
          name: trimmed,
          permissions: Array.from(selectedPermissions),
        }),
      });
      await onCreated(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create role");
      setSaving(false);
    }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <form onSubmit={handleSubmit}>
        <DialogTitle sx={{ fontWeight: 600, pb: 1 }}>{tx("Create New Role")}</DialogTitle>
        <DialogContent sx={{ display: "flex", flexDirection: "column", gap: 2.5, pt: 1 }}>
          {error ? <Alert severity="error">{error}</Alert> : null}

          <TextField
            label={tx("Role Name")}
            required
            fullWidth
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Support Specialist"
            helperText={tx("Name of the role to assign to members.")}
          />

          <Box>
            <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 1 }}>
              {tx("Assign Permissions")} ({selectedPermissions.size} {tx("selected")})
            </Typography>

            <Box sx={{ display: "flex", gap: 1, mb: 2 }}>
              <TextField
                size="small"
                fullWidth
                placeholder={tx("Filter permissions…")}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </Box>

            <Box
              sx={{
                maxHeight: 280,
                overflowY: "auto",
                border: `1px solid ${identityColors.border}`,
                borderRadius: "8px",
                p: 1.5,
                display: "flex",
                flexDirection: "column",
                gap: 2,
              }}
            >
              {Array.from(categories.entries()).map(([cat, items]) => {
                const matched = items.filter(
                  (item) =>
                    !filter ||
                    item.permission.toLowerCase().includes(filter.toLowerCase()) ||
                    item.description.toLowerCase().includes(filter.toLowerCase()),
                );
                if (matched.length === 0) return null;
                return (
                  <Box key={cat}>
                    <Typography
                      variant="caption"
                      sx={{
                        fontWeight: 700,
                        textTransform: "uppercase",
                        color: identityColors.muted,
                        letterSpacing: ".03em",
                        display: "block",
                        mb: 0.5,
                      }}
                    >
                      {cat}
                    </Typography>
                    <Box sx={{ display: "flex", flexDirection: "column", gap: 0.5 }}>
                      {matched.map((item) => {
                        const checked = selectedPermissions.has(item.permission);
                        return (
                          <Box
                            key={item.permission}
                            onClick={() => togglePermission(item.permission)}
                            sx={{
                              display: "flex",
                              alignItems: "flex-start",
                              gap: 1,
                              p: 0.75,
                              borderRadius: "6px",
                              cursor: "pointer",
                              backgroundColor: checked ? identityColors.primaryLight : "transparent",
                              "&:hover": { backgroundColor: identityColors.surface },
                            }}
                          >
                            <Box
                              sx={{
                                width: 18,
                                height: 18,
                                borderRadius: "4px",
                                border: `1px solid ${checked ? identityColors.primary : identityColors.border}`,
                                backgroundColor: checked ? identityColors.primary : "transparent",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                mt: 0.25,
                              }}
                            >
                              {checked ? <CheckRounded sx={{ fontSize: 14, color: "#fff" }} /> : null}
                            </Box>
                            <Box sx={{ flex: 1 }}>
                              <Typography sx={{ fontSize: "0.8125rem", fontWeight: 600, color: identityColors.ink }}>
                                {item.permission}
                              </Typography>
                              <Typography sx={{ fontSize: "0.75rem", color: identityColors.muted }}>
                                {item.description}
                              </Typography>
                            </Box>
                          </Box>
                        );
                      })}
                    </Box>
                  </Box>
                );
              })}
            </Box>

            <Box sx={{ display: "flex", gap: 1, mt: 1.5 }}>
              <TextField
                size="small"
                fullWidth
                placeholder={tx("Add custom permission (e.g. app:reports:view)")}
                value={customPermission}
                onChange={(e) => setCustomPermission(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addCustom();
                  }
                }}
              />
              <Button
                variant="outlined"
                size="small"
                onClick={addCustom}
                disabled={!customPermission.trim()}
                sx={{ textTransform: "none", flexShrink: 0 }}
              >
                {tx("Add")}
              </Button>
            </Box>
          </Box>
        </DialogContent>
        <DialogActions sx={{ p: 2.5, pt: 1 }}>
          <Button onClick={onClose} disabled={saving} sx={{ textTransform: "none" }}>
            {tx("Cancel")}
          </Button>
          <Button
            type="submit"
            variant="contained"
            disabled={saving || !name.trim()}
            sx={{ textTransform: "none" }}
          >
            {saving ? tx("Creating…") : tx("Create Role")}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function RoleDetailDrawer({
  realm,
  roleId,
  catalog,
  organizations,
  rootOrgId,
  users,
  canManage,
  onClose,
  onUpdated,
  onDeleted,
}: {
  realm: string;
  roleId: string;
  catalog: PermissionCatalogItem[];
  organizations: OrganizationNode[];
  rootOrgId: string;
  users: SimpleUser[];
  canManage: boolean;
  onClose: () => void;
  onUpdated: (msg: string) => Promise<void>;
  onDeleted: (name: string) => Promise<void>;
}) {
  const tx = useText();
  const [detail, setDetail] = useState<RoleDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState(0);
  const [error, setError] = useState("");
  const [selectedPermToAdd, setSelectedPermToAdd] = useState("");
  const [customPermToAdd, setCustomPermToAdd] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [assignUserOpen, setAssignUserOpen] = useState(false);

  const fetchRole = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api<RoleDetail>(`/realms/${realm}/admin-api/roles/${roleId}`);
      setDetail(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load role details");
    } finally {
      setLoading(false);
    }
  }, [realm, roleId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount
    void fetchRole();
  }, [fetchRole]);

  const handleAddPermission = async (perm: string) => {
    const p = perm.trim();
    if (!p || !detail) return;
    setActionBusy(true);
    setError("");
    try {
      await api(`/realms/${realm}/admin-api/roles/${roleId}/permissions`, {
        method: "POST",
        body: JSON.stringify({ permission: p }),
      });
      setSelectedPermToAdd("");
      setCustomPermToAdd("");
      await fetchRole();
      await onUpdated(`Permission "${p}" added to role ${detail.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add permission");
    } finally {
      setActionBusy(false);
    }
  };

  const handleRemovePermission = async (perm: string) => {
    if (!detail) return;
    setActionBusy(true);
    setError("");
    try {
      await api(
        `/realms/${realm}/admin-api/roles/${roleId}/permissions/${encodeURIComponent(perm)}`,
        { method: "DELETE" },
      );
      await fetchRole();
      await onUpdated(`Permission "${perm}" removed from role ${detail.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove permission");
    } finally {
      setActionBusy(false);
    }
  };

  const handleRename = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!detail) return;
    const name = String(new FormData(event.currentTarget).get("name") ?? "").trim();
    if (!name || name === detail.name) return;
    setActionBusy(true);
    setError("");
    try {
      await api(`/realms/${realm}/admin-api/roles/${roleId}`, {
        method: "PATCH",
        body: JSON.stringify({ name }),
      });
      await fetchRole();
      await onUpdated(`Role "${detail.name}" renamed to "${name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to rename role");
    } finally {
      setActionBusy(false);
    }
  };

  const handleDeleteRole = async () => {
    if (!detail) return;
    if (!confirm(`Are you sure you want to delete role "${detail.name}"? This action cannot be undone.`)) {
      return;
    }
    setActionBusy(true);
    setError("");
    try {
      await api(`/realms/${realm}/admin-api/roles/${roleId}`, { method: "DELETE" });
      await onDeleted(detail.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete role");
      setActionBusy(false);
    }
  };

  const handleRevokeAssignment = async (assignmentId: string) => {
    setActionBusy(true);
    setError("");
    try {
      await api(`/realms/${realm}/admin-api/role-assignments/${assignmentId}`, { method: "DELETE" });
      await fetchRole();
      await onUpdated("Role assignment revoked.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke assignment");
    } finally {
      setActionBusy(false);
    }
  };

  const catalogOptions = useMemo(() => {
    if (!detail) return [];
    const assigned = new Set(detail.permissions);
    return catalog.filter((c) => !assigned.has(c.permission));
  }, [catalog, detail]);

  return (
    <Drawer
      anchor="right"
      open
      onClose={onClose}
      slotProps={{
        paper: {
          sx: {
            width: { xs: "100%", sm: 540 },
            p: 3,
            backgroundColor: identityColors.background,
            display: "flex",
            flexDirection: "column",
          },
        },
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", mb: 2 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
          <AdminPanelSettingsRounded sx={{ color: identityColors.primary }} />
          <Typography variant="h6" sx={{ fontWeight: 600, color: identityColors.ink }}>
            {detail ? detail.name : tx("Role Details")}
          </Typography>
          {detail?.is_system ? (
            <Chip size="small" label={tx("System")} color="primary" sx={{ height: 20, fontSize: "0.7rem" }} />
          ) : (
            <Chip size="small" label={tx("Custom")} sx={{ height: 20, fontSize: "0.7rem" }} />
          )}
        </Box>
        <IconButton size="small" onClick={onClose}>
          <CloseRounded fontSize="small" />
        </IconButton>
      </Box>

      {error ? (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError("")}>
          {error}
        </Alert>
      ) : null}

      {loading || !detail ? (
        <Box sx={{ display: "flex", justifyContent: "center", py: 6 }}>
          <CircularProgress size={32} />
        </Box>
      ) : (
        <>
          <Tabs
            value={tab}
            onChange={(_, val) => setTab(val)}
            sx={{ borderBottom: `1px solid ${identityColors.border}`, mb: 2.5 }}
          >
            <Tab label={`${tx("Permissions")} (${detail.permissions.length})`} sx={{ textTransform: "none" }} />
            <Tab label={`${tx("Assigned Users")} (${detail.assignments.length})`} sx={{ textTransform: "none" }} />
          </Tabs>

          {tab === 0 ? (
            <Box sx={{ display: "flex", flexDirection: "column", gap: 2.5, flex: 1, overflowY: "auto" }}>
              <Box>
                <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 1, color: identityColors.ink }}>
                  {tx("Assigned Permissions")}
                </Typography>
                {detail.permissions.length === 0 ? (
                  <Typography variant="body2" sx={{ color: identityColors.muted }}>
                    {tx("No permissions assigned to this role yet.")}
                  </Typography>
                ) : (
                  <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
                    {detail.permissions.map((p) => {
                      const desc = catalog.find((c) => c.permission === p)?.description;
                      return (
                        <Box
                          key={p}
                          sx={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            p: 1.25,
                            borderRadius: "8px",
                            backgroundColor: identityColors.paper,
                            border: `1px solid ${identityColors.border}`,
                          }}
                        >
                          <Box>
                            <Typography sx={{ fontWeight: 600, fontSize: "0.8125rem", color: identityColors.ink }}>
                              {p}
                            </Typography>
                            {desc ? (
                              <Typography sx={{ fontSize: "0.75rem", color: identityColors.muted }}>
                                {desc}
                              </Typography>
                            ) : null}
                          </Box>
                          {canManage && !detail.is_system ? (
                            <IconButton
                              size="small"
                              onClick={() => handleRemovePermission(p)}
                              disabled={actionBusy}
                              sx={{ color: identityColors.error }}
                            >
                              <DeleteOutlineRounded fontSize="small" />
                            </IconButton>
                          ) : null}
                        </Box>
                      );
                    })}
                  </Box>
                )}
              </Box>

              {canManage && !detail.is_system ? (
                <Box
                  sx={{
                    p: 2,
                    borderRadius: "10px",
                    border: `1px solid ${identityColors.border}`,
                    backgroundColor: identityColors.paper,
                  }}
                >
                  <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 1.5, color: identityColors.ink }}>
                    {tx("Add Permission to Role")}
                  </Typography>
                  <Box sx={{ display: "flex", gap: 1, mb: 1.5 }}>
                    <TextField
                      select
                      size="small"
                      fullWidth
                      label={tx("Select Permission")}
                      value={selectedPermToAdd}
                      onChange={(e) => setSelectedPermToAdd(e.target.value)}
                    >
                      <MenuItem value="" disabled>
                        {tx("Choose a permission…")}
                      </MenuItem>
                      {catalogOptions.map((opt) => (
                        <MenuItem key={opt.permission} value={opt.permission}>
                          {opt.permission} ({opt.category})
                        </MenuItem>
                      ))}
                    </TextField>
                    <Button
                      variant="contained"
                      size="small"
                      disabled={!selectedPermToAdd || actionBusy}
                      onClick={() => handleAddPermission(selectedPermToAdd)}
                      sx={{ textTransform: "none", flexShrink: 0 }}
                    >
                      {tx("Add")}
                    </Button>
                  </Box>

                  <Box sx={{ display: "flex", gap: 1 }}>
                    <TextField
                      size="small"
                      fullWidth
                      placeholder={tx("Or add custom permission name…")}
                      value={customPermToAdd}
                      onChange={(e) => setCustomPermToAdd(e.target.value)}
                    />
                    <Button
                      variant="outlined"
                      size="small"
                      disabled={!customPermToAdd.trim() || actionBusy}
                      onClick={() => handleAddPermission(customPermToAdd)}
                      sx={{ textTransform: "none", flexShrink: 0 }}
                    >
                      {tx("Add")}
                    </Button>
                  </Box>
                </Box>
              ) : null}

              {canManage && !detail.is_system ? (
                <Box
                  component="form"
                  key={detail.name}
                  onSubmit={handleRename}
                  sx={{
                    pt: 2,
                    borderTop: `1px solid ${identityColors.border}`,
                    display: "flex",
                    gap: 1,
                    alignItems: "flex-start",
                  }}
                >
                  <TextField
                    name="name"
                    label={tx("Role Name")}
                    size="small"
                    fullWidth
                    required
                    defaultValue={detail.name}
                    slotProps={{ htmlInput: { maxLength: 200 } }}
                  />
                  <Button
                    type="submit"
                    variant="outlined"
                    disabled={actionBusy}
                    sx={{ textTransform: "none", flexShrink: 0, minHeight: 40 }}
                  >
                    {tx("Rename")}
                  </Button>
                </Box>
              ) : null}

              {canManage && !detail.is_system ? (
                <Box sx={{ pt: 2, borderTop: `1px solid ${identityColors.border}` }}>
                  <Button
                    color="error"
                    variant="outlined"
                    startIcon={<DeleteOutlineRounded />}
                    onClick={handleDeleteRole}
                    disabled={actionBusy}
                    sx={{ textTransform: "none" }}
                  >
                    {tx("Delete Role")}
                  </Button>
                </Box>
              ) : null}
            </Box>
          ) : (
            <Box sx={{ display: "flex", flexDirection: "column", gap: 2, flex: 1, overflowY: "auto" }}>
              <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <Typography variant="subtitle2" sx={{ fontWeight: 600, color: identityColors.ink }}>
                  {tx("Users Holding this Role")}
                </Typography>
                {canManage ? (
                  <Button
                    size="small"
                    variant="outlined"
                    startIcon={<AddRounded />}
                    onClick={() => setAssignUserOpen(true)}
                    sx={{ textTransform: "none" }}
                  >
                    {tx("Assign to User")}
                  </Button>
                ) : null}
              </Box>

              {detail.assignments.length === 0 ? (
                <Typography variant="body2" sx={{ color: identityColors.muted }}>
                  {tx("No users have been directly granted this role yet.")}
                </Typography>
              ) : (
                <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
                  {detail.assignments.map((asgn) => (
                    <Box
                      key={asgn.id}
                      sx={{
                        p: 1.5,
                        borderRadius: "8px",
                        backgroundColor: identityColors.paper,
                        border: `1px solid ${identityColors.border}`,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                      }}
                    >
                      <Box>
                        <Typography sx={{ fontWeight: 600, fontSize: "0.875rem", color: identityColors.ink }}>
                          {asgn.username}
                        </Typography>
                        <Typography sx={{ fontSize: "0.75rem", color: identityColors.muted }}>
                          {asgn.organization_name} ·{" "}
                          {asgn.scope === "subtree"
                            ? tx("This organization and descendants")
                            : tx("This organization only")}
                        </Typography>
                      </Box>
                      {canManage ? (
                        <Button
                          size="small"
                          color="error"
                          onClick={() => handleRevokeAssignment(asgn.id)}
                          disabled={actionBusy}
                          sx={{ textTransform: "none", fontSize: "0.75rem" }}
                        >
                          {tx("Revoke")}
                        </Button>
                      ) : null}
                    </Box>
                  ))}
                </Box>
              )}

              {assignUserOpen ? (
                <AssignRoleToUserDialog
                  realm={realm}
                  roleId={roleId}
                  roleName={detail.name}
                  users={users}
                  organizations={organizations}
                  rootOrgId={rootOrgId}
                  onClose={() => setAssignUserOpen(false)}
                  onAssigned={async () => {
                    setAssignUserOpen(false);
                    await fetchRole();
                    await onUpdated(`Role ${detail.name} assigned to user.`);
                  }}
                />
              ) : null}
            </Box>
          )}
        </>
      )}
    </Drawer>
  );
}

function AssignRoleToUserDialog({
  realm,
  roleId,
  roleName,
  users,
  organizations,
  rootOrgId,
  onClose,
  onAssigned,
}: {
  realm: string;
  roleId: string;
  roleName: string;
  users: SimpleUser[];
  organizations: OrganizationNode[];
  rootOrgId: string;
  onClose: () => void;
  onAssigned: () => Promise<void>;
}) {
  const tx = useText();
  const [userId, setUserId] = useState(users[0]?.id ?? "");
  const [orgId, setOrgId] = useState(organizations[0]?.id ?? rootOrgId);
  const [scope, setScope] = useState("local");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const handleGrant = async (e: FormEvent) => {
    e.preventDefault();
    if (!userId || !orgId) return;
    setSaving(true);
    setError("");
    try {
      await api(`/realms/${realm}/admin-api/role-assignments`, {
        method: "POST",
        body: JSON.stringify({
          user_id: userId,
          role_id: roleId,
          organization_id: orgId,
          scope,
        }),
      });
      await onAssigned();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to grant role");
      setSaving(false);
    }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <form onSubmit={handleGrant}>
        <DialogTitle sx={{ fontWeight: 600 }}>{tx(`Assign ${roleName}`)}</DialogTitle>
        <DialogContent sx={{ display: "flex", flexDirection: "column", gap: 2, pt: 1 }}>
          {error ? <Alert severity="error">{error}</Alert> : null}
          <TextField
            select
            label={tx("User")}
            fullWidth
            required
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
          >
            {users.map((u) => (
              <MenuItem key={u.id} value={u.id}>
                {u.username} {u.email ? `(${u.email})` : ""}
              </MenuItem>
            ))}
          </TextField>

          <TextField
            select
            label={tx("In Organization")}
            fullWidth
            required
            value={orgId}
            onChange={(e) => setOrgId(e.target.value)}
          >
            {organizations.map((org) => (
              <MenuItem key={org.id} value={org.id}>
                {org.name}
              </MenuItem>
            ))}
          </TextField>

          <TextField
            select
            label={tx("Applies To")}
            fullWidth
            value={scope}
            onChange={(e) => setScope(e.target.value)}
          >
            <MenuItem value="local">{tx("This organization only")}</MenuItem>
            <MenuItem value="subtree">{tx("This organization and descendants")}</MenuItem>
          </TextField>
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={onClose} disabled={saving} sx={{ textTransform: "none" }}>
            {tx("Cancel")}
          </Button>
          <Button type="submit" variant="contained" disabled={saving || !userId} sx={{ textTransform: "none" }}>
            {saving ? tx("Assigning…") : tx("Assign Role")}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
