import { useText, withOverrides, type TextOverrides } from "@identity/i18n/text";
import {
  AuthShell as SharedAuthShell,
  type AuthShellProps,
  type LoginPageType,
  type LoginThemeLayout,
} from "@identity/ui/components/auth-shell";
import { identityColors } from "@identity/ui/tokens";
import type { LoginBrandingShape } from "@/lib/identity-api";

export { contrastTextColor } from "@identity/ui/utils/color";
export type { LoginPageType, LoginThemeLayout };

/** Dashboard sign-in layout: applies locale + theme message overrides, then renders the PatternFly 5 v2 shell. */
export function AuthShell({
  eyebrow,
  title,
  description,
  brandName,
  primaryColor,
  brandLogo,
  faviconUrl,
  backgroundColor,
  customCss,
  branding,
  textOverrides,
  ...rest
}: Omit<AuthShellProps, "eyebrow" | "title" | "description" | "tagline"> & {
  eyebrow: string;
  title: string;
  description: string;
  branding?: LoginBrandingShape | null;
  textOverrides?: TextOverrides;
}) {
  const tx = withOverrides(useText(), textOverrides);
  const resolvedBrandName = brandName ?? branding?.brand_name ?? "Identity";
  return (
    <SharedAuthShell
      {...rest}
      eyebrow={tx(eyebrow)}
      title={tx(title)}
      description={description ? tx(description) : ""}
      brandName={tx(resolvedBrandName)}
      primaryColor={primaryColor ?? branding?.primary_color ?? identityColors.primary}
      brandLogo={brandLogo ?? branding?.logo_url ?? null}
      faviconUrl={faviconUrl ?? branding?.favicon_url ?? null}
      backgroundColor={backgroundColor ?? branding?.background_color ?? null}
      customCss={customCss ?? branding?.custom_css ?? null}
      tagline={
        <>
          {tx("One account.")}
          <br />
          {tx("Simple access.")}
        </>
      }
    />
  );
}
