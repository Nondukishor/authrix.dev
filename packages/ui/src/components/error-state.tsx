"use client";

import ErrorOutlineRounded from "@mui/icons-material/ErrorOutlineRounded";
import InfoOutlined from "@mui/icons-material/InfoOutlined";
import RefreshRounded from "@mui/icons-material/RefreshRounded";
import WarningAmberRounded from "@mui/icons-material/WarningAmberRounded";
import { Box, Button, Chip, Paper, Stack, Typography } from "@mui/material";
import type { ReactNode } from "react";
import { identityColors } from "../tokens";
import type { ErrorSeverity } from "../utils/errors";

export type ErrorStateProps = {
  /** Short badge above the heading (e.g. "404 · NOT FOUND" or "500 · SERVER ERROR"). */
  badge?: string;
  /** Primary heading explaining what happened. */
  title: ReactNode;
  /** Clear, actionable user-facing message. */
  message: ReactNode;
  /** Optional machine code or support reference (digest / request ID). Never pass secrets or stack traces. */
  reference?: string;
  /** Visual severity; defaults to "error". */
  severity?: ErrorSeverity;
  /** Optional retry callback; renders a "Try again" button when provided. */
  onRetry?: () => void;
  /** Custom label for the retry button. */
  retryLabel?: string;
  /** Primary action element (e.g. Link Button to Sign in or Home). */
  primaryAction?: ReactNode;
  /** Secondary action element (e.g. Docs or Back to workspaces). */
  secondaryAction?: ReactNode;
  /** Render inside a full-height centered frame (for page-level error / 404 boundaries). */
  fullPage?: boolean;
};

const SEVERITY_STYLES: Record<
  ErrorSeverity,
  { accent: string; bg: string; border: string; icon: ReactNode }
> = {
  error: {
    accent: identityColors.error,
    bg: identityColors.errorLight,
    border: "rgba(185, 28, 28, 0.24)",
    icon: <ErrorOutlineRounded fontSize="medium" />,
  },
  warning: {
    accent: identityColors.warning,
    bg: identityColors.warningLight,
    border: "rgba(180, 83, 9, 0.24)",
    icon: <WarningAmberRounded fontSize="medium" />,
  },
  info: {
    accent: identityColors.primary,
    bg: identityColors.primaryLight,
    border: "rgba(26, 75, 224, 0.22)",
    icon: <InfoOutlined fontSize="medium" />,
  },
};

/**
 * Structured error presentation with clear hierarchy, human-readable guidance,
 * optional error reference ID, and explicit recovery actions.
 */
export function ErrorState({
  badge,
  title,
  message,
  reference,
  severity = "error",
  onRetry,
  retryLabel = "Try again",
  primaryAction,
  secondaryAction,
  fullPage = false,
}: ErrorStateProps) {
  const palette = SEVERITY_STYLES[severity];

  const card = (
    <Paper
      role="alert"
      aria-live={severity === "error" ? "assertive" : "polite"}
      variant="outlined"
      sx={{
        width: fullPage ? "min(100%, 540px)" : "100%",
        p: { xs: 3, sm: 4 },
        borderRadius: 2.5,
        borderColor: palette.border,
        bgcolor: identityColors.paper,
        boxShadow: identityColors.shadowPanel,
        textAlign: "left",
      }}
    >
      <Stack spacing={2.25}>
        <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
          <Box
            aria-hidden="true"
            sx={{
              width: 44,
              height: 44,
              borderRadius: 2,
              bgcolor: palette.bg,
              color: palette.accent,
              display: "grid",
              placeItems: "center",
              flexShrink: 0,
            }}
          >
            {palette.icon}
          </Box>
          {badge ? (
            <Chip
              size="small"
              label={badge}
              sx={{
                bgcolor: palette.bg,
                color: palette.accent,
                fontFamily: "var(--font-mono), monospace",
                fontWeight: 600,
                fontSize: "0.72rem",
                letterSpacing: "0.04em",
              }}
            />
          ) : null}
        </Stack>

        <Box>
          <Typography
            component={fullPage ? "h1" : "h2"}
            variant={fullPage ? "h3" : "h4"}
            sx={{ color: identityColors.ink }}
          >
            {title}
          </Typography>
          <Typography variant="body1" color="text.secondary" sx={{ mt: 1, maxWidth: "56ch" }}>
            {message}
          </Typography>
        </Box>

        {reference ? (
          <Box
            sx={{
              px: 1.5,
              py: 1,
              borderRadius: 1.5,
              bgcolor: identityColors.surface,
              border: `1px solid ${identityColors.border}`,
              fontFamily: "var(--font-mono), monospace",
              fontSize: "0.78rem",
              color: identityColors.muted,
              wordBreak: "break-word",
            }}
          >
            Reference: {reference}
          </Box>
        ) : null}

        {onRetry || primaryAction || secondaryAction ? (
          <Stack
            direction={{ xs: "column", sm: "row" }}
            spacing={1.25}
            sx={{ pt: 0.5, alignItems: { xs: "stretch", sm: "center" } }}
          >
            {onRetry ? (
              <Button
                type="button"
                variant="contained"
                color="primary"
                onClick={onRetry}
                startIcon={<RefreshRounded />}
                sx={{ minHeight: 44, px: 2.5 }}
              >
                {retryLabel}
              </Button>
            ) : null}
            {primaryAction}
            {secondaryAction}
          </Stack>
        ) : null}
      </Stack>
    </Paper>
  );

  if (!fullPage) return card;

  return (
    <Box
      sx={{
        flex: 1,
        minHeight: "min(68vh, 560px)",
        display: "grid",
        placeItems: "center",
        bgcolor: identityColors.background,
        px: 2,
        py: { xs: 5, md: 8 },
      }}
    >
      {card}
    </Box>
  );
}
