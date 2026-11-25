"use client";

import { useText, withOverrides, type TextOverrides } from "@identity/i18n/text";


import { useState, type FormEvent, type ReactNode } from "react";
import { Alert, Box, Button } from "@mui/material";
import type { SxProps, Theme } from "@mui/material/styles";

function messageFrom(text: string): string {
  if (!text) return "The request could not be completed.";
  try {
    const body: unknown = JSON.parse(text);
    if (typeof body === "string") return body;
    if (body && typeof body === "object") {
      const record = body as Record<string, unknown>;
      for (const key of ["error", "message", "detail"]) {
        if (typeof record[key] === "string") return record[key];
      }
    }
  } catch {
    // The Rust API also returns plain-text validation errors.
  }
  return text.slice(0, 400);
}

export function BrowserForm({
  action,
  children,
  onComplete,
  submitLabel = "Continue",
  messages,
  sx,
}: {
  action: string;
  children: ReactNode;
  onComplete?: () => void;
  submitLabel?: string;
  messages?: TextOverrides;
  sx?: SxProps<Theme>;
}) {
  const tx = withOverrides(useText(), messages);

  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [complete, setComplete] = useState(false);
  const formSx = [
    { display: "grid", width: "100%", gap: 2.5 },
    ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
  ];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setComplete(false);
    setPending(true);
    const form = event.currentTarget;
    const values = new URLSearchParams();
    for (const [name, value] of new FormData(form).entries()) {
      if (typeof value === "string") values.append(name, value);
    }
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (submitter instanceof HTMLButtonElement && submitter.name) {
      values.append(submitter.name, submitter.value);
    }

    try {
      const response = await fetch(action, {
        method: "POST",
        body: values,
        credentials: "same-origin",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
        // Browsers intentionally hide Location on a manual fetch redirect. Follow the
        // same-origin redirect, then move the top-level page to its final URL.
        redirect: "follow",
      });
      if (response.redirected) {
        const destination = new URL(response.url);
        if (destination.origin !== window.location.origin) {
          throw new Error("The server returned an unexpected cross-origin redirect.");
        }
        window.location.assign(destination.href);
        return;
      }
      if (!response.ok) throw new Error(messageFrom(await response.text()));
      form.reset();
      setComplete(true);
      onComplete?.();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The request could not be completed.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Box component="form" action={action} method="post" onSubmit={submit} sx={formSx}>
      {children}
      {error ? (
        <Alert severity="error" role="alert">{tx(error)}</Alert>
      ) : null}
      {complete ? (
        <Alert severity="success" role="status">{tx("Request completed.")}</Alert>
      ) : null}
      <Button type="submit" variant="contained" fullWidth disabled={pending}>
        {pending ? tx("Please wait…") : submitLabel}
      </Button>
    </Box>
  );
}
