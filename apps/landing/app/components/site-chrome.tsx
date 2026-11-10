import { getText } from "@identity/i18n/server";
import { LanguageSwitcher } from "@identity/ui/components/language-switcher";
import { SiteFooter } from "@identity/ui/components/site-footer";
import { SiteHeader } from "@identity/ui/components/site-header";
import { identityColors } from "@identity/ui/tokens";
import { dashboardUrl } from "@identity/ui/utils/urls";
import { Button } from "@mui/material";
import { getLocale } from "next-intl/server";
import type { ReactNode } from "react";

/** Header + footer for pricing and documentation pages. */
export async function SiteChrome({ children }: { children: ReactNode }) {
  const [tx, locale] = await Promise.all([getText(), getLocale()]);
  return (
    <>
      <SiteHeader
        homeLabel={tx("Identity home")}
        brandLabel={tx("Identity")}
        nav={[
          { label: tx("Product"), href: "/#platform" },
          { label: tx("Pricing"), href: "/pricing" },
          { label: tx("Documentation"), href: "/docs" },
        ]}
        languageControl={<LanguageSwitcher locale={locale} inline />}
        actions={
          <>
            <Button href={dashboardUrl("/login")} color="inherit">
              {tx("Log in")}
            </Button>
            <Button
              href="/pricing"
              variant="contained"
              color="secondary"
              sx={{
                minHeight: 44,
                px: 2.5,
                fontWeight: 700,
                color: identityColors.ink,
                bgcolor: identityColors.secondary,
                "&:hover": { bgcolor: identityColors.mint },
              }}
            >
              {tx("Sign up")}
            </Button>
          </>
        }
      />
      {children}
      <SiteFooter
        note={tx(
          "Authentication and access management for applications, organizations, and customer-facing products.",
        )}
        groups={[
          {
            title: tx("Product"),
            links: [
              { label: tx("Platform"), href: "/#platform" },
              { label: tx("Pricing"), href: "/pricing" },
              { label: tx("Environments"), href: "/#environments" },
            ],
          },
          {
            title: tx("Developers"),
            links: [
              { label: tx("Documentation"), href: "/docs" },
              { label: tx("Quickstart"), href: "/docs/quickstart" },
              { label: tx("API documentation"), href: dashboardUrl("/swagger-ui/") },
            ],
          },
          {
            title: tx("Get started"),
            links: [
              { label: tx("Create a workspace"), href: "/pricing" },
              { label: tx("Sign in"), href: dashboardUrl("/login") },
            ],
          },
        ]}
      />
    </>
  );
}
