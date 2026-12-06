"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  FormControl,
  FormControlLabel,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Switch,
  Tab,
  Tabs,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";

interface RealmRep {
  id: string;
  realm: string;
  enabled: boolean;
  displayName?: string;
}

interface UserRep {
  id: string;
  username: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  enabled: boolean;
}

interface GroupRep {
  id: string;
  name: string;
}

interface RoleRep {
  id: string;
  name: string;
  permissions: string[];
}

interface ClientRep {
  id: string;
  clientId: string;
  enabled: boolean;
  publicClient: boolean;
  standardFlowEnabled: boolean;
}

interface FgapPolicyRep {
  id: string;
  resourceType: string;
  resourceId: string;
  scope: string;
  effect: string;
  subjectType: string;
  subjectId: string;
}

interface DeclarativeField {
  name: string;
  label: string;
  kind: "text" | "password" | "url" | "number" | "boolean" | "select" | "multiline";
  required?: boolean;
  placeholder?: string;
  options?: string[];
  defaultValue?: unknown;
}

interface DeclarativeSchemaRep {
  id: string;
  providerType: string;
  name: string;
  title: string;
  description: string;
  fields: DeclarativeField[];
  values: Record<string, unknown>;
}

interface EventRep {
  id: string;
  type: string;
  actorKind: string;
  time: number;
}

type Section = "realm" | "users" | "groups" | "roles" | "clients" | "permissions" | "declarative" | "events";

const STORAGE_KEY = "isauthrisk_admin_v2_token";

