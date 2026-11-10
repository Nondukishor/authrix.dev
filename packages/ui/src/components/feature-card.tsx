import { Box, Card, CardContent, Typography } from "@mui/material";
import type { ReactNode } from "react";

/** Icon, title and short description. Use in grids. */
export function FeatureCard({
  icon,
  title,
  children,
}: {
  icon?: ReactNode;
  title: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card sx={{ height: "100%", borderRadius: 3 }}>
      <CardContent sx={{ p: 3 }}>
        {icon ? (
          <Box
            aria-hidden="true"
            sx={{
              display: "inline-grid",
              placeItems: "center",
              width: 44,
              height: 44,
              borderRadius: 2,
              bgcolor: "primary.light",
              color: "primary.dark",
              mb: 2,
            }}
          >
            {icon}
          </Box>
        ) : null}
        <Typography component="h3" variant="h4">
          {title}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {children}
        </Typography>
      </CardContent>
    </Card>
  );
}
