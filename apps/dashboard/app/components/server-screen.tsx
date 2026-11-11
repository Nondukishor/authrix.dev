"use client";

import { useText } from "@identity/i18n/text";
import { identityColors } from "@identity/ui/tokens";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  FormControlLabel,
  Link,
  TextField,
} from "@mui/material";
import { useEffect, useRef, useState } from "react";
import { AuthShell } from "./auth-shell";

/**
 * Renders an interactive screen that the identity API describes as data: consent, required
 * actions, first-broker-login, device/CIBA approval and RP-initiated logout.
 *
 * The API owns authentication, gating and single-use CSRF issuance for these screens; this
 * component only draws them with the shared Material UI theme. Forms submit natively so that
 * protocol redirects (including cross-origin ones back to the application) are followed by the
 * browser exactly as the server issues them.
 */

type Field = {
  name: string;
  label: string;
  kind: "text" | "password" | "email" | "tel" | "number" | "date" | "checkbox" | "select";
  required: boolean;
  value?: string;
  min_length?: number;
  max_length?: number;
  pattern?: string;
  autocomplete?: string;
  input_mode?: "numeric";
  help?: string;
  options?: string[];
};

type ScreenButton = {
  label: string;
  name?: string;
  value?: string;
  primary: boolean;
  no_validate: boolean;
};

type ScreenForm = {
  action: string;
  method: "get" | "post";
  hidden: [string, string][];
  fields: Field[];
  buttons: ScreenButton[];
};

type Block =
  | { kind: "text"; text: string }
  | { kind: "heading"; text: string }
  | { kind: "code"; label: string; value: string }
  | { kind: "link"; label: string; href: string }
  | ({ kind: "form" } & ScreenForm);

type Screen = { title: string; blocks: Block[] };

type State = { status: "loading" } | { status: "ready"; screen: Screen } | { status: "error"; message: string };

/** Only same-origin absolute paths are followed; `//host` and `/\host` are other origins. */
export function sameOriginPath(value: unknown): value is string {
  return typeof value === "string" && /^\/(?![/\\])/.test(value);
}

function FieldInput({ field, id }: { field: Field; id: string }) {
  const tx = useText();
  const label = tx(field.label);
  if (field.kind === "checkbox") {
    return (
      <FormControlLabel
        control={<Checkbox id={id} name={field.name} value="on" required={field.required} />}
        label={label}
      />
    );
  }
  if (field.kind === "select") {
    return (
      <TextField
        id={id}
        select
        name={field.name}
        label={label}
        required={field.required}
        defaultValue=""
        fullWidth
        slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}
      >
        <option value="" />
        {(field.options ?? []).map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </TextField>
    );
  }
  return (
    <TextField
      id={id}
      name={field.name}
      type={field.kind}
      label={label}
      required={field.required}
      defaultValue={field.value ?? ""}
      helperText={field.help ? tx(field.help) : undefined}
      fullWidth
      slotProps={{
        inputLabel: field.kind === "date" ? { shrink: true } : undefined,
        htmlInput: {
          minLength: field.min_length,
          maxLength: field.max_length,
          pattern: field.pattern,
          autoComplete: field.autocomplete,
          inputMode: field.input_mode,
          step: field.kind === "number" ? "any" : undefined,
          spellCheck: field.kind === "text" ? false : undefined,
        },
      }}
    />
  );
}

function ScreenFormView({ form, index }: { form: ScreenForm; index: number }) {
  const tx = useText();
  return (
    <Box
      component="form"
      method={form.method}
      action={form.action}
      sx={{ display: "grid", gap: 2.5, mt: 2.5 }}
    >
      {form.hidden.map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {form.fields.map((field) => (
        <FieldInput key={field.name} field={field} id={`screen-${index}-${field.name}`} />
      ))}
      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1.5 }}>
        {form.buttons.map((button) => (
          <Button
            key={`${button.label}-${button.value ?? ""}`}
            type="submit"
            name={button.name}
            value={button.value}
            formNoValidate={button.no_validate}
            variant={button.primary ? "contained" : "outlined"}
            sx={{ flex: "1 1 10rem" }}
          >
            {tx(button.label)}
          </Button>
        ))}
      </Box>
    </Box>
  );
}

