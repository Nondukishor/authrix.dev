import "@identity/ui/globals.css";
import { LanguageBarSpacer, LanguageSwitcher } from "@identity/ui/components/language-switcher";
import { ThemeProvider } from "@identity/ui/components/theme-provider";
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
  title: {
    default: "isauthrisk.com Console",
    template: "%s · isauthrisk.com",
  },
  description: "Manage identity workspaces, applications, users, organizations, and security.",
  robots: { index: false, follow: false },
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
      <body>
        <a href="#main-content" className="ts-skip-link">
          Skip to main content
        </a>
        <NextIntlClientProvider>
          <ThemeProvider locale={locale}>
            <LanguageBarSpacer />
            <div id="main-content" tabIndex={-1} style={{ outline: "none" }}>
              {children}
            </div>
            <LanguageSwitcher locale={locale} />
          </ThemeProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
