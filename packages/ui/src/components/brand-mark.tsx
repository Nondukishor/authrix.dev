import { Box, Typography } from "@mui/material";

/** Product logo mark with an optional wordmark. */
export function BrandMark({ inverse = false, label = "Identity" }: { inverse?: boolean; label?: string }) {
  const color = inverse ? "common.white" : "text.primary";
  return (
    <Box
      component="span"
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: 1.25,
        color,
        fontWeight: 700,
        letterSpacing: "-.03em",
      }}
    >
      <Box
        component="svg"
        aria-hidden="true"
        viewBox="0 0 36 36"
        fill="none"
        sx={{ width: 36, height: 36, flexShrink: 0 }}
      >
        <rect
          x="1"
          y="1"
          width="34"
          height="34"
          rx="10"
          stroke="currentColor"
          strokeWidth="1.5"
          opacity=".7"
        />
        <path
          d="m18 7 9 5.5v11L18 29l-9-5.5v-11L18 7Zm0 0v22m-9-16.5 9 5.5 9-5.5"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      </Box>
      <Typography
        component="span"
        sx={{ color: "inherit", fontSize: "1.15rem", fontWeight: "inherit", letterSpacing: "inherit" }}
      >
        {label}
      </Typography>
    </Box>
  );
}
