import { createTheme, alpha } from "@mui/material/styles";

import { identityColors as colors } from "../tokens";

const ink = colors.ink;
const green = colors.primary;
const mint = colors.secondary;

export const identityTheme = createTheme({
  cssVariables: true,
  palette: {
    mode: "light",
    primary: {
      main: green,
      dark: colors.primaryDark,
      light: colors.primaryLight,
      contrastText: colors.paper,
    },
    secondary: {
      main: mint,
      dark: colors.secondaryDark,
      light: colors.primaryLight,
      contrastText: colors.ink,
    },
    info: { main: colors.primary, light: colors.primaryLight, dark: colors.primaryDark },
    success: { main: colors.success, light: colors.successLight, dark: colors.primaryDark },
    warning: { main: colors.warning, light: colors.warningLight, dark: colors.warning },
    error: { main: colors.error, light: colors.errorLight, dark: colors.error },
    background: { default: colors.background, paper: colors.paper },
    text: { primary: ink, secondary: colors.muted, disabled: colors.disabled },
    divider: colors.border,
    action: { hover: alpha(green, 0.055), selected: alpha(green, 0.1), focus: alpha(green, 0.15) },
  },
  typography: {
    fontFamily: 'Inter, "Noto Sans Bengali", "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
    h1: {
      fontSize: "clamp(2.4rem, 5vw, 4.35rem)",
      fontWeight: 750,
      letterSpacing: "-0.045em",
      lineHeight: 1.06,
    },
    h2: {
      fontSize: "clamp(1.7rem, 3vw, 2.35rem)",
      fontWeight: 700,
      letterSpacing: "-0.035em",
      lineHeight: 1.15,
    },
    h3: { fontSize: "1.25rem", fontWeight: 700, letterSpacing: "-0.02em" },
    h4: { fontSize: "1.1rem", fontWeight: 700 },
    subtitle1: { fontSize: "1.05rem", fontWeight: 600 },
    body1: { lineHeight: 1.65 },
    body2: { lineHeight: 1.6 },
    overline: { fontSize: "0.73rem", fontWeight: 700, letterSpacing: "0.14em", lineHeight: 1.5 },
  },
  shape: { borderRadius: 8 },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        "html, body": { minHeight: "100%" },
        a: { color: colors.primary, textUnderlineOffset: "3px" },
        "a:visited": { color: colors.primary },
        body: { backgroundColor: colors.background, color: ink, fontSize: 16 },
        "a:focus-visible, input:focus-visible:not(.MuiOutlinedInput-input), select:focus-visible, textarea:focus-visible":
          {
            outline: `3px solid ${green}`,
            outlineOffset: 3,
          },
        "::selection": { background: colors.primaryLight, color: ink },
        "@media (prefers-reduced-motion: reduce)": {
          "*, *::before, *::after": {
            scrollBehavior: "auto !important",
            animationDuration: "0.01ms !important",
            transitionDuration: "0.01ms !important",
          },
        },
      },
    },
    MuiPaper: { styleOverrides: { rounded: { borderRadius: 16 } } },
    MuiCard: {
      styleOverrides: {
        root: { border: `1px solid ${colors.border}`, boxShadow: colors.shadowCard },
      },
    },
    MuiButton: { styleOverrides: { root: { textTransform: "none" } } },
    MuiTextField: { defaultProps: { size: "medium" } },
    MuiAppBar: { styleOverrides: { root: { backgroundImage: "none", boxShadow: "none" } } },
    MuiChip: { styleOverrides: { root: { fontWeight: 650, borderRadius: 8 } } },
    MuiAlert: { styleOverrides: { root: { borderRadius: 12, alignItems: "flex-start" } } },
  },
});

export const identityBrand = { ink, green, mint } as const;
