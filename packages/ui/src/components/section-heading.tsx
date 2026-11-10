import { Box, Typography } from "@mui/material";
import type { ReactNode } from "react";

/** Overline + heading + lead paragraph for marketing sections. */
export function SectionHeading({
  id,
  eyebrow,
  title,
  description,
  align = "left",
}: {
  id?: string;
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  align?: "left" | "center";
}) {
  return (
    <Box sx={{ maxWidth: 780, mx: align === "center" ? "auto" : 0, textAlign: align }}>
      {eyebrow ? (
        <Typography variant="overline" color="secondary.dark">
          {eyebrow}
        </Typography>
      ) : null}
      <Typography id={id} component="h2" variant="h2" sx={{ mt: 1 }}>
        {title}
      </Typography>
      {description ? (
        <Typography color="text.secondary" sx={{ mt: 1.5, fontSize: "1.08rem" }}>
          {description}
        </Typography>
      ) : null}
    </Box>
  );
}
