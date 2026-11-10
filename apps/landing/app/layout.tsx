import "@identity/ui/globals.css";
import { LanguageBarSpacer, LanguageSwitcher } from "@identity/ui/components/language-switcher";
import { ThemeProvider } from "@identity/ui/components/theme-provider";
import { siteUrls } from "@identity/ui/utils/urls";
import type { Metadata, Viewport } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale } from "next-intl/server";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrls.landing),
  title: { default: "Identity — authentication and organization access", template: "%s · Identity" },
  description: "OAuth 2.0, OpenID Connect, SAML, SCIM and unlimited-depth organizations for your product.",
  openGraph: { type: "website", siteName: "Identity" },
};

export const viewport: Viewport = { themeColor: "#061B13" };

export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  const locale = await getLocale();
  return (
    <html lang={locale} data-scroll-behavior="smooth">
      <body>
        <NextIntlClientProvider>
          <ThemeProvider locale={locale}>
            <LanguageBarSpacer />
            {children}
            <LanguageSwitcher locale={locale} />
          </ThemeProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
