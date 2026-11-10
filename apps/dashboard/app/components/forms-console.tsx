"use client";

import { api } from "@/lib/buyer-api";
import { useText } from "@identity/i18n/text";
import { identityColors } from "@identity/ui/tokens";
import ArrowDownwardRounded from "@mui/icons-material/ArrowDownwardRounded";
import ArrowUpwardRounded from "@mui/icons-material/ArrowUpwardRounded";
import DeleteOutlineRounded from "@mui/icons-material/DeleteOutlineRounded";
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
  FormControlLabel,
  IconButton,
  MenuItem,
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

type FieldType = "text" | "email" | "phone" | "number" | "date" | "select" | "checkbox";
type Field = { key: string; label: string; type: FieldType; required: boolean; options?: string[] };
type Form = {
  id: string;
  name: string;
  description: string;
  fields: Field[];
  version: number;
  enabled: boolean;
  responses: number;
  created_at: string;
  updated_at: string;
};
type Answer = string | number | boolean;
type FormResponse = {
  user_id: string;
  username: string;
  form_version: number;
  answers: Record<string, Answer>;
  submitted_at: string;
};
/** A field being edited. `options` is one option per line; `keyLocked` keeps a saved key stable. */
type Draft = { id: number; key: string; label: string; type: FieldType; required: boolean; options: string; keyLocked: boolean };

const MAX_FORMS = 20;
const MAX_FIELDS = 20;
const typeLabels: Record<FieldType, string> = {
  text: "Text",
  email: "Email",
  phone: "Phone",
  number: "Number",
  date: "Date",
  select: "Select",
  checkbox: "Checkbox",
};
const panel = { border: `1px solid ${identityColors.border}`, borderRadius: 2, bgcolor: identityColors.paper } as const;

/** `Job title` → `job_title`: the key answers are stored under. */
function keyFrom(label: string) {
  const key = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+|_+$/g, "");
  return key.slice(0, 40);
}

let draftId = 0;
function newDraft(field?: Field): Draft {
  draftId += 1;
  return {
    id: draftId,
    key: field?.key ?? "",
    label: field?.label ?? "",
    type: field?.type ?? "text",
    required: field?.required ?? false,
    options: (field?.options ?? []).join("\n"),
    keyLocked: Boolean(field),
  };
}

function optionsOf(draft: Draft) {
  return draft.options.split("\n").map((option) => option.trim()).filter(Boolean);
}

/** The first problem the service would reject, or the fields to send. */
function toFields(drafts: Draft[]): Field[] | string {
  if (!drafts.length) return "Add at least one field.";
  const keys = new Set<string>();
  const fields: Field[] = [];
  for (const draft of drafts) {
    const label = draft.label.trim();
    if (!label || label.length > 120) return "Every field needs a label of up to 120 characters.";
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(draft.key)) {
      return "Field keys start with a lowercase letter and use only lowercase letters, digits and underscores.";
    }
    if (keys.has(draft.key)) return "Each field needs its own key.";
    keys.add(draft.key);
    const options = optionsOf(draft);
    if (draft.type === "select") {
      if (!options.length || options.length > 50 || new Set(options).size !== options.length || options.some((option) => option.length > 80)) {
        return "Select fields need 1 to 50 different options of up to 80 characters, one per line.";
      }
    }
    fields.push({ key: draft.key, label, type: draft.type, required: draft.required, ...(draft.type === "select" ? { options } : {}) });
  }
  return fields;
}

function shown(value: Answer | undefined) {
  if (value === undefined) return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return String(value);
}

