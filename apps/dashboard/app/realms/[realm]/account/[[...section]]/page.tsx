import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { AccountConsoleV3 } from "@/app/components/account-console-v3";

type Props = {
  params: Promise<{ realm: string; section?: string[] }>;
};

// Keycloak Account Console v3 page paths, served at /realms/{realm}/account/...
const SECTIONS = new Set([
  "",
  "personal-info",
  "account-security/signing-in",
  "account-security/device-activity",
  "account-security/linked-accounts",
  "applications",
]);

export const metadata: Metadata = { title: "Account Console" };

export default async function AccountConsolePage({ params }: Props) {
  const { realm, section } = await params;
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(realm)) notFound();
  if (!SECTIONS.has((section ?? []).join("/"))) notFound();
  return <AccountConsoleV3 realm={realm} />;
}
