import type { Metadata } from "next";
import { ServerScreen } from "@/app/components/server-screen";

export const metadata: Metadata = { title: "Authorize a device" };

export default function DevicePage() {
  return <ServerScreen eyebrow="DEVICE SIGN-IN" />;
}
