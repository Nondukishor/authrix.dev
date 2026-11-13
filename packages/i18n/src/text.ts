import { useLocale, useTranslations } from "next-intl";
import keys from "../messages/keys.json";

type Translate = ReturnType<typeof useTranslations>;
/** Translate registered presentation copy. Unregistered content stays untouched. */
export function createText(translate: Translate, locale = "en") {
  function text<T>(value: T, values?: Record<string, string | number>): T {
    if (typeof value !== "string") return value;
    const key = (keys as Record<string, string>)[value];
    return (key ? translate(key, values) : value) as T;
  }
  return Object.assign(text, { locale });
}
export function useText() {
  return createText(useTranslations("ui"), useLocale());
}

/** Text overrides from a login theme: `{locale: {source text: replacement}}`. */
export type TextOverrides = Record<string, Record<string, string>> | null | undefined;

/**
 * Applies a login theme's text overrides for the active locale (exact locale first, then its
 * base language). Other locales keep their normal translations. Replacements are plain text.
 */
export function withOverrides<T extends ReturnType<typeof createText>>(text: T, overrides: TextOverrides): T {
  if (!overrides) return text;
  const locale = text.locale;
  const table: Record<string, string> = { ...(overrides[locale.split("-")[0]] ?? {}), ...(overrides[locale] ?? {}) };
  if (Object.keys(table).length === 0) return text;
  function themed<V>(value: V, values?: Record<string, string | number>): V {
    if (typeof value === "string" && Object.hasOwn(table, value)) return table[value] as V;
    return text(value, values);
  }
  return Object.assign(themed, { locale }) as T;
}
