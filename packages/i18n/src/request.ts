import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import bn from "../messages/bn.json";
import en from "../messages/en.json";

export const LOCALE_COOKIE = "identity_locale";
export const locales = ["en", "bn"] as const;
export type Locale = (typeof locales)[number];

/** Cookie-based locale selection shared by every app. Unknown values fall back to English. */
export const requestConfig = getRequestConfig(async () => {
  const locale: Locale = (await cookies()).get(LOCALE_COOKIE)?.value === "bn" ? "bn" : "en";
  return { locale, timeZone: "UTC", messages: { ui: { ...en, ...(locale === "bn" ? bn : {}) } } };
});
