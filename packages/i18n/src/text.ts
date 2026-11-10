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
