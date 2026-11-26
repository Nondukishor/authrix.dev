import { Box } from "@mui/material";
import type { CSSProperties, ReactNode } from "react";
import { identityColors } from "../tokens";
import { contrastTextColor } from "../utils/color";
import { BrandMark } from "./brand-mark";

export type LoginPageType =
  | "login"
  | "register"
  | "reset"
  | "otp"
  | "webauthn"
  | "consent"
  | "error"
  | "info"
  | "update-profile"
  | "terms";

export type LoginThemeLayout = "keycloak.v1" | "keycloak.v2" | "split";

export type AuthShellProps = {
  eyebrow: ReactNode;
  title: ReactNode;
  description: ReactNode;
  /** Large statement on the brand panel (split layout desktop only). */
  tagline?: ReactNode;
  brandName?: string;
  primaryColor?: string;
  brandLogo?: string | null;
  faviconUrl?: string | null;
  backgroundColor?: string | null;
  customCss?: string | null;
  pageType?: LoginPageType;
  layout?: LoginThemeLayout;
  children: ReactNode;
};

const themedControlStyles = {
  "& .MuiButton-containedPrimary:not(.Mui-disabled), & .MuiButton-contained.MuiButton-colorPrimary:not(.Mui-disabled)": {
    backgroundColor: "var(--login-primary)",
    color: "var(--login-primary-text)",
  },
  "& .MuiButton-containedPrimary:not(.Mui-disabled):hover, & .MuiButton-contained.MuiButton-colorPrimary:not(.Mui-disabled):hover": {
    backgroundColor: "var(--login-primary)",
    filter: "brightness(0.92)",
  },
  "& .MuiButton-outlinedPrimary:not(.Mui-disabled), & .MuiButton-outlined.MuiButton-colorPrimary:not(.Mui-disabled)": {
    borderColor: "var(--login-primary)",
    color: "var(--login-primary)",
  },
  "& .MuiButton-textPrimary:not(.Mui-disabled), & .MuiButton-text.MuiButton-colorPrimary:not(.Mui-disabled), & a:not(.MuiButton-root)": {
    color: "var(--login-primary)",
  },
  "& .MuiOutlinedInput-root.Mui-focused .MuiOutlinedInput-notchedOutline": {
    borderColor: "var(--login-primary)",
  },
  "& .MuiInputLabel-root.Mui-focused": {
    color: "var(--login-primary)",
  },
} as const;

/**
 * Login Theme v2 layout: defaults to Keycloak 26 PatternFly 5 (`keycloak.v2`) centered card look,
 * with optional two-column `split` layout. Exposes stable `.pf-v5-c-login`, `.kc-login-card`,
 * `.login-main` and `data-kc-page` hooks so installed themes can style every login page type.
 */
