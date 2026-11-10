import { Box, type BoxProps } from "@mui/material";

/** Content for assistive technology only. */
export function VisuallyHidden(props: BoxProps) {
  return (
    <Box
      component="span"
      {...props}
      sx={{
        position: "absolute",
        width: 1,
        height: 1,
        overflow: "hidden",
        clipPath: "inset(50%)",
        whiteSpace: "nowrap",
      }}
    />
  );
}
