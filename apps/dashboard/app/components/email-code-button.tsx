"use client";

import { useText, withOverrides, type TextOverrides } from "@identity/i18n/text";
import { Box, Button, Typography } from "@mui/material";
import { useState } from "react";

/** On the MFA page: ask the server to email a 6-digit code for the current sign-in. */
export function EmailCodeButton({ messages }: { messages?: TextOverrides } = {}) {
  const tx = withOverrides(useText(), messages);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function send() {
    setBusy(true);
    try {
      const response = await fetch("/browser/mfa/email", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
      });
      setMessage(
        response.ok
          ? tx("We sent a code to your email. It expires in 5 minutes.")
          : response.status === 429
            ? tx("Wait a moment before asking for another code.")
            : response.status === 401
              ? tx("Email codes are not available for this sign-in.")
              : tx("The code could not be sent. Try again."),
      );
    } catch {
      setMessage(tx("The code could not be sent. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box sx={{ mt: 2 }}>
      <Button variant="text" disabled={busy} onClick={() => void send()} sx={{ px: 0 }}>
        {tx("Email me a code instead")}
      </Button>
      <Typography role="status" aria-live="polite" variant="body2" color="text.secondary" sx={{ minHeight: 20 }}>
        {message}
      </Typography>
    </Box>
  );
}
