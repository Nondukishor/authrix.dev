"use client";

import { useText } from "@identity/i18n/text";
import PersonAddAlt1Rounded from "@mui/icons-material/PersonAddAlt1Rounded";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  TextField,
} from "@mui/material";
import { type FormEvent, useEffect, useState } from "react";
import { api, DashboardError } from "@/lib/buyer-api";
import type { OrganizationNode } from "./organizations";

type AssignableRole = { id: string; name: string; permissions: string[]; subtree_allowed: boolean };

/** Header button that invites a person into an organization with a role. */
export function InviteUser({
  realm,
  organizations,
  rootId,
  onInvited,
}: {
  realm: string;
  organizations: OrganizationNode[];
  rootId: string;
  onInvited: () => Promise<void>;
}) {
  const tx = useText();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState("");
  return (
    <>
      <Button variant="contained" startIcon={<PersonAddAlt1Rounded />} onClick={() => setOpen(true)}>
        {tx("Invite user")}
      </Button>
      {notice ? (
        <Alert severity="success" role="status" onClose={() => setNotice("")} sx={{ flexBasis: "100%" }}>
          {tx(notice)}
        </Alert>
      ) : null}
      {open ? (
        <InviteDialog
          realm={realm}
          organizations={organizations}
          rootId={rootId}
          onClose={() => setOpen(false)}
          onInvited={async (email) => {
            setOpen(false);
            setNotice(`Invitation sent to ${email}. The link expires in 7 days.`);
            await onInvited();
          }}
        />
      ) : null}
    </>
  );
}

function InviteDialog({
  realm,
  organizations,
  rootId,
  onClose,
  onInvited,
}: {
  realm: string;
  organizations: OrganizationNode[];
  rootId: string;
  onClose: () => void;
  onInvited: (email: string) => Promise<void>;
}) {
  const tx = useText();
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [organization, setOrganization] = useState(
    organizations.some((org) => org.id === rootId) ? rootId : (organizations[0]?.id ?? rootId),
  );
  // Roles are tagged with the organization they were loaded for, so a stale list never shows.
  const [loaded, setLoaded] = useState<{
    organization: string;
    roles: AssignableRole[];
    error: string;
  } | null>(null);
  const [chosenRole, setChosenRole] = useState("");
  const [subtree, setSubtree] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // The roles an inviter may grant depend on what they hold in the chosen organization.
  useEffect(() => {
    const controller = new AbortController();
    api<AssignableRole[]>(`/realms/${realm}/admin-api/orgs/${organization}/roles`, {}, controller.signal)
      .then((available) => setLoaded({ organization, roles: available, error: "" }))
      .catch((reason: unknown) => {
        if (reason instanceof DOMException && reason.name === "AbortError") return;
        setLoaded({
          organization,
          roles: [],
          error:
            reason instanceof DashboardError && reason.status === 403
              ? "You cannot assign roles in this organization."
              : "Roles could not be loaded.",
        });
      });
    return () => controller.abort();
  }, [realm, organization]);

  const current = loaded?.organization === organization ? loaded : null;
  const roles = current?.roles ?? null;
  const rolesError = current?.error ?? "";
  const selected = roles?.find((item) => item.id === chosenRole) ?? roles?.[0];
  const role = selected?.id ?? "";
  const ready = email.trim() !== "" && Boolean(selected) && !saving;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready) return;
    setSaving(true);
    setError("");
    try {
      await api(`/realms/${realm}/admin-api/orgs/${organization}/invitations`, {
        method: "POST",
        body: JSON.stringify({
          email: email.trim(),
          ...(username.trim() ? { username: username.trim() } : {}),
          role_id: role,
          scope: subtree && selected?.subtree_allowed ? "subtree" : "local",
        }),
      });
      await onInvited(email.trim());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The invitation could not be sent.");
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onClose={saving ? undefined : onClose}
      fullWidth
      maxWidth="sm"
      aria-labelledby="invite-user-title"
    >
      <Box component="form" onSubmit={submit}>
        <DialogTitle id="invite-user-title">{tx("Invite user")}</DialogTitle>
        <DialogContent sx={{ display: "grid", gap: 2.5 }}>
          <DialogContentText>
            {tx(
              "We email a link that lets them choose their own password. It expires in 7 days and also verifies their email address.",
            )}
          </DialogContentText>
          <TextField
            label={tx("Email address")}
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
            autoFocus
            autoComplete="off"
            slotProps={{ htmlInput: { maxLength: 254 } }}
          />
          <TextField
            label={tx("Username (optional)")}
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            helperText={tx("Defaults to the email address.")}
            autoComplete="off"
            slotProps={{ htmlInput: { maxLength: 200 } }}
          />
          <TextField
            select
            label={tx("Organization")}
            value={organization}
            onChange={(event) => {
              setOrganization(event.target.value);
              setChosenRole("");
              setSubtree(false);
            }}
          >
            {organizations.map((org) => (
              <MenuItem key={org.id} value={org.id}>
                {"  ".repeat(Math.min(org.depth, 8))}
                {org.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            label={tx("Role")}
            value={role}
            onChange={(event) => {
              setChosenRole(event.target.value);
              setSubtree(false);
            }}
            disabled={!roles || roles.length === 0}
            helperText={
              roles === null
                ? tx("Loading roles…")
                : rolesError
                  ? tx(rolesError)
                  : roles.length === 0
                    ? tx("No role you can grant is available here.")
                    : selected
                      ? `${tx("Permissions")}: ${selected.permissions.join(", ") || "—"}`
                      : undefined
            }
            error={Boolean(rolesError)}
          >
            {(roles ?? []).map((item) => (
              <MenuItem key={item.id} value={item.id}>
                {item.name}
              </MenuItem>
            ))}
          </TextField>
          {selected?.subtree_allowed ? (
            <FormControlLabel
              control={<Checkbox checked={subtree} onChange={(event) => setSubtree(event.target.checked)} />}
              label={tx("Also apply the role to sub-organizations")}
            />
          ) : null}
          {error ? <Alert severity="error">{tx(error)}</Alert> : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={saving}>
            {tx("Cancel")}
          </Button>
          <Button type="submit" variant="contained" disabled={!ready}>
            {saving ? tx("Sending…") : tx("Send invitation")}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
