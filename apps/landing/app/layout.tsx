import "@identity/ui/globals.css";
import { ThemeProvider } from "@identity/ui/components/theme-provider";
import { siteUrls } from "@identity/ui/utils/urls";
import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getLocale } from "next-intl/server";
import type { ReactNode } from "react";

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(siteUrls.landing),
  title: { default: "isauthrisk.com — Identity and access for multi-tenant software", template: "%s · isauthrisk.com" },
  description: "OAuth 2.0, OpenID Connect, SAML 2.0, SCIM, passkeys, and unlimited-depth organizations in one Rust identity server.",
  openGraph: { type: "website", siteName: "isauthrisk.com" },
};

export const viewport: Viewport = { themeColor: "#0A0D14" };

export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  const locale = await getLocale();
  return (
    <html
      lang={locale}
      data-type="software"
      data-radius="sharp"
      data-buttons="solid"
      data-motion="full"
      data-scroll-behavior="smooth"
      className={`${plusJakarta.variable} ${jetbrainsMono.variable}`}
    >
      <head>
        <meta name="page-type" content="software" />
        <meta name="site-kind" content="software" />
      </head>
      <body>
        <a href="#main-content" className="ts-skip-link">
          Skip to main content
        </a>
        <NextIntlClientProvider>
          <ThemeProvider locale={locale}>{children}</ThemeProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