export function AuthShell({
  eyebrow,
  title,
  description,
  tagline,
  brandName = "Identity",
  primaryColor = identityColors.primary,
  brandLogo = null,
  faviconUrl = null,
  backgroundColor = null,
  customCss = null,
  pageType = "login",
  layout = "keycloak.v2",
  children,
}: AuthShellProps) {
  const cssVars = {
    "--login-primary": primaryColor,
    "--login-primary-text": contrastTextColor(primaryColor),
  } as CSSProperties;

  if (layout === "split") {
    return (
      <Box
        component="main"
        className="kc-login"
        data-kc-theme="keycloak.v2"
        data-kc-layout="split"
        data-kc-page={pageType}
        style={cssVars}
        sx={{
          display: "grid",
          minHeight: "calc(100svh - 48px)",
          gridTemplateRows: "auto 1fr",
          backgroundColor: backgroundColor || identityColors.paper,
          "@media (min-width:900px)": {
            gridTemplateColumns: "minmax(0,2fr) minmax(0,3fr)",
            gridTemplateRows: "repeat(1,minmax(0,1fr))",
          },
          ...themedControlStyles,
        }}
      >
        {faviconUrl ? <link rel="icon" href={faviconUrl} /> : null}
        {customCss ? <style dangerouslySetInnerHTML={{ __html: customCss }} /> : null}
        <Box
          component="aside"
          className="brand-panel kc-login-aside"
          sx={{
            backgroundImage: identityColors.brandGradient,
            position: "relative",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            overflow: "hidden",
            backgroundColor: identityColors.forest,
            px: 3,
            py: 2.5,
            color: identityColors.paper,
            "@media (min-width:900px)": { minHeight: "calc(100svh - 48px)", p: 5 },
            "@media (min-width:1536px)": { p: 8 },
          }}
        >
          {brandLogo ? (
            <Box
              component="img"
              className="kc-login-logo"
              src={brandLogo}
              alt={brandName}
              sx={{
                position: "relative",
                maxHeight: 28,
                maxWidth: 140,
                objectFit: "contain",
                objectPosition: "left",
              }}
            />
          ) : (
            <BrandMark inverse label={brandName} />
          )}
          <Box
            sx={{
              position: "relative",
              display: "none",
              pb: "7vh",
              pt: 8,
              "@media (min-width:900px)": { display: "block" },
            }}
          >
            <Box
              component="p"
              className="kc-login-eyebrow"
              sx={{
                fontSize: "0.75rem",
                fontWeight: 600,
                textTransform: "uppercase",
                letterSpacing: "0.18em",
                color: identityColors.mint,
              }}
            >
              {eyebrow}
            </Box>
            {tagline ? (
              <Box
                component="p"
                sx={{
                  mt: 2,
                  fontSize: "clamp(2.1rem,4.4vw,4.75rem)",
                  fontWeight: 600,
                  lineHeight: "1.05",
                  letterSpacing: "-0.055em",
                }}
              >
                {tagline}
              </Box>
            ) : null}
          </Box>
        </Box>
        <Box
          component="section"
          className="login-main"
          sx={{
            display: "flex",
            minWidth: 0,
            alignItems: "center",
            justifyContent: "center",
            px: 3,
            py: 5,
            "@media (min-width:900px)": { px: 5, py: 7 },
          }}
        >
          <Box className="kc-login-card" sx={{ width: "100%", maxWidth: "26rem" }}>
            <Box
              component="h1"
              className="kc-login-title"
              sx={{
                fontSize: "clamp(2rem,5vw,2.75rem)",
                fontWeight: 700,
                lineHeight: "1.1",
                letterSpacing: "-0.045em",
                color: identityColors.ink,
              }}
            >
              {title}
            </Box>
            <Box
              component="p"
              className="kc-login-subtitle"
              sx={{ mt: 1.25, fontSize: "1rem", lineHeight: "1.5rem", color: identityColors.muted }}
            >
              {description}
            </Box>
            <Box className="kc-login-body" sx={{ mt: 3 }}>
              {children}
            </Box>
          </Box>
        </Box>
      </Box>
    );
  }

  const canvasColor = backgroundColor || "#151515";
  const lightCanvas = backgroundColor ? contrastTextColor(backgroundColor) === identityColors.ink : false;

  return (
    <Box
      component="main"
      className="pf-v5-c-login kc-login"
      data-kc-theme="keycloak.v2"
      data-kc-layout="keycloak.v2"
      data-kc-page={pageType}
      style={cssVars}
      sx={{
        minHeight: "calc(100svh - 48px)",
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        backgroundColor: canvasColor,
        backgroundImage: backgroundColor
          ? "none"
          : "radial-gradient(circle at 18% 12%, rgba(0, 102, 204, 0.22), transparent 45%), radial-gradient(circle at 82% 88%, rgba(8, 122, 78, 0.2), transparent 48%)",
        px: { xs: 2, sm: 3 },
        py: { xs: 3, sm: 5 },
        ...themedControlStyles,
      }}
    >
      {faviconUrl ? <link rel="icon" href={faviconUrl} /> : null}
      {customCss ? <style dangerouslySetInnerHTML={{ __html: customCss }} /> : null}
      <Box
        className="pf-v5-c-login__container kc-login-container"
        sx={{
          width: "100%",
          maxWidth: "33rem",
          mx: "auto",
          minWidth: 0,
        }}
      >
        <Box
          component="header"
          className="pf-v5-c-login__header kc-login-header"
          sx={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 1.5,
            mb: 2.5,
            color: lightCanvas ? identityColors.ink : identityColors.paper,
          }}
        >
          {brandLogo ? (
            <Box
              component="img"
              className="kc-login-logo"
              src={brandLogo}
              alt={brandName}
              sx={{
                maxHeight: 32,
                maxWidth: 160,
                objectFit: "contain",
                objectPosition: "left",
              }}
            />
          ) : (
            <BrandMark inverse={!lightCanvas} label={brandName} />
          )}
          <Box
            component="p"
            className="kc-login-eyebrow"
            sx={{
              m: 0,
              fontSize: "0.75rem",
              fontWeight: 600,
              textTransform: "uppercase",
              letterSpacing: "0.14em",
              color: lightCanvas ? identityColors.muted : "rgba(255, 255, 255, 0.78)",
            }}
          >
            {eyebrow}
          </Box>
        </Box>
        <Box
          component="section"
          className="pf-v5-c-login__main login-main kc-login-card"
          sx={{
            backgroundColor: identityColors.paper,
            borderRadius: "8px",
            borderTop: "4px solid var(--login-primary)",
            borderLeft: `1px solid ${identityColors.border}`,
            borderRight: `1px solid ${identityColors.border}`,
            borderBottom: `1px solid ${identityColors.border}`,
            boxShadow: lightCanvas
              ? "0 0.25rem 1rem rgba(15, 23, 42, 0.08)"
              : "0 0.75rem 2rem rgba(0, 0, 0, 0.36)",
            p: { xs: 3, sm: 4.5 },
            minWidth: 0,
          }}
        >
          <Box className="pf-v5-c-login__main-header kc-login-main-header">
            <Box
              component="h1"
              className="pf-v5-c-title kc-login-title"
              sx={{
                m: 0,
                fontSize: "clamp(1.625rem, 4vw, 2rem)",
                fontWeight: 600,
                lineHeight: 1.2,
                letterSpacing: "-0.02em",
                color: identityColors.ink,
              }}
            >
              {title}
            </Box>
            {description ? (
              <Box
                component="p"
                className="kc-login-subtitle"
                sx={{
                  mt: 1,
                  mb: 0,
                  fontSize: "0.9375rem",
                  lineHeight: "1.5rem",
                  color: identityColors.muted,
                }}
              >
                {description}
              </Box>
            ) : null}
          </Box>
          <Box className="pf-v5-c-login__main-body kc-login-body" sx={{ mt: 3 }}>
            {children}
          </Box>
        </Box>
      </Box>
    </Box>
  );
}
