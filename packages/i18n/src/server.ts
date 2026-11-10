import { getLocale, getTranslations } from "next-intl/server";
import { createText } from "./text";

/** Server-component equivalent of `useText()`. */
export async function getText() {
  return createText(await getTranslations("ui"), await getLocale());
}
