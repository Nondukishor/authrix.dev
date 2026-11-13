"use client";
import { useText } from "@identity/i18n/text";
import { identityColors } from "@identity/ui/tokens";
import { Box, Button, TextField } from "@mui/material";
import { useEffect, useState, type FormEvent } from "react";

/** Client-side mirror of the server limits; the server remains the authority. */
const MAX_BYTES = 16 * 1024;

export type MetadataField = {
  /** Request member, e.g. `user_metadata`. */
  name: "user_metadata" | "app_metadata";
  label: string;
  help: string;
  value: unknown;
};

function pretty(value: unknown): string {
  return JSON.stringify(value ?? {}, null, 2);
}

/**
 * JSON-object editor for custom profile attributes. Values are rendered as text in a textarea and
 * never interpreted as markup. `onSave` receives only the members listed in `fields`.
 */
export function MetadataEditor({
  id,
  fields,
  onSave,
  submitLabel = "Save metadata",
}: {
  id: string;
  fields: MetadataField[];
  onSave: (body: Record<string, Record<string, unknown>>) => Promise<void>;
  submitLabel?: string;
}) {
  const tx = useText();
  const signature = fields.map((field) => pretty(field.value)).join("\u0000");
  const [drafts, setDrafts] = useState<string[]>(() => fields.map((field) => pretty(field.value)));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset the drafts when the saved values change.
    setDrafts(signature.split("\u0000"));
  }, [signature]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body: Record<string, Record<string, unknown>> = {};
    for (const [index, field] of fields.entries()) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(drafts[index]?.trim() || "{}");
      } catch {
        setError(`${field.label}: enter valid JSON.`);
        return;
      }
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        setError(`${field.label}: enter a JSON object, for example {"theme": "dark"}.`);
        return;
      }
      if (new TextEncoder().encode(JSON.stringify(parsed)).length > MAX_BYTES) {
        setError(`${field.label}: at most 16 KiB.`);
        return;
      }
      body[field.name] = parsed as Record<string, unknown>;
    }
    setError("");
    setSaving(true);
    try {
      await onSave(body);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Metadata could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Box component="form" id={id} onSubmit={submit} noValidate sx={{ display: "grid", gap: 2 }}>
      {fields.map((field, index) => (
        <TextField
          key={field.name}
          name={field.name}
          label={tx(field.label)}
          helperText={tx(field.help)}
          multiline
          minRows={4}
          maxRows={14}
          value={drafts[index] ?? "{}"}
          onChange={(event) =>
            setDrafts((current) => current.map((text, i) => (i === index ? event.target.value : text)))
          }
          slotProps={{
            htmlInput: {
              spellCheck: false,
              "aria-label": tx(field.label),
              style: { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: "0.8125rem" },
            },
          }}
        />
      ))}
      {error ? (
        <Box
          component="p"
          role="alert"
          sx={{ borderRadius: "8px", backgroundColor: identityColors.errorLight, px: 2, py: 1.5, fontSize: "0.875rem", color: identityColors.error }}
        >
          {tx(error)}
        </Box>
      ) : null}
      <Box component="div">
        <Button type="submit" variant="contained" disabled={saving}>
          {saving ? tx("Saving…") : tx(submitLabel)}
        </Button>
      </Box>
    </Box>
  );
}
