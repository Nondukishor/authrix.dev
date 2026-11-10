import { Box, Typography } from "@mui/material";
import { identityColors } from "../tokens";

/** Pre-formatted code sample for documentation. */
export function CodeBlock({ code, language, title }: { code: string; language?: string; title?: string }) {
  return (
    <Box
      component="figure"
      sx={{
        m: 0,
        my: 2,
        borderRadius: 2,
        overflow: "hidden",
        border: 1,
        borderColor: identityColors.forestLight,
      }}
    >
      {title || language ? (
        <Typography
          component="figcaption"
          variant="caption"
          sx={{
            display: "block",
            px: 2,
            py: 0.75,
            bgcolor: identityColors.forestLight,
            color: identityColors.onDark,
          }}
        >
          {title ?? language}
        </Typography>
      ) : null}
      <Box
        component="pre"
        tabIndex={0}
        sx={{
          m: 0,
          p: 2,
          overflowX: "auto",
          bgcolor: identityColors.forest,
          color: identityColors.onDark,
          fontSize: ".86rem",
          lineHeight: 1.6,
        }}
      >
        <code data-language={language}>{code}</code>
      </Box>
    </Box>
  );
}
