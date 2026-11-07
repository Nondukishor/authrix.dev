import type { Metadata } from "next";
import { WorkspacesPage } from "@/app/components/workspaces-page";

export const metadata: Metadata = { title: "Workspace environments" };

export default async function WorkspaceEnvironmentsRoute({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  return <WorkspacesPage workspaceId={workspaceId} />;
}
