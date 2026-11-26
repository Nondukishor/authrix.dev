import { Card, CardContent, Typography } from "@mui/material";
import type { ReactNode } from "react";

/** Single metric tile for dashboards with tabular numbers and subtle hover lift. */
export function StatCard({ label, value, hint }: { label: ReactNode; value: ReactNode; hint?: ReactNode }) {
  return (
    <Card className="ts-card-lift" sx={{ height: "100%" }}>
      <CardContent sx={{ p: 2.5 }}>
        <Typography variant="overline" color="text.secondary" sx={{ display: "block" }}>
          {label}
        </Typography>
        <Typography
          component="p"
          variant="h3"
          sx={{
            mt: 0.75,
            fontSize: "1.9rem",
            fontWeight: 650,
            letterSpacing: "-0.03em",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {value}
        </Typography>
        {hint ? (
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
            {hint}
          </Typography>
        ) : null}
      </CardContent>
    </Card>
  );
}
