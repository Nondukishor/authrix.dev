import { identityColors } from "../design-tokens";
import { Box } from "@mui/material";
import type { CSSProperties, ReactNode } from "react";
import { BrandMark } from "./brand";

export function contrastTextColor(color: string): "#000000" | "#FFFFFF" {
  const valid = /^#[0-9A-Fa-f]{6}$/.test(color) ? color.slice(1) : identityColors.primary.slice(1);
  const channels = [0, 2, 4].map((offset) => Number.parseInt(valid.slice(offset, offset + 2), 16) / 255);
  const [r, g, b] = channels.map((channel) => channel <= 0.04045
    ? channel / 12.92
    : ((channel + 0.055) / 1.055) ** 2.4);
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const whiteContrast = 1.05 / (luminance + 0.05);
  const blackContrast = (luminance + 0.05) / 0.05;
  return blackContrast >= whiteContrast ? "#000000" : "#FFFFFF";
}

export function AuthShell({
  eyebrow,
  title,
  description,
  brandName = "Identity",
  primaryColor = identityColors.primary,
  brandLogo = null,
  children,
}: {
  eyebrow: string;
  title: string;
  description: string;
  brandName?: string;
  primaryColor?: string;
  brandLogo?: string | null;
  children: ReactNode;
}) {
  return (
    <Box component="main" sx={{"display":"grid","minHeight":"100svh","gridTemplateRows":"auto 1fr","backgroundColor":"#fff","@media (min-width:900px)":{"gridTemplateColumns":"minmax(0,2fr) minmax(0,3fr)","gridTemplateRows":"repeat(1,minmax(0,1fr))"}}}>
      <Box component="aside" sx={{"backgroundImage":identityColors.brandGradient,"position":"relative","display":"flex","flexDirection":"column","justifyContent":"space-between","overflow":"hidden","backgroundColor":identityColors.forest,"px":3,"py":2.5,"color":"#fff","@media (min-width:900px)":{"minHeight":"100svh","p":5},"@media (min-width:1536px)":{"p":8}}}>
        {brandLogo
          ? <Box component="img" src={brandLogo} alt={brandName} sx={{"position":"relative","maxHeight":6,"maxWidth":28,"objectFit":"contain","objectPosition":"left"}} />
          : <BrandMark inverse label={brandName} />}
        <Box component="div" sx={{"position":"relative","display":"none","pb":"7vh","pt":8,"@media (min-width:900px)":{"display":"block"}}}>
          <Box component="p" sx={{"fontSize":"0.75rem","fontWeight":600,"textTransform":"uppercase","letterSpacing":"0.18em","color":identityColors.mint}}>{eyebrow}</Box>
          <Box component="p" sx={{"mt":2,"fontSize":"clamp(2.1rem,4.4vw,4.75rem)","fontWeight":600,"lineHeight":"1.05","letterSpacing":"-0.055em"}}>
            One account.
            <br />Simple access.
          </Box>
        </Box>
      </Box>
      <Box component="section" sx={{"display":"flex","minWidth":0,"alignItems":"center","justifyContent":"center","px":3,"py":5,"@media (min-width:900px)":{"px":5,"py":7}}}>
        <Box component="div" sx={{"width":"100%","maxWidth":"26rem"}}>
          <Box component="h1" sx={{"fontSize":"clamp(2rem,5vw,2.75rem)","fontWeight":700,"lineHeight":"1.1","letterSpacing":"-0.045em","color":identityColors.ink}}>{title}</Box>
          <Box component="p" sx={{"mt":1.25,"fontSize":"1rem","lineHeight":"1.5rem","color":identityColors.muted}}>{description}</Box>
          <Box component="div" sx={{"mt":3}} style={{ "--login-primary": primaryColor, "--login-primary-text": contrastTextColor(primaryColor) } as CSSProperties}>{children}</Box>
        </Box>
      </Box>
    </Box>
  );
}
