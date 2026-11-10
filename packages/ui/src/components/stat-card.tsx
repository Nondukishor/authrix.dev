import { Card, CardContent, Typography } from "@mui/material";
import type { ReactNode } from "react";

/** Single metric tile for dashboards. */
export function StatCard({ label, value, hint }: { label: ReactNode; value: ReactNode; hint?: ReactNode }) {
  return (
    <Card sx={{ height: "100%" }}>
      <CardContent>
        <Typography variant="body2" color="text.secondary">
          {label}
        </Typography>
        <Typography
          component="p"
          variant="h3"
          sx={{ mt: 0.75, fontSize: "1.9rem", fontVariantNumeric: "tabular-nums" }}
        >
          {value}
        </Typography>
        {hint ? (
          <Typography variant="caption" color="text.secondary">
            {hint}
          </Typography>
        ) : null}
      </CardContent>
    </Card>
  );
}
