import type { Metadata } from "next";
import { ServerScreen } from "@/app/components/server-screen";

export const metadata: Metadata = { title: "Sign out" };

export default function RpLogoutPage() {
  return <ServerScreen eyebrow="SIGN OUT" />;
}
