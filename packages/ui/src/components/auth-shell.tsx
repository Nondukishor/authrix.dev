import { Box } from "@mui/material";
import type { CSSProperties, ReactNode } from "react";
import { identityColors } from "../tokens";
import { contrastTextColor } from "../utils/color";
import { BrandMark } from "./brand-mark";

export type AuthShellProps = {
  eyebrow: ReactNode;
  title: ReactNode;
  description: ReactNode;
  /** Large statement on the brand panel (desktop only). */
  tagline?: ReactNode;
  brandName?: string;
  primaryColor?: string;
  brandLogo?: string | null;
  faviconUrl?: string | null;
  backgroundColor?: string | null;
  children: ReactNode;
};

/** Two-column sign-in layout with a tenant-brandable accent. Pass already-translated text. */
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
  children,
}: AuthShellProps) {
  return (
    <Box
      component="main"
      sx={{
        display: "grid",
        minHeight: "calc(100svh - 48px)",
        gridTemplateRows: "auto 1fr",
        backgroundColor: backgroundColor || identityColors.paper,
        "@media (min-width:900px)": {
          gridTemplateColumns: "minmax(0,2fr) minmax(0,3fr)",
          gridTemplateRows: "repeat(1,minmax(0,1fr))",
        },
      }}
    >
      {faviconUrl ? <link rel="icon" href={faviconUrl} /> : null}
      <Box
        component="aside"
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
            src={brandLogo}
            alt={brandName}
            sx={{
              position: "relative",
              maxHeight: 24,
              maxWidth: 112,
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
        <Box sx={{ width: "100%", maxWidth: "26rem" }}>
          <Box
            component="h1"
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
            sx={{ mt: 1.25, fontSize: "1rem", lineHeight: "1.5rem", color: identityColors.muted }}
          >
            {description}
          </Box>
          <Box
            sx={{ mt: 3 }}
            style={
              {
                "--login-primary": primaryColor,
                "--login-primary-text": contrastTextColor(primaryColor),
              } as CSSProperties
            }
          >
            {children}
          </Box>
        </Box>
      </Box>
    </Box>
  );
}
