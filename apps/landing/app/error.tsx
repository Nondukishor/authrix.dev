"use client";

import { ErrorState } from "@identity/ui/components/error-state";
import { Button } from "@mui/material";
import Link from "next/link";
import { useEffect } from "react";

export default function LandingError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") {
      console.error("Landing route error:", error);
    }
  }, [error]);

  return (
    <ErrorState
      fullPage
      severity="error"
      badge="500 · UNEXPECTED ERROR"
      title="This page could not be loaded"
      message="An unexpected error interrupted rendering. Try loading the page again, or return to the isauthrisk.com home page."
      reference={error.digest}
      onRetry={reset}
      retryLabel="Try again"
      secondaryAction={
        <Button component={Link} href="/" variant="outlined" sx={{ minHeight: 44, px: 2.5 }}>
          Back to home
        </Button>
      }
    />
  );
}
