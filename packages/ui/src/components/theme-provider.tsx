"use client";

import { CssBaseline, ThemeProvider } from "@mui/material";
import { identityTheme } from "./theme";

export function MuiProvider({ children }: { children: React.ReactNode }) {
  return <ThemeProvider theme={identityTheme}><CssBaseline />{children}</ThemeProvider>;
}
