import type { Metadata } from "next";
import { ServerScreen } from "@/app/components/server-screen";

export const metadata: Metadata = { title: "Action required" };

export default function RequiredActionsPage() {
  return <ServerScreen eyebrow="ACCOUNT ACTION REQUIRED" defaultPageType="update-profile" />;
}
