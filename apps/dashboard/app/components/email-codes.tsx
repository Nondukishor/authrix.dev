"use client";

import { useText } from "@identity/i18n/text";
import { Alert, Box, Button, Typography } from "@mui/material";
import { useState } from "react";

/** Turn email sign-in codes on or off for the signed-in user. */
export function EmailCodes({
  enabled,
  email,
  emailVerified,
  turnOn,
  turnOff,
  onChanged,
}: {
  enabled: boolean;
  email: string | null;
  emailVerified: boolean;
  turnOn: () => Promise<unknown>;
  turnOff: () => Promise<unknown>;
  onChanged: (message: string) => Promise<void> | void;
}) {
  const tx = useText();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function change(action: () => Promise<unknown>, done: string) {
    setBusy(true);
    setError("");
    try {
      await action();
      await onChanged(done);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "";
      setError(
        message.includes("step_up_required")
          ? tx("Sign in again with your second factor, then change email codes.")
          : message || tx("Email codes could not be changed."),
      );
    } finally {
      setBusy(false);
    }
  }

  const canTurnOn = Boolean(email) && emailVerified;
  return (
    <Box sx={{ mt: 2.5 }}>
      <Typography component="h3" sx={{ fontSize: "1rem", fontWeight: 650 }}>
        {tx("Email codes")}
      </Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5 }}>
        {enabled
          ? tx("When you sign in, you can ask for a 6-digit code sent to your email.")
          : canTurnOn
            ? tx("Get a 6-digit sign-in code by email as your second factor.")
            : tx("Verify your email address to use email codes.")}
      </Typography>
      {error ? (
        <Alert severity="error" role="alert" sx={{ mt: 2 }}>
          {error}
        </Alert>
      ) : null}
      {enabled ? (
        <Button sx={{ mt: 2 }} variant="outlined" color="inherit" disabled={busy} onClick={() => void change(turnOff, "Email codes turned off.")}>
          {tx("Turn off email codes")}
        </Button>
      ) : (
        <Button sx={{ mt: 2 }} variant="outlined" disabled={busy || !canTurnOn} onClick={() => void change(turnOn, "Email codes turned on.")}>
          {tx("Turn on email codes")}
        </Button>
      )}
    </Box>
  );
}
