import { redirect } from "next/navigation";
import { getAuthIdentity } from "@/lib/supabase/auth";
import { authPathWithNext } from "@/lib/supabase/redirect";
import { redactWorkspaceDetail, workspaceRpc, workspaceUuid, type WorkspaceDetail } from "@/lib/workspaces";
import { buildWorkspaceReport, weekBounds, type WorkspaceReport, type WorkspaceReportInput } from "@/lib/workspace-report";
import { WorkspaceDetailClient } from "@/components/app/workspaces/WorkspaceDetailClient";

export default async function WorkspacePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await getAuthIdentity();
  if (!auth) redirect(authPathWithNext("/login", `/workspaces/${encodeURIComponent(id)}`));

  let initialDetail: WorkspaceDetail | undefined;
  let initialReport: WorkspaceReport | undefined;
  let initialLoadedAt: number | undefined;

  let validId: string | null = null;
  try {
    validId = workspaceUuid(id);
  } catch {
    validId = null;
  }

  if (validId) {
    const now = new Date();
    const period = weekBounds(null, now);
    const [detailResult, reportResult] = await Promise.allSettled([
      workspaceRpc(auth.id, "detail", validId),
      workspaceRpc(auth.id, "report", validId, { start: period.previous_start, end: period.through }),
    ]);
    if (detailResult.status === "fulfilled") {
      initialDetail = redactWorkspaceDetail(detailResult.value) as unknown as WorkspaceDetail;
      initialLoadedAt = now.getTime();
    }
    if (initialDetail && reportResult.status === "fulfilled") {
      try {
        initialReport = buildWorkspaceReport(reportResult.value as unknown as WorkspaceReportInput, null, now);
      } catch {
        // Fall back to client fetch/error UI if SSR report build fails.
      }
    }
  }

  return (
    <WorkspaceDetailClient
      key={id}
      workspaceId={id}
      initialDetail={initialDetail}
      initialReport={initialReport}
      initialLoadedAt={initialLoadedAt}
    />
  );
}
