import type { Metadata } from "next";
import { ServerScreen } from "@/app/components/server-screen";

export const metadata: Metadata = { title: "Authorize application" };

export default function ConsentPage() {
  return <ServerScreen eyebrow="PERMISSION REQUEST" defaultPageType="consent" />;
}
