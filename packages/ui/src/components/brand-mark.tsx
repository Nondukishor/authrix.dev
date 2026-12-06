import { Box, Typography } from "@mui/material";
import { identityColors } from "../tokens";

/** Product geometric ring mark with wordmark (dealt mark: ring). */
export function BrandMark({ inverse = false, label = "isauthrisk.com" }: { inverse?: boolean; label?: string }) {
  const color = inverse ? identityColors.onDark : identityColors.ink;
  const accent = inverse ? identityColors.secondary : identityColors.primary;
  return (
    <Box
      component="span"
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: 1.25,
        color,
        fontWeight: 650,
        letterSpacing: "-0.03em",
      }}
    >
      <Box
        component="svg"
        aria-hidden="true"
        viewBox="0 0 32 32"
        fill="none"
        sx={{ width: 28, height: 28, flexShrink: 0 }}
      >
        <circle cx="16" cy="16" r="13" stroke="currentColor" strokeWidth="1.75" opacity="0.28" />
        <path
          d="M16 3a13 13 0 0 1 11.26 6.5"
          stroke={accent}
          strokeWidth="2.25"
          strokeLinecap="round"
        />
        <circle cx="16" cy="16" r="6.5" stroke="currentColor" strokeWidth="1.75" />
        <circle cx="16" cy="16" r="2.25" fill={accent} />
      </Box>
      <Typography
        component="span"
        sx={{ color: "inherit", fontSize: "1.05rem", fontWeight: "inherit", letterSpacing: "inherit" }}
      >
        {label}
      </Typography>
    </Box>
  );
}
