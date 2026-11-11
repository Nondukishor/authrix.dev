import type { Metadata } from "next";
import { ServerScreen } from "@/app/components/server-screen";

export const metadata: Metadata = { title: "Sign-in requests" };

export default function CibaInboxPage() {
  return <ServerScreen eyebrow="SIGN-IN REQUESTS" />;
}
