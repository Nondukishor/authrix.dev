import "@identity/ui/globals.css";
import { LanguageBarSpacer, LanguageSwitcher } from "@identity/ui/components/language-switcher";
import { ThemeProvider } from "@identity/ui/components/theme-provider";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale } from "next-intl/server";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: {
    default: "Identity dashboard",
    template: "%s · Identity",
  },
  description: "Manage identity workspaces, applications, users, organizations and security.",
  robots: { index: false, follow: false },
};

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
