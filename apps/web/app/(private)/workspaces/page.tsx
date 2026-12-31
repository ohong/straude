import { redirect } from "next/navigation";
import { getAuthIdentity } from "@/lib/supabase/auth";
import { workspaceRpc, type WorkspaceSummary } from "@/lib/workspaces";
import { WorkspaceListClient } from "@/components/app/workspaces/WorkspaceListClient";

export default async function WorkspacesPage() {
  const auth = await getAuthIdentity();
  if (!auth) redirect("/login?next=%2Fworkspaces");
  let initialWorkspaces: WorkspaceSummary[] | undefined;
  try {
    const payload = await workspaceRpc(auth.id, "list");
    if (Array.isArray(payload.workspaces)) {
      initialWorkspaces = payload.workspaces as WorkspaceSummary[];
    }
  } catch {
    // Fall back to client fetch/error UI if SSR preload fails.
  }
  return <WorkspaceListClient initialWorkspaces={initialWorkspaces} />;
}
