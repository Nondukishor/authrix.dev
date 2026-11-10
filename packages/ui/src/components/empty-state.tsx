import { Box, Paper, Typography } from "@mui/material";
import type { ReactNode } from "react";

/** Placeholder when a list or section has nothing to show yet. */
export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <Paper
      variant="outlined"
      sx={{ p: { xs: 3, md: 5 }, textAlign: "center", borderStyle: "dashed", borderRadius: 3 }}
    >
      {icon ? (
        <Box aria-hidden="true" sx={{ color: "text.secondary", mb: 1.5, "& svg": { fontSize: 40 } }}>
          {icon}
        </Box>
      ) : null}
      <Typography component="h3" variant="h4">
        {title}
      </Typography>
      {description ? (
        <Typography color="text.secondary" sx={{ mt: 1, maxWidth: 520, mx: "auto" }}>
          {description}
        </Typography>
      ) : null}
      {action ? <Box sx={{ mt: 2.5 }}>{action}</Box> : null}
    </Paper>
  );
}
