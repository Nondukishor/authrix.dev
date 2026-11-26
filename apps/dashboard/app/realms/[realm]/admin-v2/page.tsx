import type { Metadata } from "next";
import { AdminV2Client } from "./admin-v2-client";

export const metadata: Metadata = {
  title: "Admin Console v2",
  description: "Realm Admin Console built exclusively on /admin/realms/{realm} REST endpoints.",
};

export default async function AdminV2Page({
  params,
}: {
  params: Promise<{ realm: string }>;
}) {
  const { realm } = await params;
  return <AdminV2Client realm={realm} />;
}
