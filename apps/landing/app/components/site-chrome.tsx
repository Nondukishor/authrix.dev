import { getText } from "@identity/i18n/server";
import { LanguageSwitcher } from "@identity/ui/components/language-switcher";
import { SiteFooter } from "@identity/ui/components/site-footer";
import { SiteHeader } from "@identity/ui/components/site-header";
import { dashboardUrl } from "@identity/ui/utils/urls";
import { Box, Button } from "@mui/material";
import { getLocale } from "next-intl/server";
import type { ReactNode } from "react";

/** Header + flex main shell + footer for pricing, documentation, and error pages. */
export async function SiteChrome({ children }: { children: ReactNode }) {
  const [tx, locale] = await Promise.all([getText(), getLocale()]);
  return (
    <Box sx={{ minHeight: "100vh", display: "flex", flexDirection: "column", bgcolor: "background.default" }}>
      <SiteHeader
        homeLabel={tx("isauthrisk.com home")}
        brandLabel="isauthrisk.com"
        nav={[
          { label: tx("Capabilities"), href: "/#capabilities" },
          { label: tx("Architecture"), href: "/#architecture" },
          { label: tx("Pricing"), href: "/pricing" },
          { label: tx("Documentation"), href: "/docs" },
        ]}
        languageControl={<LanguageSwitcher locale={locale} inline />}
        actions={
          <>
            <Button href={dashboardUrl("/login")} color="inherit" sx={{ minHeight: 44 }}>
              {tx("Sign in")}
            </Button>
            <Button
              href={dashboardUrl("/signup/owner")}
              variant="contained"
              color="primary"
              sx={{ minHeight: 44, px: 2.25 }}
            >
              {tx("Start workspace")}
            </Button>
          </>
        }
      />
      <Box component="main" id="main-content" tabIndex={-1} sx={{ flex: 1, display: "flex", flexDirection: "column", outline: "none" }}>
        {children}
      </Box>
      <SiteFooter
        note={tx(
          "isauthrisk.com — Rust identity server with OAuth 2.0, OpenID Connect, SAML 2.0, SCIM 2.0, passkeys, and unlimited-depth organizations.",
        )}
        groups={[
          {
            title: tx("Product"),
            links: [
              { label: tx("Capabilities"), href: "/#capabilities" },
              { label: tx("Architecture"), href: "/#architecture" },
              { label: tx("Pricing"), href: "/pricing" },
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
              { label: tx("Create a workspace"), href: dashboardUrl("/signup/owner") },
              { label: tx("Sign in"), href: dashboardUrl("/login") },
            ],
          },
        ]}
      />
    </Box>
  );
}
