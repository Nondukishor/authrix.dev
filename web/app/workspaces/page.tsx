import type { Metadata } from "next";
import { WorkspacesPage } from "@/app/components/workspaces-page";

export const metadata: Metadata = { title: "Choose a workspace" };

export default function WorkspacesRoute() {
  return <WorkspacesPage />;
}
