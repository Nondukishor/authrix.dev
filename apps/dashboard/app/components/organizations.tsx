"use client";

import { useText } from "@identity/i18n/text";
import { identityColors } from "@identity/ui/tokens";
import AddRounded from "@mui/icons-material/AddRounded";
import SubdirectoryArrowRightRounded from "@mui/icons-material/SubdirectoryArrowRightRounded";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
} from "@mui/material";
import { type FormEvent, type ReactNode, useMemo, useState } from "react";
import { api } from "@/lib/buyer-api";

export type OrganizationNode = { id: string; name: string; depth: number; parent_id: string | null };

type Row = OrganizationNode & { parentName: string | null; children: number };

/** Depth-first order, so every sub-organization sits directly under its parent. */
function treeRows(organizations: OrganizationNode[]): Row[] {
  const byId = new Map(organizations.map((org) => [org.id, org]));
  const children = new Map<string | null, OrganizationNode[]>();
  for (const org of organizations) {
    const parent = org.parent_id && byId.has(org.parent_id) ? org.parent_id : null;
    children.set(parent, [...(children.get(parent) ?? []), org]);
  }
  const rows: Row[] = [];
  const visit = (parent: string | null) => {
    for (const org of [...(children.get(parent) ?? [])].sort((a, b) => a.name.localeCompare(b.name))) {
      rows.push({
        ...org,
        parentName: org.parent_id ? (byId.get(org.parent_id)?.name ?? null) : null,
        children: children.get(org.id)?.length ?? 0,
      });
      visit(org.id);
    }
  };
  visit(null);
  return rows;
}

export function OrganizationsPage({
  realm,
  organizations,
  rootId,
  canManage,
  reload,
  administration,
}: {
  realm: string;
  organizations: OrganizationNode[];
  /** The organization the caller administers; new organizations default to it as parent. */
  rootId: string;
  canManage: boolean;
  reload: () => Promise<void>;
  administration?: ReactNode;
}) {
  const tx = useText();
  const rows = useMemo(() => treeRows(organizations), [organizations]);
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState("");

  return (
    <Box
      component="section"
      aria-labelledby="organizations-heading"
      sx={{
        borderRadius: "16px",
        border: `1px solid ${identityColors.border}`,
        backgroundColor: identityColors.paper,
        p: 2.5,
      }}
    >
      <Box
        sx={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 2,
        }}
      >
        <Box>
          <Box
            component="h2"
            id="organizations-heading"
            sx={{ fontSize: "1.125rem", fontWeight: 600, color: identityColors.ink }}
          >
            {tx("Organizations")}
          </Box>
          <Box component="p" sx={{ mt: 0.5, fontSize: "0.875rem", color: identityColors.muted }}>
            {tx("Organizations and their sub-organizations, in hierarchy order.")}
          </Box>
        </Box>
        {canManage ? (
          <Button variant="contained" startIcon={<AddRounded />} onClick={() => setOpen(true)}>
            {tx("Create organization")}
          </Button>
        ) : null}
      </Box>
      {notice ? (
        <Alert severity="success" role="status" sx={{ mt: 2 }} onClose={() => setNotice("")}>
          {tx(notice)}
        </Alert>
      ) : null}
      {rows.length === 0 ? (
        <Box component="p" sx={{ mt: 3, fontSize: "0.875rem", color: identityColors.muted }}>
          {tx("No organizations are visible to your account.")}
        </Box>
      ) : (
        <TableContainer sx={{ mt: 2.5 }}>
          <Table size="small" aria-label={tx("Organizations")}>
            <TableHead>
              <TableRow>
                <TableCell>{tx("Organization")}</TableCell>
                <TableCell>{tx("Parent")}</TableCell>
                <TableCell align="right">{tx("Sub-organizations")}</TableCell>
                <TableCell align="right">{tx("Level")}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id} hover>
                  <TableCell component="th" scope="row">
                    <Box
                      sx={{ display: "flex", alignItems: "center", gap: 0.75 }}
                      style={{ paddingLeft: `${Math.min(row.depth, 8) * 20}px` }}
                    >
                      {row.depth > 0 ? (
                        <SubdirectoryArrowRightRounded
                          fontSize="small"
                          aria-hidden
                          sx={{ color: identityColors.muted }}
                        />
                      ) : null}
                      <Box component="span" sx={{ fontWeight: row.depth === 0 ? 600 : 500 }}>
                        {row.name}
                      </Box>
                    </Box>
                  </TableCell>
                  <TableCell sx={{ color: identityColors.muted }}>{row.parentName ?? "—"}</TableCell>
                  <TableCell align="right">{row.children}</TableCell>
                  <TableCell align="right">{row.depth + 1}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {administration}
      {open ? (
        <CreateOrganizationDialog
          realm={realm}
          rows={rows}
          rootId={rootId}
          onClose={() => setOpen(false)}
          onCreated={async (name) => {
            setOpen(false);
            setNotice(`Organization “${name}” created.`);
            await reload();
          }}
        />
      ) : null}
    </Box>
  );
}

function CreateOrganizationDialog({
  realm,
  rows,
  rootId,
  onClose,
  onCreated,
}: {
  realm: string;
  rows: Row[];
  rootId: string;
  onClose: () => void;
  onCreated: (name: string) => Promise<void>;
}) {
  const tx = useText();
  const [name, setName] = useState("");
  const [parent, setParent] = useState(
    rows.some((row) => row.id === rootId) ? rootId : (rows[0]?.id ?? rootId),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const trimmed = name.trim();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!trimmed) return;
    setSaving(true);
    setError("");
    try {
      await api(`/realms/${realm}/admin-api/orgs/${parent}/lifecycle`, {
        method: "POST",
        body: JSON.stringify({ action: "create", name: trimmed }),
      });
      await onCreated(trimmed);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The organization could not be created.");
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onClose={saving ? undefined : onClose}
      fullWidth
      maxWidth="sm"
      aria-labelledby="create-organization-title"
    >
      <Box component="form" onSubmit={submit}>
        <DialogTitle id="create-organization-title">{tx("Create organization")}</DialogTitle>
        <DialogContent sx={{ display: "grid", gap: 2.5, pt: "8px !important" }}>
          <TextField
            label={tx("Organization name")}
            value={name}
            onChange={(event) => setName(event.target.value)}
            required
            autoFocus
            slotProps={{ htmlInput: { maxLength: 200 } }}
          />
          <TextField
            select
            label={tx("Parent organization")}
            value={parent}
            onChange={(event) => setParent(event.target.value)}
            helperText={tx("The new organization becomes a sub-organization of this one.")}
          >
            {rows.map((row) => (
              <MenuItem key={row.id} value={row.id}>
                {"  ".repeat(Math.min(row.depth, 8))}
                {row.name}
              </MenuItem>
            ))}
          </TextField>
          {error ? <Alert severity="error">{tx(error)}</Alert> : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={saving}>
            {tx("Cancel")}
          </Button>
          <Button type="submit" variant="contained" disabled={saving || !trimmed}>
            {saving ? tx("Creating…") : tx("Create organization")}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
