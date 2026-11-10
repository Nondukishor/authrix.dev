"use client";

import CheckRounded from "@mui/icons-material/CheckRounded";
import ContentCopyRounded from "@mui/icons-material/ContentCopyRounded";
import { IconButton, InputAdornment, TextField, Tooltip } from "@mui/material";
import { useState } from "react";

/** Read-only value (client ID, issuer URL, …) with a copy-to-clipboard button. Never use for secrets that must stay hidden. */
export function CopyField({
  label,
  value,
  copyLabel = "Copy",
}: {
  label: string;
  value: string;
  copyLabel?: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <TextField
      label={label}
      value={value}
      fullWidth
      slotProps={{
        input: {
          readOnly: true,
          sx: { fontFamily: "monospace" },
          endAdornment: (
            <InputAdornment position="end">
              <Tooltip title={copied ? "Copied" : copyLabel}>
                <IconButton
                  aria-label={`${copyLabel} ${label}`}
                  edge="end"
                  onClick={async () => {
                    await navigator.clipboard.writeText(value);
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1500);
                  }}
                >
                  {copied ? <CheckRounded color="success" /> : <ContentCopyRounded />}
                </IconButton>
              </Tooltip>
            </InputAdornment>
          ),
        },
      }}
    />
  );
}