function BlockView({ block, index }: { block: Block; index: number }) {
  const tx = useText();
  switch (block.kind) {
    case "text":
      return (
        <Box component="p" sx={{ mt: 2, fontSize: "1rem", lineHeight: "1.75rem", color: identityColors.muted }}>
          {tx(block.text)}
        </Box>
      );
    case "heading":
      return (
        <Box component="h2" sx={{ mt: 4, fontSize: "1.125rem", fontWeight: 600, color: identityColors.ink }}>
          {tx(block.text)}
        </Box>
      );
    case "code":
      return (
        <Box sx={{ mt: 2 }}>
          <Box component="p" sx={{ fontSize: "0.875rem", fontWeight: 500, color: identityColors.ink }}>
            {tx(block.label)}
          </Box>
          <Box
            component="code"
            sx={{
              mt: 0.75,
              display: "block",
              overflowWrap: "anywhere",
              borderRadius: "8px",
              borderWidth: "1px",
              borderStyle: "solid",
              borderColor: identityColors.border,
              p: 1.5,
              fontFamily: "monospace",
              fontSize: "0.9375rem",
              color: identityColors.ink,
            }}
          >
            {block.value}
          </Box>
        </Box>
      );
    case "link":
      return (
        <Box component="p" sx={{ mt: 2 }}>
          {sameOriginPath(block.href) ? <Link href={block.href}>{tx(block.label)}</Link> : tx(block.label)}
        </Box>
      );
    case "form":
      return <ScreenFormView form={block} index={index} />;
  }
}

export function ServerScreen({ eyebrow }: { eyebrow: string }) {
  const tx = useText();
  const [state, setState] = useState<State>({ status: "loading" });
  // Loading a screen can issue a single-use token or send an email; never request it twice.
  const requested = useRef(false);

  useEffect(() => {
    if (requested.current) return;
    requested.current = true;
    const target = `/api-backend${window.location.pathname}${window.location.search}`;
    fetch(target, {
      headers: { Accept: "application/json" },
      credentials: "same-origin",
      cache: "no-store",
    })
      .then(async (response) => {
        const text = await response.text();
        if (!response.ok) throw new Error(text.slice(0, 400) || `Request failed (${response.status})`);
        const body: unknown = JSON.parse(text);
        if (body && typeof body === "object" && "redirect" in body) {
          if (!sameOriginPath(body.redirect)) throw new Error("The server returned an unexpected redirect.");
          window.location.replace(body.redirect);
          return;
        }
        setState({ status: "ready", screen: body as Screen });
      })
      .catch((reason: unknown) => {
        setState({
          status: "error",
          message: reason instanceof Error ? reason.message : "The request could not be completed.",
        });
      });
  }, []);

  if (state.status !== "ready") {
    return (
      <AuthShell
        eyebrow={tx(eyebrow)}
        title={state.status === "error" ? "This request cannot continue" : "Loading…"}
        description={
          state.status === "error"
            ? "Start again from the application that sent you here."
            : "Checking your session."
        }
      >
        {state.status === "error" ? (
          <Alert severity="error" role="alert">
            {tx(state.message)}
          </Alert>
        ) : (
          <CircularProgress aria-label={tx("Loading")} />
        )}
      </AuthShell>
    );
  }

  const [first, ...rest] = state.screen.blocks;
  const intro = first?.kind === "text" ? first.text : "";
  const blocks = first?.kind === "text" ? rest : state.screen.blocks;
  return (
    <AuthShell eyebrow={tx(eyebrow)} title={state.screen.title} description={intro}>
      {blocks.map((block, index) => (
        <BlockView key={index} block={block} index={index} />
      ))}
    </AuthShell>
  );
}
