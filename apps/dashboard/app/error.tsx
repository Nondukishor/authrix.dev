"use client";

import { ErrorState } from "@identity/ui/components/error-state";
import { normalizeClientError } from "@identity/ui/utils/errors";
import { Button } from "@mui/material";
import Link from "next/link";
import { useEffect } from "react";

export default function DashboardErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") {
      console.error("Dashboard route error:", error);
    }
  }, [error]);

  const normalized = normalizeClientError(error);
  const badge = normalized.status
    ? `${normalized.status} · ${normalized.code.replace(/_/g, " ").toUpperCase()}`
    : "500 · CONSOLE ERROR";

  return (
    <ErrorState
      fullPage
      severity="error"
      badge={badge}
      title={normalized.title === "Something went wrong" ? "Console view could not be loaded" : normalized.title}
      message={normalized.message}
      reference={error.digest ?? normalized.requestId}
      onRetry={reset}
      retryLabel="Try again"
      secondaryAction={
        <Button component={Link} href="/workspaces" variant="outlined" sx={{ minHeight: 44, px: 2.5 }}>
          Back to workspaces
        </Button>
      }
    />
  );
}