export function FormsConsole({ realm }: { realm: string }) {
  const tx = useText();
  const [forms, setForms] = useState<Form[]>([]);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const [selected, setSelected] = useState<Form | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [responses, setResponses] = useState<Record<string, FormResponse[]>>({});
  const [responsesLoading, setResponsesLoading] = useState<string | null>(null);
  const base = `/realms/${realm}/buyer-api/forms`;

  const reload = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      setForms(await api<Form[]>(base, {}, signal));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load forms.");
    } finally {
      setLoading(false);
    }
  }, [base]);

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
    setError("");
  };
  const openEditor = (form: Form | null) => {
    setSelected(form);
    setName(form?.name ?? "");
    setDescription(form?.description ?? "");
    setDrafts(form ? form.fields.map(newDraft) : [newDraft()]);
    setError("");
    setNotice("");
    setDialog("edit");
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
      setError(cause instanceof Error ? cause.message : "The change could not be saved.");
      return false;
    } finally {
      setWorking(false);
    }
  };
  const patchDraft = (id: number, change: Partial<Draft>) =>
    setDrafts((current) => current.map((draft) => (draft.id === id ? { ...draft, ...change } : draft)));
  const moveDraft = (index: number, by: -1 | 1) =>
    setDrafts((current) => {
      const next = [...current];
      [next[index], next[index + by]] = [next[index + by], next[index]];
      return next;
    });
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = toFields(drafts);
    if (typeof fields === "string") {
      setError(fields);
      return;
    }
    const body = JSON.stringify({ name: name.trim(), description: description.trim(), fields });
    const saved = await mutate(
      () => api(selected ? `${base}/${selected.id}` : base, { method: selected ? "PATCH" : "POST", body }),
      selected ? "Form saved." : "Form created. Turn it on when it is ready for users.",
    );
    if (saved) {
      setResponses({});
      closeDialog();
    }
  };
  const setEnabled = (form: Form, enabled: boolean) =>
    mutate(
      () => api(`${base}/${form.id}`, { method: "PATCH", body: JSON.stringify({ enabled }) }),
      enabled ? "Form turned on. Users are asked at their next sign-in." : "Form turned off.",
    );
  const remove = async () => {
    if (!selected) return;
    if (await mutate(() => api(`${base}/${selected.id}`, { method: "DELETE" }), "Form deleted.")) closeDialog();
  };
  const toggleResponses = async (form: Form) => {
    if (Object.hasOwn(responses, form.id)) {
      setResponses(({ [form.id]: _closed, ...rest }) => rest);
      return;
    }
    setResponsesLoading(form.id);
    setError("");
    try {
      const rows = await api<FormResponse[]>(`${base}/${form.id}/responses`);
      setResponses((current) => ({ ...current, [form.id]: rows }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load responses.");
    } finally {
      setResponsesLoading(null);
    }
  };

  return (
    <Box sx={{ display: "grid", gap: 2.5 }}>
      <Paper component="section" sx={{ ...panel, p: { xs: 2.5, sm: 3 } }}>
        <Box sx={{ display: "flex", alignItems: { sm: "center" }, justifyContent: "space-between", gap: 2, flexWrap: "wrap" }}>
          <Box sx={{ minWidth: 0, flex: "1 1 380px" }}>
            <Typography component="h2" variant="h6">{tx("Hosted sign-in forms")}</Typography>
            <Typography sx={{ mt: 0.75, color: identityColors.muted }}>
              {tx("Ask users for extra details or consent on the hosted sign-in pages, after they sign in and before any token is issued. Forms are declared here; they do not run code.")}
            </Typography>
          </Box>
          <Button onClick={() => openEditor(null)} disabled={loading || forms.length >= MAX_FORMS}>{tx("Create form")}</Button>
        </Box>
      </Paper>

      {error && !dialog ? <Alert severity="error" role="alert">{tx(error)}</Alert> : null}
      {notice ? <Alert severity="success" role="status">{tx(notice)}</Alert> : null}
      {loading ? <Box role="status" sx={{ display: "flex", justifyContent: "center", py: 5 }}><CircularProgress size={28} /></Box> : null}
      {!loading && forms.length === 0 ? (
        <Paper component="section" sx={{ ...panel, p: 4, textAlign: "center" }}>
          <Typography component="h3" sx={{ fontWeight: 650 }}>{tx("No forms yet")}</Typography>
          <Typography sx={{ mt: 0.75, color: identityColors.muted }}>{tx("Create a form to collect a profile detail or record consent at sign-in.")}</Typography>
          <Button sx={{ mt: 2 }} onClick={() => openEditor(null)}>{tx("Create first form")}</Button>
        </Paper>
      ) : null}

      {forms.map((form) => (
        <Paper component="article" key={form.id} aria-label={form.name} sx={{ ...panel, p: { xs: 2, sm: 2.5 } }}>
          <Box sx={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 2, flexWrap: "wrap" }}>
            <Box sx={{ minWidth: 0, flex: "1 1 280px" }}>
              <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                <Typography component="h3" sx={{ fontWeight: 700, overflowWrap: "anywhere" }}>{form.name}</Typography>
                <Chip label={form.enabled ? tx("On") : tx("Off")} size="small" color={form.enabled ? "success" : "default"} variant="outlined" />
                <Chip label={`${tx("Version")} ${form.version}`} size="small" variant="outlined" />
              </Box>
              {form.description ? <Typography sx={{ mt: 0.75, overflowWrap: "anywhere", color: identityColors.muted }}>{form.description}</Typography> : null}
              <Typography variant="body2" sx={{ mt: 0.75, overflowWrap: "anywhere", color: identityColors.muted }}>
                {tx("Fields")}: {form.fields.map((field) => `${field.label}${field.required ? " *" : ""}`).join(", ")}
              </Typography>
              <Typography variant="body2" sx={{ mt: 0.5, color: identityColors.muted }}>
                {tx("Answered this version")}: {form.responses}
              </Typography>
            </Box>
            <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, flexWrap: "wrap" }}>
              <Switch checked={form.enabled} disabled={working} onChange={(_, checked) => void setEnabled(form, checked)} slotProps={{ input: { "aria-label": `${form.enabled ? "Turn off" : "Turn on"} ${form.name}` } }} />
              <Button onClick={() => openEditor(form)}>{tx("Edit")}</Button>
              <Button onClick={() => void toggleResponses(form)} disabled={responsesLoading === form.id}>
                {responsesLoading === form.id ? tx("Loading…") : Object.hasOwn(responses, form.id) ? tx("Hide responses") : tx("Responses")}
              </Button>
              <Button color="error" onClick={() => { setSelected(form); setError(""); setDialog("delete"); }}>{tx("Delete")}</Button>
            </Box>
          </Box>
          {Object.hasOwn(responses, form.id) ? (
            <Box sx={{ mt: 2, overflowX: "auto" }} tabIndex={0} role="region" aria-label={`${tx("Responses")}: ${form.name}`}>
              {responses[form.id].length ? (
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>{tx("User")}</TableCell>
                      {form.fields.map((field) => <TableCell key={field.key}>{field.label}</TableCell>)}
                      <TableCell>{tx("Version")}</TableCell>
                      <TableCell>{tx("Time (UTC)")}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {responses[form.id].map((row) => (
                      <TableRow key={row.user_id}>
                        <TableCell>{row.username}</TableCell>
                        {form.fields.map((field) => <TableCell key={field.key} sx={{ overflowWrap: "anywhere" }}>{tx(shown(row.answers[field.key]))}</TableCell>)}
                        <TableCell>{row.form_version}</TableCell>
                        <TableCell>{row.submitted_at}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : <Typography color="text.secondary">{tx("No one has answered this form yet.")}</Typography>}
            </Box>
          ) : null}
        </Paper>
      ))}

      <Paper component="section" sx={{ ...panel, p: { xs: 2.5, sm: 3 } }}>
        <Typography component="h2" variant="h6">{tx("How forms behave")}</Typography>
        <Box component="ul" sx={{ mt: 1, mb: 0, pl: 2.5, color: identityColors.muted, display: "grid", gap: 0.75 }}>
          <li>{tx("A form that is on is shown once to each user of this environment. Until they answer it, no authorization code or token is issued, including refresh.")}</li>
          <li>{tx("Changing a form's fields creates a new version and asks every user again. Renaming it or editing the description does not.")}</li>
          <li>{tx("Every answer is checked on the server against the field type, and only the declared fields are stored.")}</li>
          <li>{tx("Workspace operators are not asked, so you can always edit or turn off a form.")}</li>
        </Box>
      </Paper>

      <Dialog open={dialog === "edit"} onClose={closeDialog} fullWidth maxWidth="md">
        <Box component="form" onSubmit={(event: FormEvent<HTMLFormElement>) => void save(event)}>
          <DialogTitle>{tx(selected ? "Edit form" : "Create form")}</DialogTitle>
          <DialogContent sx={{ display: "grid", gap: 2, pt: "8px !important" }}>
            <TextField label={tx("Form name")} value={name} onChange={(event) => setName(event.target.value)} required fullWidth autoFocus slotProps={{ htmlInput: { maxLength: 80 } }} helperText={tx("Shown to users as the page title.")} />
            <TextField label={tx("Description")} value={description} onChange={(event) => setDescription(event.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 500 } }} helperText={tx("Optional. Shown above the fields.")} />
            {selected?.enabled ? <Alert severity="info">{tx("This form is on. Changing its fields asks every user again at their next sign-in.")}</Alert> : null}
            {drafts.map((draft, index) => (
              <Box key={draft.id} role="group" aria-label={`${tx("Field")} ${index + 1}`} sx={{ ...panel, p: 2, display: "grid", gap: 1.5, gridTemplateColumns: { xs: "1fr", sm: "2fr 1.4fr 1fr" } }}>
                <TextField
                  label={tx("Label")}
                  value={draft.label}
                  required
                  slotProps={{ htmlInput: { maxLength: 120 } }}
                  onChange={(event) => patchDraft(draft.id, { label: event.target.value, ...(draft.keyLocked ? {} : { key: keyFrom(event.target.value) }) })}
                />
                <TextField
                  label={tx("Key")}
                  value={draft.key}
                  required
                  slotProps={{ htmlInput: { maxLength: 40, pattern: "[a-z][a-z0-9_]*" } }}
                  onChange={(event) => patchDraft(draft.id, { key: event.target.value, keyLocked: true })}
                />
                <TextField select label={tx("Type")} value={draft.type} onChange={(event) => patchDraft(draft.id, { type: event.target.value as FieldType })}>
                  {(Object.keys(typeLabels) as FieldType[]).map((type) => <MenuItem key={type} value={type}>{tx(typeLabels[type])}</MenuItem>)}
                </TextField>
                {draft.type === "select" ? (
                  <TextField label={tx("Options (one per line)")} value={draft.options} onChange={(event) => patchDraft(draft.id, { options: event.target.value })} required multiline minRows={2} sx={{ gridColumn: "1 / -1" }} />
                ) : null}
                <Box sx={{ gridColumn: "1 / -1", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1, flexWrap: "wrap" }}>
                  <FormControlLabel
                    control={<Checkbox checked={draft.required} onChange={(_, checked) => patchDraft(draft.id, { required: checked })} />}
                    label={tx(draft.type === "checkbox" ? "Must be ticked to continue" : "Required")}
                  />
                  <Box>
                    <IconButton aria-label={`${tx("Move up")}: ${tx("Field")} ${index + 1}`} disabled={index === 0} onClick={() => moveDraft(index, -1)}><ArrowUpwardRounded fontSize="small" /></IconButton>
                    <IconButton aria-label={`${tx("Move down")}: ${tx("Field")} ${index + 1}`} disabled={index === drafts.length - 1} onClick={() => moveDraft(index, 1)}><ArrowDownwardRounded fontSize="small" /></IconButton>
                    <IconButton aria-label={`${tx("Remove")}: ${tx("Field")} ${index + 1}`} disabled={drafts.length === 1} onClick={() => setDrafts((current) => current.filter((item) => item.id !== draft.id))}><DeleteOutlineRounded fontSize="small" /></IconButton>
                  </Box>
                </Box>
              </Box>
            ))}
            <Box>
              <Button onClick={() => setDrafts((current) => [...current, newDraft()])} disabled={drafts.length >= MAX_FIELDS}>{tx("Add field")}</Button>
            </Box>
            {error ? <Alert severity="error" role="alert">{tx(error)}</Alert> : null}
          </DialogContent>
          <DialogActions>
            <Button onClick={closeDialog} disabled={working}>{tx("Cancel")}</Button>
            <Button type="submit" disabled={working}>{working ? tx("Saving…") : tx("Save")}</Button>
          </DialogActions>
        </Box>
      </Dialog>

      <Dialog open={dialog === "delete"} onClose={closeDialog} fullWidth maxWidth="xs">
        <DialogTitle>{tx("Delete form?")}</DialogTitle>
        <DialogContent>
          <DialogContentText>{tx("Users are no longer asked, and the answers collected by this form are deleted. This cannot be undone.")}</DialogContentText>
          {error ? <Alert severity="error" sx={{ mt: 2 }}>{tx(error)}</Alert> : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={closeDialog} disabled={working}>{tx("Cancel")}</Button>
          <Button color="error" onClick={() => void remove()} disabled={working}>{working ? tx("Deleting…") : tx("Delete form")}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
