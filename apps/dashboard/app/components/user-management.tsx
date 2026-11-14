"use client";

import { api } from "@/lib/buyer-api";
import { useText } from "@identity/i18n/text";
import { identityColors } from "@identity/ui/tokens";
import ApartmentRounded from "@mui/icons-material/ApartmentRounded";
import CloseRounded from "@mui/icons-material/CloseRounded";
import DeleteOutlineRounded from "@mui/icons-material/DeleteOutlineRounded";
import EditRounded from "@mui/icons-material/EditRounded";
import LogoutRounded from "@mui/icons-material/LogoutRounded";
import MarkEmailReadRounded from "@mui/icons-material/MarkEmailReadRounded";
import PersonAddAlt1Rounded from "@mui/icons-material/PersonAddAlt1Rounded";
import SearchRounded from "@mui/icons-material/SearchRounded";
import {
  Alert,
  Avatar,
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
import { InviteUser } from "./invite-user";
import type { OrganizationNode } from "./organizations";
import type { RoleSummary } from "./roles-management";

export type UserRow = {
  id: string;
  username: string;
  email: string | null;
  enabled: boolean;
  organizations: string[];
  invitation_pending: boolean;
  email_verified?: boolean;
  /** Unix seconds of the last sign-in still in the audit log. */
  last_sign_in?: number | null;
  /** Derived by the server: enabled with no sign-in for 90 days. */
  inactive?: boolean;
};

export type Membership = { organization_id: string; name: string };
export type Assignment = { id: string; role_id: string; role: string; organization_id: string; organization: string; scope: string };

export type UserDetail = {
  id: string;
  username: string;
  email: string | null;
  email_verified: boolean;
  first_name: string | null;
  last_name: string | null;
  enabled: boolean;
  totp: boolean;
  active_sessions: number;
  required_actions: string[];
  memberships: Membership[];
  assignments: Assignment[];
  linked_providers: string[];
  user_metadata?: Record<string, unknown>;
  app_metadata?: Record<string, unknown>;
};

const ACTION_LABELS: Record<string, string> = {
  UPDATE_PASSWORD: "Change password",
  CONFIGURE_TOTP: "Set up authenticator",
  VERIFY_EMAIL: "Verify email address",
  UPDATE_PROFILE: "Complete profile",
  TERMS_AND_CONDITIONS: "Accept terms and conditions",
};

export function UserManagementPage({
  realm,
  rootOrgId,
  organizations,
  canManage,
  onReload,
}: {
  realm: string;
  rootOrgId: string;
  organizations: OrganizationNode[];
  canManage: boolean;
  onReload?: () => Promise<void>;
}) {
  const tx = useText();
  const [users, setUsers] = useState<UserRow[]>([]);
  const [roles, setRoles] = useState<RoleSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [addUserOpen, setAddUserOpen] = useState(false);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [fetchedUsers, fetchedRoles] = await Promise.all([
        api<UserRow[]>(`/realms/${realm}/admin-api/orgs/${rootOrgId}/users`),
        api<RoleSummary[]>(`/realms/${realm}/admin-api/roles`).catch(() => []),
      ]);
      setUsers(fetchedUsers);
      setRoles(fetchedRoles);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load users");
    } finally {
      setLoading(false);
    }
  }, [realm, rootOrgId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount
    void loadUsers();
  }, [loadUsers]);

  const filteredUsers = useMemo(() => {
    return users.filter((u) => {
      const q = search.trim().toLowerCase();
      const matchesSearch =
        !q ||
        u.username.toLowerCase().includes(q) ||
        (u.email && u.email.toLowerCase().includes(q)) ||
        u.organizations.some((o) => o.toLowerCase().includes(q));

      if (!matchesSearch) return false;

      if (statusFilter === "active") return u.enabled && !u.invitation_pending && !u.inactive;
      if (statusFilter === "inactive") return Boolean(u.inactive);
      if (statusFilter === "unverified") return u.email_verified === false;
      if (statusFilter === "verified") return u.email_verified === true;
      if (statusFilter === "disabled") return !u.enabled;
      if (statusFilter === "pending") return u.invitation_pending;
      return true;
    });
  }, [users, search, statusFilter]);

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
              {tx("Workspace Users")}
            </Typography>
            <Typography variant="body2" sx={{ color: identityColors.muted }}>
              {tx("Manage user accounts, assign roles, inspect sessions, and control organization access.")}
            </Typography>
          </Box>
          {canManage ? (
            <Box sx={{ display: "flex", gap: 1 }}>
              <Button
                variant="outlined"
                startIcon={<PersonAddAlt1Rounded />}
                onClick={() => setAddUserOpen(true)}
                sx={{ textTransform: "none", borderRadius: "8px" }}
              >
                {tx("Add User")}
              </Button>
              <InviteUser
                realm={realm}
                organizations={organizations}
                rootId={rootOrgId}
                onInvited={async () => {
                  setNotice("Invitation link generated and sent.");
                  await loadUsers();
                  if (onReload) await onReload();
                }}
              />
            </Box>
          ) : null}
        </Box>

        <Box
          sx={{
            p: 2.5,
            borderBottom: `1px solid ${identityColors.border}`,
            display: "flex",
            flexWrap: "wrap",
            gap: 2,
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <TextField
            size="small"
            placeholder={tx("Search users by username, email, or organization…")}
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
            sx={{ maxWidth: 360, width: "100%" }}
          />

          <TextField
            select
            size="small"
            label={tx("Status")}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            sx={{ width: 180 }}
          >
            <MenuItem value="all">{tx("All Statuses")}</MenuItem>
            <MenuItem value="active">{tx("Active Only")}</MenuItem>
            <MenuItem value="disabled">{tx("Disabled Only")}</MenuItem>
            <MenuItem value="pending">{tx("Pending Invite")}</MenuItem>
            <MenuItem value="inactive">{tx("Inactive Only")}</MenuItem>
            <MenuItem value="verified">{tx("Email Verified")}</MenuItem>
            <MenuItem value="unverified">{tx("Email Not Verified")}</MenuItem>
          </TextField>
        </Box>

        {loading ? (
          <Box sx={{ display: "flex", justifyContent: "center", py: 6 }}>
            <CircularProgress size={32} />
          </Box>
        ) : filteredUsers.length === 0 ? (
          <Box sx={{ p: 4, textAlign: "center" }}>
            <Typography variant="body2" sx={{ color: identityColors.muted }}>
              {search || statusFilter !== "all"
                ? tx("No users match your filters.")
                : tx("No users belong to this organization yet.")}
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
                    {tx("User")}
                  </Box>
                  <Box component="th" sx={{ px: 2.5, py: 1.5 }}>
                    {tx("Organizations")}
                  </Box>
                  <Box component="th" sx={{ px: 2.5, py: 1.5 }}>
                    {tx("Status")}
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
                {filteredUsers.map((user) => (
                  <tr
                    key={user.id}
                    style={{ cursor: "pointer" }}
                    onClick={() => setSelectedUserId(user.id)}
                  >
                    <Box component="td" sx={{ px: 2.5, py: 2 }}>
                      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
                        <Avatar
                          sx={{
                            width: 32,
                            height: 32,
                            fontSize: "0.875rem",
                            backgroundColor: user.enabled
                              ? identityColors.primaryLight
                              : identityColors.surface,
                            color: user.enabled ? identityColors.primaryDark : identityColors.muted,
                            border: `1px solid ${identityColors.border}`,
                          }}
                        >
                          {user.username.charAt(0).toUpperCase()}
                        </Avatar>
                        <Box>
                          <Typography sx={{ fontWeight: 600, color: identityColors.ink, fontSize: "0.875rem" }}>
                            {user.username}
                          </Typography>
                          <Typography sx={{ fontSize: "0.75rem", color: identityColors.muted }}>
                            {user.email ?? tx("No email")}
                          </Typography>
                        </Box>
                      </Box>
                    </Box>
                    <Box component="td" sx={{ px: 2.5, py: 2 }}>
                      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}>
                        {user.organizations.map((org) => (
                          <Chip
                            key={org}
                            size="small"
                            label={org}
                            sx={{
                              height: 22,
                              fontSize: "0.75rem",
                              backgroundColor: identityColors.surface,
                              color: identityColors.ink,
                            }}
                          />
                        ))}
                      </Box>
                    </Box>
                    <Box component="td" sx={{ px: 2.5, py: 2 }}>
                      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}>
                      {!user.enabled ? (
                        <Chip
                          size="small"
                          label={tx("Disabled")}
                          sx={{
                            height: 22,
                            fontSize: "0.75rem",
                            backgroundColor: identityColors.errorLight,
                            color: identityColors.error,
                          }}
                        />
                      ) : user.invitation_pending ? (
                        <Chip
                          size="small"
                          label={tx("Invitation pending")}
                          sx={{
                            height: 22,
                            fontSize: "0.75rem",
                            backgroundColor: identityColors.primaryLight,
                            color: identityColors.primaryDark,
                          }}
                        />
                      ) : user.inactive ? (
                        <Chip
                          size="small"
                          label={tx("Inactive")}
                          title={tx("No sign-in in the last 90 days")}
                          sx={{
                            height: 22,
                            fontSize: "0.75rem",
                            backgroundColor: identityColors.warningLight,
                            color: identityColors.warning,
                          }}
                        />
                      ) : (
                        <Chip
                          size="small"
                          label={tx("Enabled")}
                          sx={{
                            height: 22,
                            fontSize: "0.75rem",
                            backgroundColor: identityColors.successLight,
                            color: identityColors.success,
                          }}
                        />
                      )}
                      {user.email && typeof user.email_verified === "boolean" ? (
                        <Chip
                          size="small"
                          variant="outlined"
                          label={user.email_verified ? tx("Verified") : tx("Not Verified")}
                          sx={{
                            height: 22,
                            fontSize: "0.75rem",
                            borderColor: identityColors.border,
                            color: user.email_verified ? identityColors.success : identityColors.muted,
                          }}
                        />
                      ) : null}
                      </Box>
                    </Box>
                    <Box component="td" sx={{ px: 2.5, py: 2, textAlign: "right" }}>
                      <Button
                        size="small"
                        variant="outlined"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedUserId(user.id);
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

      {addUserOpen ? (
        <AddUserDialog
          realm={realm}
          rootOrgId={rootOrgId}
          organizations={organizations}
          roles={roles}
          onClose={() => setAddUserOpen(false)}
          onCreated={async (username) => {
            setAddUserOpen(false);
            setNotice(`User "${username}" created successfully.`);
            await loadUsers();
            if (onReload) await onReload();
          }}
        />
      ) : null}

      {selectedUserId ? (
        <UserDetailDrawer
          realm={realm}
          userId={selectedUserId}
          rootOrgId={rootOrgId}
          roles={roles}
          organizations={organizations}
          canManage={canManage}
          onClose={() => setSelectedUserId(null)}
          onUpdated={async (msg) => {
            setNotice(msg);
            await loadUsers();
            if (onReload) await onReload();
          }}
          onDeleted={async (username) => {
            setSelectedUserId(null);
            setNotice(`User "${username}" deleted.`);
            await loadUsers();
            if (onReload) await onReload();
          }}
        />
      ) : null}
    </Box>
  );
}

function AddUserDialog({
  realm,
  rootOrgId,
  organizations,
  roles,
  onClose,
  onCreated,
}: {
  realm: string;
  rootOrgId: string;
  organizations: OrganizationNode[];
  roles: RoleSummary[];
  onClose: () => void;
  onCreated: (username: string) => Promise<void>;
}) {
  const tx = useText();
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [organizationId, setOrganizationId] = useState(rootOrgId);
  const [initialRoleId, setInitialRoleId] = useState(roles[0]?.id ?? "");
  const [scope, setScope] = useState("local");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !email.trim() || !password) return;
    setSaving(true);
    setError("");
    try {
      const res = await api<{ id: string }>(`/realms/${realm}/admin-api/orgs/${organizationId}/users`, {
        method: "POST",
        body: JSON.stringify({
          username: username.trim(),
          email: email.trim(),
          password,
        }),
      });

      if (initialRoleId) {
        try {
          await api(`/realms/${realm}/admin-api/role-assignments`, {
            method: "POST",
            body: JSON.stringify({
              user_id: res.id,
              role_id: initialRoleId,
              organization_id: organizationId,
              scope,
            }),
          });
        } catch {
          // User created; role assignment error shouldn't fail entire user creation flow
        }
      }

      await onCreated(username.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create user");
      setSaving(false);
    }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <form onSubmit={handleSubmit}>
        <DialogTitle sx={{ fontWeight: 600 }}>{tx("Add User Directly")}</DialogTitle>
        <DialogContent sx={{ display: "flex", flexDirection: "column", gap: 2, pt: 1 }}>
          {error ? <Alert severity="error">{error}</Alert> : null}

          <TextField
            label={tx("Username")}
            required
            fullWidth
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="e.g. alex.morgan"
          />

          <TextField
            label={tx("Email Address")}
            type="email"
            required
            fullWidth
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="alex@company.com"
          />

          <TextField
            label={tx("Initial Password")}
            type="password"
            required
            fullWidth
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            helperText={tx("Initial temporary password for first sign-in.")}
          />

          <TextField
            select
            label={tx("Organization")}
            fullWidth
            value={organizationId}
            onChange={(e) => setOrganizationId(e.target.value)}
          >
            {organizations.map((org) => (
              <MenuItem key={org.id} value={org.id}>
                {org.name}
              </MenuItem>
            ))}
          </TextField>

          {roles.length > 0 ? (
            <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1.5 }}>
              <TextField
                select
                label={tx("Initial Role (Optional)")}
                value={initialRoleId}
                onChange={(e) => setInitialRoleId(e.target.value)}
              >
                <MenuItem value="">{tx("None")}</MenuItem>
                {roles.map((r) => (
                  <MenuItem key={r.id} value={r.id}>
                    {r.name}
                  </MenuItem>
                ))}
              </TextField>

              <TextField
                select
                label={tx("Role Scope")}
                value={scope}
                onChange={(e) => setScope(e.target.value)}
                disabled={!initialRoleId}
              >
                <MenuItem value="local">{tx("This organization only")}</MenuItem>
                <MenuItem value="subtree">{tx("This organization and descendants")}</MenuItem>
              </TextField>
            </Box>
          ) : null}
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={onClose} disabled={saving} sx={{ textTransform: "none" }}>
            {tx("Cancel")}
          </Button>
          <Button
            type="submit"
            variant="contained"
            disabled={saving || !username.trim() || !email.trim() || !password}
            sx={{ textTransform: "none" }}
          >
            {saving ? tx("Creating…") : tx("Create User")}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function UserDetailDrawer({
  realm,
  userId,
  rootOrgId,
  roles,
  organizations,
  canManage,
  onClose,
  onUpdated,
  onDeleted,
}: {
  realm: string;
  userId: string;
  rootOrgId: string;
  roles: RoleSummary[];
  organizations: OrganizationNode[];
  canManage: boolean;
  onClose: () => void;
  onUpdated: (msg: string) => Promise<void>;
  onDeleted: (username: string) => Promise<void>;
}) {
  const tx = useText();
  const [detail, setDetail] = useState<UserDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState(0);
  const [actionBusy, setActionBusy] = useState(false);

  // Grant role state
  const [grantRoleId, setGrantRoleId] = useState(roles[0]?.id ?? "");
  const [grantOrgId, setGrantOrgId] = useState(rootOrgId);
  const [grantScope, setGrantScope] = useState("local");

  // Transfer membership state
  const [transferSourceOrg, setTransferSourceOrg] = useState(rootOrgId);
  const [transferTargetOrg, setTransferTargetOrg] = useState("");

  // Add membership state
  const [addOrgId, setAddOrgId] = useState("");

  // Required action state
  const [reqAction, setReqAction] = useState("UPDATE_PASSWORD");

  const fetchUser = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api<UserDetail>(
        `/realms/${realm}/admin-api/orgs/${rootOrgId}/users/${userId}`,
      );
      setDetail(data);
      if (data.memberships.length > 0) {
        setGrantOrgId(data.memberships[0].organization_id);
        setTransferSourceOrg((prev) =>
          data.memberships.some((m) => m.organization_id === prev)
            ? prev
            : data.memberships[0].organization_id,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load user details");
    } finally {
      setLoading(false);
    }
  }, [realm, rootOrgId, userId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount
    void fetchUser();
  }, [fetchUser]);

  const toggleEnabled = async () => {
    if (!detail) return;
    setActionBusy(true);
    setError("");
    try {
      await api(`/realms/${realm}/admin-api/orgs/${rootOrgId}/users/${userId}/enabled`, {
        method: "PUT",
        body: JSON.stringify({ enabled: !detail.enabled }),
      });
      await fetchUser();
      await onUpdated(
        detail.enabled
          ? `User ${detail.username} disabled.`
          : `User ${detail.username} enabled.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to toggle status");
    } finally {
      setActionBusy(false);
    }
  };

  const [editing, setEditing] = useState(false);
  const saveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!detail) return;
    const form = new FormData(event.currentTarget);
    const field = (name: string) => String(form.get(name) ?? "").trim();
    setActionBusy(true);
    setError("");
    try {
      await api(`/realms/${realm}/admin-api/orgs/${rootOrgId}/users/${userId}`, {
        method: "PATCH",
        body: JSON.stringify({
          username: field("username"),
          email: field("email"),
          first_name: field("first_name"),
          last_name: field("last_name"),
        }),
      });
      setEditing(false);
      await fetchUser();
      await onUpdated(`User ${field("username")} updated.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update user");
    } finally {
      setActionBusy(false);
    }
  };

  const setVerified = async (verified: boolean) => {
    if (!detail) return;
    if (
      !window.confirm(
        verified
          ? `Mark ${detail.email} as verified without the emailed link? This is recorded in the audit log.`
          : `Mark ${detail.email ?? detail.username} as not verified? This is recorded in the audit log.`,
      )
    ) {
      return;
    }
    setActionBusy(true);
    setError("");
    try {
      await api(`/realms/${realm}/admin-api/orgs/${rootOrgId}/users/${userId}/email-verified`, {
        method: "PUT",
        body: JSON.stringify({ verified }),
      });
      await fetchUser();
      await onUpdated(
        verified
          ? `Email for ${detail.username} marked verified.`
          : `Email for ${detail.username} marked not verified.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to change verification");
    } finally {
      setActionBusy(false);
    }
  };

  const endSessions = async () => {
    if (!detail) return;
    setActionBusy(true);
    setError("");
    try {
      await api(`/realms/${realm}/admin-api/orgs/${rootOrgId}/users/${userId}/sessions`, {
        method: "DELETE",
      });
      await fetchUser();
      await onUpdated(`All sessions for ${detail.username} terminated.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to end sessions");
    } finally {
      setActionBusy(false);
    }
  };

  const resendVerification = async () => {
    if (!detail) return;
    setActionBusy(true);
    setError("");
    try {
      await api(
        `/realms/${realm}/admin-api/orgs/${rootOrgId}/users/${userId}/verification`,
        { method: "POST" },
      );
      await onUpdated(`Verification email sent to ${detail.email}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send verification");
    } finally {
      setActionBusy(false);
    }
  };

  const addRequiredAction = async () => {
    if (!detail || !reqAction) return;
    setActionBusy(true);
    setError("");
    try {
      await api(
        `/realms/${realm}/admin-api/orgs/${rootOrgId}/users/${userId}/required-actions`,
        {
          method: "POST",
          body: JSON.stringify({ action: reqAction }),
        },
      );
      await fetchUser();
      await onUpdated(
        `Action "${ACTION_LABELS[reqAction] ?? reqAction}" added for ${detail.username}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add required action");
    } finally {
      setActionBusy(false);
    }
  };

  const deleteUser = async () => {
    if (!detail) return;
    if (
      !confirm(
        `Are you sure you want to permanently delete user "${detail.username}"? All memberships, role assignments, and sessions will be removed.`,
      )
    ) {
      return;
    }
    setActionBusy(true);
    setError("");
    try {
      await api(`/realms/${realm}/admin-api/orgs/${rootOrgId}/users/${userId}`, {
        method: "DELETE",
      });
      await onDeleted(detail.username);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete user");
      setActionBusy(false);
    }
  };

  const grantRole = async (e: FormEvent) => {
    e.preventDefault();
    if (!grantRoleId || !grantOrgId) return;
    setActionBusy(true);
    setError("");
    try {
      await api(`/realms/${realm}/admin-api/role-assignments`, {
        method: "POST",
        body: JSON.stringify({
          user_id: userId,
          role_id: grantRoleId,
          organization_id: grantOrgId,
          scope: grantScope,
        }),
      });
      await fetchUser();
      await onUpdated("Role granted to user.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to grant role");
    } finally {
      setActionBusy(false);
    }
  };

  const revokeRole = async (assignmentId: string) => {
    setActionBusy(true);
    setError("");
    try {
      await api(`/realms/${realm}/admin-api/role-assignments/${assignmentId}`, {
        method: "DELETE",
      });
      await fetchUser();
      await onUpdated("Role revoked from user.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke role");
    } finally {
      setActionBusy(false);
    }
  };

  const memberOrgIds = useMemo(
    () => new Set(detail?.memberships.map((m) => m.organization_id) ?? []),
    [detail?.memberships],
  );

  const availableAddOrgs = useMemo(
    () => organizations.filter((o) => !memberOrgIds.has(o.id)),
    [memberOrgIds, organizations],
  );

  const availableTransferTargets = useMemo(
    () => organizations.filter((o) => o.id !== transferSourceOrg),
    [organizations, transferSourceOrg],
  );

  const removeMembership = async (orgId: string, orgName: string) => {
    if (!detail) return;
    if (
      !confirm(
        `Are you sure you want to remove user "${detail.username}" from organization "${orgName}"?`,
      )
    ) {
      return;
    }
    setActionBusy(true);
    setError("");
    try {
      await api(
        `/realms/${realm}/admin-api/orgs/${rootOrgId}/users/${userId}/memberships/${orgId}`,
        { method: "DELETE" },
      );
      await fetchUser();
      await onUpdated(`User "${detail.username}" removed from "${orgName}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove user from organization");
    } finally {
      setActionBusy(false);
    }
  };

  const addMembership = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail || !addOrgId) return;
    setActionBusy(true);
    setError("");
    try {
      await api(`/realms/${realm}/admin-api/orgs/${rootOrgId}/users/${userId}/memberships`, {
        method: "POST",
        body: JSON.stringify({ organization_id: addOrgId }),
      });
      await fetchUser();
      setAddOrgId("");
      await onUpdated(`User "${detail.username}" added to organization.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add user to organization");
    } finally {
      setActionBusy(false);
    }
  };

  const transferMembership = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail || !transferTargetOrg || !transferSourceOrg) return;
    setActionBusy(true);
    setError("");
    try {
      await api(
        `/realms/${realm}/admin-api/orgs/${transferSourceOrg}/users/${userId}/transfer`,
        {
          method: "POST",
          body: JSON.stringify({
            expected_source_organization_id: transferSourceOrg,
            destination_organization_id: transferTargetOrg,
          }),
        },
      );
      await fetchUser();
      setTransferTargetOrg("");
      await onUpdated("User organization changed successfully.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to change organization");
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <Drawer
      anchor="right"
      open
      onClose={onClose}
      slotProps={{
        paper: {
          sx: {
            width: { xs: "100%", sm: 560 },
            p: 3,
            backgroundColor: identityColors.background,
            display: "flex",
            flexDirection: "column",
          },
        },
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", mb: 2 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
          <Avatar
            sx={{
              width: 36,
              height: 36,
              fontSize: "1rem",
              backgroundColor: detail?.enabled
                ? identityColors.primaryLight
                : identityColors.surface,
              color: detail?.enabled ? identityColors.primaryDark : identityColors.muted,
              border: `1px solid ${identityColors.border}`,
            }}
          >
            {detail?.username.charAt(0).toUpperCase()}
          </Avatar>
          <Box>
            <Typography variant="h6" sx={{ fontWeight: 600, color: identityColors.ink, lineHeight: 1.2 }}>
              {detail ? detail.username : tx("User Details")}
            </Typography>
            <Typography variant="caption" sx={{ color: identityColors.muted }}>
              {detail?.email ?? tx("No email")}
            </Typography>
          </Box>
          {detail?.enabled ? (
            <Chip size="small" label={tx("Active")} color="success" sx={{ height: 20, fontSize: "0.7rem", ml: 1 }} />
          ) : (
            <Chip size="small" label={tx("Disabled")} color="error" sx={{ height: 20, fontSize: "0.7rem", ml: 1 }} />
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
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, mb: 2 }}>
            {canManage ? (
              <Button
                size="small"
                variant="outlined"
                onClick={toggleEnabled}
                disabled={actionBusy}
                sx={{ textTransform: "none" }}
              >
                {detail.enabled ? tx("Disable User") : tx("Enable User")}
              </Button>
            ) : null}
            <Button
              size="small"
              variant="outlined"
              startIcon={<LogoutRounded fontSize="small" />}
              onClick={endSessions}
              disabled={actionBusy}
              sx={{ textTransform: "none" }}
            >
              {tx("Sign out everywhere")}
            </Button>
            {detail.email && !detail.email_verified && canManage ? (
              <Button
                size="small"
                variant="outlined"
                startIcon={<MarkEmailReadRounded fontSize="small" />}
                onClick={resendVerification}
                disabled={actionBusy}
                sx={{ textTransform: "none" }}
              >
                {tx("Resend Verification")}
              </Button>
            ) : null}
            {detail.email && canManage ? (
              <Button
                size="small"
                variant="outlined"
                onClick={() => void setVerified(!detail.email_verified)}
                disabled={actionBusy}
                sx={{ textTransform: "none" }}
              >
                {detail.email_verified ? tx("Mark Not Verified") : tx("Mark Verified")}
              </Button>
            ) : null}
            {canManage ? (
              <Button
                size="small"
                variant="outlined"
                startIcon={<EditRounded fontSize="small" />}
                onClick={() => {
                  setTab(0);
                  setEditing(true);
                }}
                disabled={actionBusy || editing}
                sx={{ textTransform: "none" }}
              >
                {tx("Edit Profile")}
              </Button>
            ) : null}
            {canManage ? (
              <Button
                size="small"
                color="error"
                variant="outlined"
                startIcon={<DeleteOutlineRounded fontSize="small" />}
                onClick={deleteUser}
                disabled={actionBusy}
                sx={{ textTransform: "none" }}
              >
                {tx("Delete")}
              </Button>
            ) : null}
          </Box>

          <Tabs
            value={tab}
            onChange={(_, val) => setTab(val)}
            sx={{ borderBottom: `1px solid ${identityColors.border}`, mb: 2.5 }}
          >
            <Tab label={tx("Overview & Security")} sx={{ textTransform: "none" }} />
            <Tab
              label={`${tx("Roles")} (${detail.assignments.length})`}
              sx={{ textTransform: "none" }}
            />
            <Tab
              label={`${tx("Organizations")} (${detail.memberships.length})`}
              sx={{ textTransform: "none" }}
            />
          </Tabs>

          {tab === 0 ? (
            <Box sx={{ display: "flex", flexDirection: "column", gap: 2.5, flex: 1, overflowY: "auto" }}>
              {editing ? (
                <Box
                  component="form"
                  onSubmit={saveProfile}
                  aria-label={tx("Edit Profile")}
                  sx={{
                    p: 2,
                    borderRadius: "10px",
                    border: `1px solid ${identityColors.border}`,
                    backgroundColor: identityColors.paper,
                    display: "grid",
                    gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" },
                    gap: 1.5,
                  }}
                >
                  <TextField
                    name="username"
                    label={tx("Username")}
                    size="small"
                    required
                    defaultValue={detail.username}
                    slotProps={{ htmlInput: { maxLength: 200 } }}
                  />
                  <TextField
                    name="email"
                    type="email"
                    label={tx("Email")}
                    size="small"
                    defaultValue={detail.email ?? ""}
                    helperText={tx("Changing the address makes it unverified.")}
                    slotProps={{ htmlInput: { maxLength: 254 } }}
                  />
                  <TextField
                    name="first_name"
                    label={tx("First Name")}
                    size="small"
                    defaultValue={detail.first_name ?? ""}
                    slotProps={{ htmlInput: { maxLength: 100 } }}
                  />
                  <TextField
                    name="last_name"
                    label={tx("Last Name")}
                    size="small"
                    defaultValue={detail.last_name ?? ""}
                    slotProps={{ htmlInput: { maxLength: 100 } }}
                  />
                  <Box sx={{ gridColumn: "1 / -1", display: "flex", justifyContent: "flex-end", gap: 1 }}>
                    <Button onClick={() => setEditing(false)} disabled={actionBusy} sx={{ textTransform: "none" }}>
                      {tx("Cancel")}
                    </Button>
                    <Button type="submit" variant="contained" disabled={actionBusy} sx={{ textTransform: "none" }}>
                      {tx("Save Changes")}
                    </Button>
                  </Box>
                </Box>
              ) : null}
              <Box
                sx={{
                  p: 2,
                  borderRadius: "10px",
                  border: `1px solid ${identityColors.border}`,
                  backgroundColor: identityColors.paper,
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: 1.5,
                }}
              >
                <Box>
                  <Typography variant="caption" sx={{ color: identityColors.muted }}>
                    {tx("Full Name")}
                  </Typography>
                  <Typography variant="body2" sx={{ fontWeight: 600, color: identityColors.ink }}>
                    {[detail.first_name, detail.last_name].filter(Boolean).join(" ") || tx("—")}
                  </Typography>
                </Box>
                <Box>
                  <Typography variant="caption" sx={{ color: identityColors.muted }}>
                    {tx("Email Verification")}
                  </Typography>
                  <Typography variant="body2" sx={{ fontWeight: 600, color: identityColors.ink }}>
                    {detail.email_verified ? tx("Verified") : tx("Not Verified")}
                  </Typography>
                </Box>
                <Box>
                  <Typography variant="caption" sx={{ color: identityColors.muted }}>
                    {tx("Authenticator (TOTP)")}
                  </Typography>
                  <Typography variant="body2" sx={{ fontWeight: 600, color: identityColors.ink }}>
                    {detail.totp ? tx("Configured") : tx("Not Configured")}
                  </Typography>
                </Box>
                <Box>
                  <Typography variant="caption" sx={{ color: identityColors.muted }}>
                    {tx("Active Sessions")}
                  </Typography>
                  <Typography variant="body2" sx={{ fontWeight: 600, color: identityColors.ink }}>
                    {detail.active_sessions}
                  </Typography>
                </Box>
              </Box>

              {canManage ? (
                <Box
                  sx={{
                    p: 2,
                    borderRadius: "10px",
                    border: `1px solid ${identityColors.border}`,
                    backgroundColor: identityColors.paper,
                  }}
                >
                  <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 1, color: identityColors.ink }}>
                    {tx("Pending Required Actions")}
                  </Typography>
                  {detail.required_actions.length === 0 ? (
                    <Typography variant="body2" sx={{ color: identityColors.muted, mb: 1.5 }}>
                      {tx("No required actions pending for this user.")}
                    </Typography>
                  ) : (
                    <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.75, mb: 1.5 }}>
                      {detail.required_actions.map((act) => (
                        <Chip
                          key={act}
                          label={ACTION_LABELS[act] ?? act}
                          color="warning"
                          size="small"
                        />
                      ))}
                    </Box>
                  )}

                  <Box sx={{ display: "flex", gap: 1 }}>
                    <TextField
                      select
                      size="small"
                      fullWidth
                      label={tx("Ask User To")}
                      value={reqAction}
                      onChange={(e) => setReqAction(e.target.value)}
                    >
                      {Object.entries(ACTION_LABELS).map(([key, label]) => (
                        <MenuItem key={key} value={key}>
                          {tx(label)}
                        </MenuItem>
                      ))}
                    </TextField>
                    <Button
                      variant="contained"
                      size="small"
                      disabled={actionBusy}
                      onClick={addRequiredAction}
                      sx={{ textTransform: "none", flexShrink: 0 }}
                    >
                      {tx("Require")}
                    </Button>
                  </Box>
                </Box>
              ) : null}
            </Box>
          ) : tab === 1 ? (
            <Box sx={{ display: "flex", flexDirection: "column", gap: 2.5, flex: 1, overflowY: "auto" }}>
              <Box>
                <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 1, color: identityColors.ink }}>
                  {tx("Direct Role Assignments")}
                </Typography>
                {detail.assignments.length === 0 ? (
                  <Typography variant="body2" sx={{ color: identityColors.muted }}>
                    {tx("No roles have been granted to this user.")}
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
                            {asgn.role}
                          </Typography>
                          <Typography sx={{ fontSize: "0.75rem", color: identityColors.muted }}>
                            {asgn.organization} ·{" "}
                            {asgn.scope === "subtree"
                              ? tx("This organization and descendants")
                              : tx("This organization only")}
                          </Typography>
                        </Box>
                        {canManage ? (
                          <Button
                            size="small"
                            color="error"
                            onClick={() => revokeRole(asgn.id)}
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
              </Box>

              {canManage && roles.length > 0 ? (
                <Box
                  component="form"
                  onSubmit={grantRole}
                  sx={{
                    p: 2,
                    borderRadius: "10px",
                    border: `1px solid ${identityColors.border}`,
                    backgroundColor: identityColors.paper,
                    display: "flex",
                    flexDirection: "column",
                    gap: 1.5,
                  }}
                >
                  <Typography variant="subtitle2" sx={{ fontWeight: 600, color: identityColors.ink }}>
                    {tx("Grant New Role")}
                  </Typography>

                  <TextField
                    select
                    size="small"
                    label={tx("Role")}
                    value={grantRoleId}
                    onChange={(e) => setGrantRoleId(e.target.value)}
                  >
                    {roles.map((r) => (
                      <MenuItem key={r.id} value={r.id}>
                        {r.name}
                      </MenuItem>
                    ))}
                  </TextField>

                  <TextField
                    select
                    size="small"
                    label={tx("In Organization")}
                    value={grantOrgId}
                    onChange={(e) => setGrantOrgId(e.target.value)}
                  >
                    {detail.memberships.map((m) => (
                      <MenuItem key={m.organization_id} value={m.organization_id}>
                        {m.name}
                      </MenuItem>
                    ))}
                  </TextField>

                  <TextField
                    select
                    size="small"
                    label={tx("Scope")}
                    value={grantScope}
                    onChange={(e) => setGrantScope(e.target.value)}
                  >
                    <MenuItem value="local">{tx("This organization only")}</MenuItem>
                    <MenuItem value="subtree">{tx("This organization and descendants")}</MenuItem>
                  </TextField>

                  <Button
                    type="submit"
                    variant="contained"
                    disabled={actionBusy || !grantRoleId || !grantOrgId}
                    sx={{ textTransform: "none", alignSelf: "flex-end" }}
                  >
                    {actionBusy ? tx("Granting…") : tx("Grant Role")}
                  </Button>
                </Box>
              ) : null}
            </Box>
          ) : (
            <Box sx={{ display: "flex", flexDirection: "column", gap: 2.5, flex: 1, overflowY: "auto" }}>
              <Box>
                <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 1, color: identityColors.ink }}>
                  {tx("Current Memberships")}
                </Typography>
                {detail.memberships.length === 0 ? (
                  <Typography variant="body2" sx={{ color: identityColors.muted }}>
                    {tx("This user is not currently a member of any organization.")}
                  </Typography>
                ) : (
                  <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
                    {detail.memberships.map((m) => (
                      <Box
                        key={m.organization_id}
                        sx={{
                          p: 1.5,
                          borderRadius: "8px",
                          backgroundColor: identityColors.paper,
                          border: `1px solid ${identityColors.border}`,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 1,
                        }}
                      >
                        <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                          <ApartmentRounded fontSize="small" sx={{ color: identityColors.muted }} />
                          <Typography sx={{ fontWeight: 600, fontSize: "0.875rem", color: identityColors.ink }}>
                            {m.name}
                          </Typography>
                        </Box>
                        {canManage ? (
                          <Button
                            size="small"
                            color="error"
                            variant="outlined"
                            disabled={actionBusy}
                            onClick={() => removeMembership(m.organization_id, m.name)}
                            sx={{ textTransform: "none", fontSize: "0.75rem", py: 0.25 }}
                          >
                            {tx("Remove")}
                          </Button>
                        ) : null}
                      </Box>
                    ))}
                  </Box>
                )}
              </Box>

              {canManage && detail.memberships.length > 0 && organizations.length > 1 ? (
                <Box
                  component="form"
                  onSubmit={transferMembership}
                  sx={{
                    p: 2,
                    borderRadius: "10px",
                    border: `1px solid ${identityColors.border}`,
                    backgroundColor: identityColors.paper,
                    display: "flex",
                    flexDirection: "column",
                    gap: 1.5,
                  }}
                >
                  <Typography variant="subtitle2" sx={{ fontWeight: 600, color: identityColors.ink }}>
                    {tx("Change Organization")}
                  </Typography>

                  {detail.memberships.length > 1 ? (
                    <TextField
                      select
                      size="small"
                      label={tx("From Organization")}
                      value={transferSourceOrg}
                      onChange={(e) => {
                        setTransferSourceOrg(e.target.value);
                        setTransferTargetOrg("");
                      }}
                    >
                      {detail.memberships.map((m) => (
                        <MenuItem key={m.organization_id} value={m.organization_id}>
                          {m.name}
                        </MenuItem>
                      ))}
                    </TextField>
                  ) : null}

                  <TextField
                    select
                    size="small"
                    label={tx("To Organization")}
                    value={transferTargetOrg}
                    onChange={(e) => setTransferTargetOrg(e.target.value)}
                  >
                    <MenuItem value="" disabled>
                      {tx("Select destination organization…")}
                    </MenuItem>
                    {availableTransferTargets.map((o) => (
                      <MenuItem key={o.id} value={o.id}>
                        {o.name}
                      </MenuItem>
                    ))}
                  </TextField>

                  <Button
                    type="submit"
                    variant="contained"
                    disabled={actionBusy || !transferTargetOrg || transferTargetOrg === transferSourceOrg}
                    sx={{ textTransform: "none", alignSelf: "flex-end" }}
                  >
                    {actionBusy ? tx("Transferring…") : tx("Change Organization")}
                  </Button>
                </Box>
              ) : null}

              {canManage && availableAddOrgs.length > 0 ? (
                <Box
                  component="form"
                  onSubmit={addMembership}
                  sx={{
                    p: 2,
                    borderRadius: "10px",
                    border: `1px solid ${identityColors.border}`,
                    backgroundColor: identityColors.paper,
                    display: "flex",
                    flexDirection: "column",
                    gap: 1.5,
                  }}
                >
                  <Typography variant="subtitle2" sx={{ fontWeight: 600, color: identityColors.ink }}>
                    {tx("Add to Organization")}
                  </Typography>

                  <TextField
                    select
                    size="small"
                    label={tx("Select Organization")}
                    value={addOrgId}
                    onChange={(e) => setAddOrgId(e.target.value)}
                  >
                    <MenuItem value="" disabled>
                      {tx("Choose organization…")}
                    </MenuItem>
                    {availableAddOrgs.map((o) => (
                      <MenuItem key={o.id} value={o.id}>
                        {o.name}
                      </MenuItem>
                    ))}
                  </TextField>

                  <Button
                    type="submit"
                    variant="outlined"
                    disabled={actionBusy || !addOrgId}
                    sx={{ textTransform: "none", alignSelf: "flex-end" }}
                  >
                    {actionBusy ? tx("Adding…") : tx("Add to Organization")}
                  </Button>
                </Box>
              ) : null}
            </Box>
          )}
        </>
      )}
    </Drawer>
  );
}