export function AdminV2Client({ realm }: { realm: string }) {
  const [section, setSection] = useState<Section>("users");
  const [token, setToken] = useState<string>(() => {
    if (typeof window === "undefined") return "";
    return window.sessionStorage.getItem(STORAGE_KEY) ?? "";
  });
  const [tokenDraft, setTokenDraft] = useState(token);
  const [status, setStatus] = useState<{ kind: "info" | "success" | "error"; text: string } | null>(null);

  const [realmInfo, setRealmInfo] = useState<RealmRep | null>(null);
  const [users, setUsers] = useState<UserRep[]>([]);
  const [groups, setGroups] = useState<GroupRep[]>([]);
  const [roles, setRoles] = useState<RoleRep[]>([]);
  const [clients, setClients] = useState<ClientRep[]>([]);
  const [policies, setPolicies] = useState<FgapPolicyRep[]>([]);
  const [schemas, setSchemas] = useState<DeclarativeSchemaRep[]>([]);
  const [events, setEvents] = useState<EventRep[]>([]);

  const [newUsername, setNewUsername] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newGroupName, setNewGroupName] = useState("");
  const [newRoleName, setNewRoleName] = useState("");
  const [newClientId, setNewClientId] = useState("");
  const [newRedirectUri, setNewRedirectUri] = useState("https://app.example.test/callback");

  const [schemaFormDrafts, setSchemaFormDrafts] = useState<Record<string, Record<string, unknown>>>({});

  const apiBase = `/api-backend/admin/realms/${encodeURIComponent(realm)}`;

  const adminFetch = useCallback(
    async <T,>(path: string, init?: RequestInit): Promise<T> => {
      const headers: Record<string, string> = {
        Accept: "application/json",
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
      };
      if (token.trim()) {
        headers.Authorization = `Bearer ${token.trim()}`;
      }
      const res = await fetch(`${apiBase}${path}`, {
        ...init,
        credentials: "include",
        headers: { ...headers, ...(init?.headers as Record<string, string> | undefined) },
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`${res.status} ${text || res.statusText}`);
      }
      if (res.status === 204) return undefined as T;
      return (await res.json()) as T;
    },
    [apiBase, token],
  );

  const loadSection = useCallback(
    async (target: Section) => {
      try {
        if (target === "realm") {
          setRealmInfo(await adminFetch<RealmRep>(""));
        } else if (target === "users") {
          setUsers(await adminFetch<UserRep[]>("/users"));
        } else if (target === "groups") {
          setGroups(await adminFetch<GroupRep[]>("/groups"));
        } else if (target === "roles") {
          setRoles(await adminFetch<RoleRep[]>("/roles"));
        } else if (target === "clients") {
          setClients(await adminFetch<ClientRep[]>("/clients"));
        } else if (target === "permissions") {
          setPolicies(await adminFetch<FgapPolicyRep[]>("/admin-permissions"));
        } else if (target === "declarative") {
          const list = await adminFetch<DeclarativeSchemaRep[]>("/ui-schemas");
          setSchemas(list);
          setSchemaFormDrafts((prev) => {
            const next = { ...prev };
            for (const s of list) {
              if (!next[s.id]) next[s.id] = { ...s.values };
            }
            return next;
          });
        } else if (target === "events") {
          setEvents(await adminFetch<EventRep[]>("/events?max=50"));
        }
      } catch (err) {
        setStatus({ kind: "error", text: err instanceof Error ? err.message : "Request failed" });
      }
    },
    [adminFetch],
  );

  useEffect(() => {
    let active = true;
    (async () => {
      if (!active) return;
      await loadSection(section);
    })();
    return () => {
      active = false;
    };
  }, [section, loadSection]);

  const applyToken = () => {
    const trimmed = tokenDraft.trim();
    if (typeof window !== "undefined") {
      if (trimmed) window.sessionStorage.setItem(STORAGE_KEY, trimmed);
      else window.sessionStorage.removeItem(STORAGE_KEY);
    }
    setToken(trimmed);
    setStatus({ kind: "info", text: "Admin API bearer token updated." });
  };

  const handleCreateUser = async () => {
    if (!newUsername.trim()) return;
    try {
      await adminFetch("/users", {
        method: "POST",
        body: JSON.stringify({
          username: newUsername.trim(),
          email: newEmail.trim() || undefined,
          enabled: true,
        }),
      });
      setNewUsername("");
      setNewEmail("");
      setStatus({ kind: "success", text: "User created via Admin REST API." });
      await loadSection("users");
    } catch (err) {
      setStatus({ kind: "error", text: err instanceof Error ? err.message : "Failed to create user" });
    }
  };

  const handleDeleteUser = async (userId: string) => {
    try {
      await adminFetch(`/users/${encodeURIComponent(userId)}`, { method: "DELETE" });
      setStatus({ kind: "success", text: "User deleted." });
      await loadSection("users");
    } catch (err) {
      setStatus({ kind: "error", text: err instanceof Error ? err.message : "Failed to delete user" });
    }
  };

  const handleCreateGroup = async () => {
    if (!newGroupName.trim()) return;
    try {
      await adminFetch("/groups", { method: "POST", body: JSON.stringify({ name: newGroupName.trim() }) });
      setNewGroupName("");
      setStatus({ kind: "success", text: "Group created." });
      await loadSection("groups");
    } catch (err) {
      setStatus({ kind: "error", text: err instanceof Error ? err.message : "Failed to create group" });
    }
  };

  const handleCreateRole = async () => {
    if (!newRoleName.trim()) return;
    try {
      await adminFetch("/roles", {
        method: "POST",
        body: JSON.stringify({ name: newRoleName.trim(), permissions: [] }),
      });
      setNewRoleName("");
      setStatus({ kind: "success", text: "Role created." });
      await loadSection("roles");
    } catch (err) {
      setStatus({ kind: "error", text: err instanceof Error ? err.message : "Failed to create role" });
    }
  };

  const handleCreateClient = async () => {
    if (!newClientId.trim()) return;
    try {
      await adminFetch("/clients", {
        method: "POST",
        body: JSON.stringify({
          clientId: newClientId.trim(),
          publicClient: true,
          standardFlowEnabled: true,
          redirectUris: [newRedirectUri.trim()],
        }),
      });
      setNewClientId("");
      setStatus({ kind: "success", text: "Client created." });
      await loadSection("clients");
    } catch (err) {
      setStatus({ kind: "error", text: err instanceof Error ? err.message : "Failed to create client" });
    }
  };

  const handleSaveDeclarativeValues = async (schema: DeclarativeSchemaRep) => {
    const draft = schemaFormDrafts[schema.id] ?? {};
    try {
      const saved = await adminFetch<Record<string, unknown>>(
        `/ui-schemas/${encodeURIComponent(schema.id)}/values`,
        { method: "PUT", body: JSON.stringify(draft) },
      );
      setSchemaFormDrafts((prev) => ({ ...prev, [schema.id]: saved }));
      setStatus({ kind: "success", text: `Saved ${schema.title} configuration.` });
    } catch (err) {
      setStatus({ kind: "error", text: err instanceof Error ? err.message : "Validation failed" });
    }
  };

  const updateFieldDraft = (schemaId: string, fieldName: string, value: unknown) => {
    setSchemaFormDrafts((prev) => ({
      ...prev,
      [schemaId]: { ...(prev[schemaId] ?? {}), [fieldName]: value },
    }));
  };

  return (
    <Box component="main" sx={{ maxWidth: 1180, mx: "auto", p: { xs: 2, md: 3.5 } }}>
      <Box
        sx={{
          p: { xs: 2.5, md: 3 },
          mb: 3,
          borderRadius: 2.5,
          bgcolor: "#0A0D14",
          color: "#E9EDF3",
          border: "1px solid #242E42",
        }}
      >
        <Stack
          direction={{ xs: "column", md: "row" }}
          spacing={2}
          sx={{ alignItems: { md: "center" }, justifyContent: "space-between" }}
        >
          <Box>
            <Typography
              variant="overline"
              sx={{ color: "#5AB9FC", display: "block", mb: 0.5 }}
            >
              ISAUTHRISK.COM ADMIN REST API
            </Typography>
            <Typography variant="h4" component="h1" sx={{ fontWeight: 650, color: "#E9EDF3" }}>
              Admin Console v2
            </Typography>
            <Typography variant="body2" sx={{ color: "#9BA8BF", mt: 0.5 }}>
              Realm: <code>{realm}</code> · Public <code>/admin/realms/{realm}</code> REST API only
            </Typography>
          </Box>
          <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
            <TextField
              size="small"
              label="Admin Bearer Token"
              type="password"
              value={tokenDraft}
              onChange={(e) => setTokenDraft(e.target.value)}
              sx={{ minWidth: 240, bgcolor: "#FFFFFF", borderRadius: 1.5 }}
            />
            <Button variant="contained" color="primary" onClick={applyToken}>
              Apply token
            </Button>
          </Stack>
        </Stack>
      </Box>

      {status && (
        <Alert severity={status.kind} onClose={() => setStatus(null)} sx={{ mb: 2 }}>
          {status.text}
        </Alert>
      )}

      <Tabs
        value={section}
        onChange={(_, v: Section) => setSection(v)}
        variant="scrollable"
        scrollButtons="auto"
        aria-label="Admin Console v2 sections"
        sx={{ borderBottom: 1, borderColor: "divider", mb: 3 }}
      >
        <Tab value="realm" label="Realm Settings" />
        <Tab value="users" label="Users" />
        <Tab value="groups" label="Groups" />
        <Tab value="roles" label="Roles" />
        <Tab value="clients" label="Clients" />
        <Tab value="permissions" label="Permissions" />
        <Tab value="declarative" label="Declarative UI" />
        <Tab value="events" label="Events" />
      </Tabs>

      {section === "realm" && (
        <Card variant="outlined">
          <CardContent>
            <Typography variant="h6" gutterBottom>
              Realm Settings
            </Typography>
            {realmInfo ? (
              <Stack spacing={1.5}>
                <Typography>
                  <strong>Name:</strong> {realmInfo.realm}
                </Typography>
                <Typography>
                  <strong>Display Name:</strong> {realmInfo.displayName ?? "—"}
                </Typography>
                <Chip
                  label={realmInfo.enabled ? "Enabled" : "Disabled"}
                  color={realmInfo.enabled ? "success" : "default"}
                  sx={{ width: "fit-content" }}
                />
              </Stack>
            ) : (
              <Typography color="text.secondary">Loading realm metadata…</Typography>
            )}
          </CardContent>
        </Card>
      )}

      {section === "users" && (
        <Stack spacing={2}>
          <Card variant="outlined">
            <CardContent>
              <Typography variant="h6" gutterBottom>
                Create User
              </Typography>
              <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
                <TextField
                  size="small"
                  label="Username"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                />
                <TextField
                  size="small"
                  label="Email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                />
                <Button variant="contained" onClick={handleCreateUser}>
                  Add user
                </Button>
              </Stack>
            </CardContent>
          </Card>

          <Card variant="outlined">
            <CardContent>
              <Typography variant="h6" gutterBottom>
                Users ({users.length})
              </Typography>
              <Table size="small" aria-label="Realm users table">
                <TableHead>
                  <TableRow>
                    <TableCell>Username</TableCell>
                    <TableCell>Email</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell align="right">Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {users.map((u) => (
                    <TableRow key={u.id}>
                      <TableCell>{u.username}</TableCell>
                      <TableCell>{u.email ?? "—"}</TableCell>
                      <TableCell>{u.enabled ? "Enabled" : "Disabled"}</TableCell>
                      <TableCell align="right">
                        <Button size="small" color="error" onClick={() => handleDeleteUser(u.id)}>
                          Delete
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </Stack>
      )}

      {section === "groups" && (
        <Stack spacing={2}>
          <Stack direction="row" spacing={1.5}>
            <TextField
              size="small"
              label="Group name"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
            />
            <Button variant="contained" onClick={handleCreateGroup}>
              Add group
            </Button>
          </Stack>
          <Table size="small" aria-label="Realm groups table">
            <TableHead>
              <TableRow>
                <TableCell>ID</TableCell>
                <TableCell>Name</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {groups.map((g) => (
                <TableRow key={g.id}>
                  <TableCell>{g.id}</TableCell>
                  <TableCell>{g.name}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Stack>
      )}

      {section === "roles" && (
        <Stack spacing={2}>
          <Stack direction="row" spacing={1.5}>
            <TextField
              size="small"
              label="Role name"
              value={newRoleName}
              onChange={(e) => setNewRoleName(e.target.value)}
            />
            <Button variant="contained" onClick={handleCreateRole}>
              Add role
            </Button>
          </Stack>
          <Table size="small" aria-label="Realm roles table">
            <TableHead>
              <TableRow>
                <TableCell>Role</TableCell>
                <TableCell>Permissions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {roles.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>{r.name}</TableCell>
                  <TableCell>{r.permissions.join(", ") || "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Stack>
      )}

      {section === "clients" && (
        <Stack spacing={2}>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
            <TextField
              size="small"
              label="Client ID"
              value={newClientId}
              onChange={(e) => setNewClientId(e.target.value)}
            />
            <TextField
              size="small"
              label="Redirect URI"
              value={newRedirectUri}
              onChange={(e) => setNewRedirectUri(e.target.value)}
              sx={{ minWidth: 280 }}
            />
            <Button variant="contained" onClick={handleCreateClient}>
              Add client
            </Button>
          </Stack>
          <Table size="small" aria-label="Realm clients table">
            <TableHead>
              <TableRow>
                <TableCell>Client ID</TableCell>
                <TableCell>Type</TableCell>
                <TableCell>Status</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {clients.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>{c.clientId}</TableCell>
                  <TableCell>{c.publicClient ? "Public" : "Confidential"}</TableCell>
                  <TableCell>{c.enabled ? "Enabled" : "Disabled"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Stack>
      )}

      {section === "permissions" && (
        <Table size="small" aria-label="Fine-grained admin permissions table">
          <TableHead>
            <TableRow>
              <TableCell>Resource</TableCell>
              <TableCell>Scope</TableCell>
              <TableCell>Effect</TableCell>
              <TableCell>Subject</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {policies.map((p) => (
              <TableRow key={p.id}>
                <TableCell>
                  {p.resourceType}:{p.resourceId}
                </TableCell>
                <TableCell>{p.scope}</TableCell>
                <TableCell>{p.effect}</TableCell>
                <TableCell>
                  {p.subjectType}:{p.subjectId}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      {section === "declarative" && (
        <Stack spacing={2.5}>
          <Typography variant="body2" color="text.secondary">
            Provider forms rendered purely from validated JSON declarations served by{" "}
            <code>/admin/realms/{realm}/ui-schemas</code>.
          </Typography>
          {schemas.length === 0 ? (
            <Alert severity="info">No declarative UI schemas registered for this realm.</Alert>
          ) : (
            schemas.map((schema) => {
              const draft = schemaFormDrafts[schema.id] ?? {};
              return (
                <Card key={schema.id} variant="outlined">
                  <CardContent>
                    <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 1 }}>
                      <Typography variant="h6">{schema.title}</Typography>
                      <Chip size="small" label={schema.providerType} />
                    </Stack>
                    {schema.description && (
                      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                        {schema.description}
                      </Typography>
                    )}
                    <Stack spacing={2}>
                      {schema.fields.map((field) => {
                        const rawVal = draft[field.name] ?? field.defaultValue ?? "";
                        if (field.kind === "boolean") {
                          return (
                            <FormControlLabel
                              key={field.name}
                              control={
                                <Switch
                                  checked={Boolean(rawVal)}
                                  onChange={(e) => updateFieldDraft(schema.id, field.name, e.target.checked)}
                                  slotProps={{ input: { "aria-label": field.label } }}
                                />
                              }
                              label={field.label}
                            />
                          );
                        }
                        if (field.kind === "select") {
                          const labelId = `${schema.id}-${field.name}-label`;
                          return (
                            <FormControl key={field.name} size="small" fullWidth>
                              <InputLabel id={labelId}>{field.label}</InputLabel>
                              <Select
                                labelId={labelId}
                                label={field.label}
                                value={String(rawVal || (field.options?.[0] ?? ""))}
                                onChange={(e) => updateFieldDraft(schema.id, field.name, e.target.value)}
                              >
                                {(field.options ?? []).map((opt) => (
                                  <MenuItem key={opt} value={opt}>
                                    {opt}
                                  </MenuItem>
                                ))}
                              </Select>
                            </FormControl>
                          );
                        }
                        return (
                          <TextField
                            key={field.name}
                            size="small"
                            fullWidth
                            label={field.label}
                            required={Boolean(field.required)}
                            placeholder={field.placeholder}
                            multiline={field.kind === "multiline"}
                            minRows={field.kind === "multiline" ? 3 : undefined}
                            type={
                              field.kind === "password"
                                ? "password"
                                : field.kind === "number"
                                  ? "number"
                                  : field.kind === "url"
                                    ? "url"
                                    : "text"
                            }
                            value={String(rawVal ?? "")}
                            onChange={(e) =>
                              updateFieldDraft(
                                schema.id,
                                field.name,
                                field.kind === "number" ? Number(e.target.value) : e.target.value,
                              )
                            }
                          />
                        );
                      })}
                      <Box>
                        <Button
                          variant="contained"
                          onClick={() => handleSaveDeclarativeValues(schema)}
                        >
                          Save {schema.title}
                        </Button>
                      </Box>
                    </Stack>
                  </CardContent>
                </Card>
              );
            })
          )}
        </Stack>
      )}

      {section === "events" && (
        <Table size="small" aria-label="Realm audit events table">
          <TableHead>
            <TableRow>
              <TableCell>Event Type</TableCell>
              <TableCell>Actor</TableCell>
              <TableCell>Timestamp</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {events.map((ev) => (
              <TableRow key={ev.id}>
                <TableCell>{ev.type}</TableCell>
                <TableCell>{ev.actorKind}</TableCell>
                <TableCell>{new Date(ev.time).toISOString()}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Box>
  );
}
