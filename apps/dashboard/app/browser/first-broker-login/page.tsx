import type { Metadata } from "next";
import { ServerScreen } from "@/app/components/server-screen";

export const metadata: Metadata = { title: "Finish signing in" };

export default function FirstBrokerLoginPage() {
  return <ServerScreen eyebrow="EXTERNAL SIGN-IN" defaultPageType="login" />;
}
