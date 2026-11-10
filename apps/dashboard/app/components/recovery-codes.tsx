"use client";

import { useText } from "@identity/i18n/text";
import { ConfirmDialog } from "@identity/ui/components/confirm-dialog";
import { Alert, Box, Button, Stack, Typography } from "@mui/material";
import { useState } from "react";

type Generate = () => Promise<{ codes: string[] }>;

/** Create one-time recovery codes for a user with an authenticator app. Codes are shown once. */
export function RecoveryCodes({
  remaining,
  generate,
  onGenerated,
}: {
  remaining: number;
  generate: Generate;
  onGenerated: () => Promise<void> | void;
}) {
  const tx = useText();
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [copied, setCopied] = useState(false);

  async function create() {
    setConfirming(false);
    setBusy(true);
    setError("");
    setCopied(false);
    try {
      const result = await generate();
      setCodes(result.codes);
      await onGenerated();
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "";
      setError(
        message.includes("step_up_required")
          ? tx("Sign in again with your authenticator app, then create recovery codes.")
          : message || tx("Recovery codes could not be created."),
      );
    } finally {
      setBusy(false);
    }
  }

  const text = codes?.join("\n") ?? "";
  const download = () => {
    const url = URL.createObjectURL(new Blob([`${text}\n`], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "identity-recovery-codes.txt";
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Box sx={{ mt: 2.5 }}>
      <Typography component="h3" sx={{ fontSize: "1rem", fontWeight: 650 }}>
        {tx("Recovery codes")}
      </Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5 }}>
        {remaining > 0
          ? tx("{count} unused recovery codes. Use one if you lose your authenticator app.", {
              count: remaining,
            })
          : tx("Create recovery codes so you can still sign in if you lose your authenticator app.")}
      </Typography>
      {codes ? (
        <Alert severity="warning" role="status" sx={{ mt: 2 }}>
          <Typography sx={{ fontWeight: 650 }}>
            {tx("Save these codes now. They will not be shown again.")}
          </Typography>
          <Box
            component="ol"
            aria-label={tx("Recovery codes")}
            sx={{
              m: 0,
              mt: 1.5,
              pl: 3,
              display: "grid",
              gap: 0.5,
              gridTemplateColumns: { xs: "1fr", sm: "repeat(2, max-content)" },
              columnGap: 4,
              fontFamily: "monospace",
              fontSize: "0.95rem",
            }}
          >
            {codes.map((code) => (
              <li key={code}>{code}</li>
            ))}
          </Box>
          <Stack direction="row" spacing={1} sx={{ mt: 1.5, flexWrap: "wrap" }}>
            <Button
              size="small"
              variant="outlined"
              color="inherit"
              onClick={async () => {
                await navigator.clipboard.writeText(text);
                setCopied(true);
              }}
            >
              {copied ? tx("Copied") : tx("Copy codes")}
            </Button>
            <Button size="small" variant="outlined" color="inherit" onClick={download}>
              {tx("Download codes")}
            </Button>
          </Stack>
        </Alert>
      ) : null}
      {error ? (
        <Alert severity="error" role="alert" sx={{ mt: 2 }}>
          {error}
        </Alert>
      ) : null}
      <Button
        sx={{ mt: 2 }}
        variant="outlined"
        disabled={busy}
        onClick={() => (remaining > 0 ? setConfirming(true) : void create())}
      >
        {remaining > 0 ? tx("Replace recovery codes") : tx("Create recovery codes")}
      </Button>
      <ConfirmDialog
        open={confirming}
        title={tx("Replace recovery codes?")}
        description={tx("Your current recovery codes will stop working.")}
        confirmLabel={tx("Replace recovery codes")}
        cancelLabel={tx("Cancel")}
        destructive
        busy={busy}
        onConfirm={() => void create()}
        onClose={() => setConfirming(false)}
      />
    </Box>
  );
}
