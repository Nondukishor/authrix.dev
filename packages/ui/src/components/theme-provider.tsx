"use client";

import { AppRouterCacheProvider } from "@mui/material-nextjs/v16-appRouter";
import { CssBaseline, ThemeProvider as MuiThemeProvider } from "@mui/material";
import { createTheme } from "@mui/material/styles";
import { bnBD, enUS } from "@mui/material/locale";
import { useMemo, type ReactNode } from "react";
import { identityTheme } from "../theme/theme";

const muiLocales = { en: enUS, bn: bnBD } as const;
export type SupportedLocale = keyof typeof muiLocales;

/** Theme + Emotion cache for the App Router. Use once in each app's root layout. */
export function ThemeProvider({ locale = "en", children }: { locale?: string; children: ReactNode }) {
  const theme = useMemo(
    () => createTheme(identityTheme, muiLocales[locale as SupportedLocale] ?? enUS),
    [locale],
  );
  return (
    <AppRouterCacheProvider options={{ enableCssLayer: true }}>
      <MuiThemeProvider theme={theme}>
        <CssBaseline />
        {children}
      </MuiThemeProvider>
    </AppRouterCacheProvider>
  );
}
