import { Box, Stack, Typography } from "@mui/material";
import type { ReactNode } from "react";

/** Title block for a page or dashboard section, with optional actions on the right. */
export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  headingLevel = "h1",
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  headingLevel?: "h1" | "h2";
}) {
  return (
    <Stack
      direction={{ xs: "column", sm: "row" }}
      spacing={2}
      sx={{ alignItems: { sm: "flex-end" }, justifyContent: "space-between", mb: 3 }}
    >
      <Box sx={{ minWidth: 0 }}>
        {eyebrow ? (
          <Typography variant="overline" color="secondary.dark">
            {eyebrow}
          </Typography>
        ) : null}
        <Typography component={headingLevel} variant="h2" sx={{ mt: eyebrow ? 0.5 : 0 }}>
          {title}
        </Typography>
        {description ? (
          <Typography color="text.secondary" sx={{ mt: 1, maxWidth: 760 }}>
            {description}
          </Typography>
        ) : null}
      </Box>
      {actions ? (
        <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
          {actions}
        </Stack>
      ) : null}
    </Stack>
  );
}
