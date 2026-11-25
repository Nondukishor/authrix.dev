import { cookies } from "next/headers";
import { getThemeContext, type ThemeContext } from "./identity-api";

export type ThemeSearchParams = {
  return_to?: string | string[];
  realm_id?: string | string[];
  key?: string | string[];
};

export function singleParam(value?: string | string[]): string {
  return typeof value === "string" ? value : "";
}

export async function resolveBrowserTheme(query: ThemeSearchParams = {}): Promise<ThemeContext> {
  const store = await cookies();
  const cookieHeader = store
    .getAll()
    .map((entry) => `${entry.name}=${entry.value}`)
    .join("; ");
  return getThemeContext({
    returnTo: singleParam(query.return_to) || undefined,
    realmId: singleParam(query.realm_id) || undefined,
    key: singleParam(query.key) || undefined,
    cookieHeader: cookieHeader || undefined,
  });
}
