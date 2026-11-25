"use client";

import { useText, withOverrides, type TextOverrides } from "@identity/i18n/text";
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
import type { LoginBrandingShape, ThemeContext } from "@/lib/identity-api";
import { AuthShell, type LoginPageType, type LoginThemeLayout } from "./auth-shell";

/**
 * Renders an interactive screen that the identity API describes as data: consent, required
 * actions, first-broker-login, device/CIBA approval and RP-initiated logout.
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

type ScreenTheme = {
  branding: LoginBrandingShape;
  messages?: Record<string, Record<string, string>>;
  layout?: LoginThemeLayout;
};

type Screen = {
  title: string;
  page_type?: LoginPageType;
  theme?: ScreenTheme;
  blocks: Block[];
};

type State =
  | { status: "loading"; fallbackTheme?: ScreenTheme | null }
  | { status: "ready"; screen: Screen }
  | { status: "error"; message: string; fallbackTheme?: ScreenTheme | null };

/** Only same-origin absolute paths are followed; `//host` and `/\host` are other origins. */
export function sameOriginPath(value: unknown): value is string {
  return typeof value === "string" && /^\/(?![/\\])/.test(value);
}

function FieldInput({
  field,
  id,
  overrides,
}: {
  field: Field;
  id: string;
  overrides?: TextOverrides;
}) {
  const tx = withOverrides(useText(), overrides);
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

function ScreenFormView({
  form,
  index,
  overrides,
}: {
  form: ScreenForm;
  index: number;
  overrides?: TextOverrides;
}) {
  const tx = withOverrides(useText(), overrides);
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
        <FieldInput
          key={field.name}
          field={field}
          id={`screen-${index}-${field.name}`}
          overrides={overrides}
        />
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

function BlockView({
  block,
  index,
  overrides,
}: {
  block: Block;
  index: number;
  overrides?: TextOverrides;
}) {
  const tx = withOverrides(useText(), overrides);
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
      return <ScreenFormView form={block} index={index} overrides={overrides} />;
  }
}

async function fetchFallbackTheme(): Promise<ScreenTheme | null> {
  try {
    const params = new URLSearchParams();
    const search = new URLSearchParams(window.location.search);
    const returnTo = search.get("return_to");
    const realmMatch = /^\/realms\/([0-9a-f-]{36})\//i.exec(window.location.pathname);
    if (returnTo) params.set("return_to", returnTo);
    else if (realmMatch?.[1]) params.set("realm_id", realmMatch[1]);
    const query = params.toString();
    const response = await fetch(
      `/api-backend/browser/theme-context${query ? `?${query}` : ""}`,
      {
        headers: { Accept: "application/json" },
        credentials: "same-origin",
        cache: "no-store",
      },
    );
    if (!response.ok) return null;
    const ctx = (await response.json()) as ThemeContext;
    if (!ctx.resolved || !ctx.branding) return null;
    return {
      branding: ctx.branding,
      messages: ctx.messages,
      layout: ctx.theme_layout,
    };
  } catch {
    return null;
  }
}

export function ServerScreen({
  eyebrow,
  defaultPageType = "consent",
}: {
  eyebrow: string;
  defaultPageType?: LoginPageType;
}) {
  const baseTx = useText();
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
        const screen = body as Screen;
        if (!screen.theme) {
          const fallback = await fetchFallbackTheme();
          if (fallback) screen.theme = fallback;
        }
        setState({ status: "ready", screen });
      })
      .catch(async (reason: unknown) => {
        const fallbackTheme = await fetchFallbackTheme();
        setState({
          status: "error",
          message: reason instanceof Error ? reason.message : "The request could not be completed.",
          fallbackTheme,
        });
      });
  }, []);

  if (state.status !== "ready") {
    const activeTheme = state.fallbackTheme ?? null;
    const tx = withOverrides(baseTx, activeTheme?.messages);
    return (
      <AuthShell
        eyebrow={eyebrow}
        title={state.status === "error" ? "This request cannot continue" : "Loading…"}
        description={
          state.status === "error"
            ? "Start again from the application that sent you here."
            : "Checking your session."
        }
        pageType={state.status === "error" ? "error" : defaultPageType}
        branding={activeTheme?.branding ?? null}
        layout={activeTheme?.layout ?? "keycloak.v2"}
        textOverrides={activeTheme?.messages}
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

  const activeTheme = state.screen.theme ?? null;
  const [first, ...rest] = state.screen.blocks;
  const intro = first?.kind === "text" ? first.text : "";
  const blocks = first?.kind === "text" ? rest : state.screen.blocks;
  return (
    <AuthShell
      eyebrow={eyebrow}
      title={state.screen.title}
      description={intro}
      pageType={state.screen.page_type ?? defaultPageType}
      branding={activeTheme?.branding ?? null}
      layout={activeTheme?.layout ?? "keycloak.v2"}
      textOverrides={activeTheme?.messages}
    >
      {blocks.map((block, index) => (
        <BlockView key={index} block={block} index={index} overrides={activeTheme?.messages} />
      ))}
    </AuthShell>
  );
}
