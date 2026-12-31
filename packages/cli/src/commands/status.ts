import { formatTokens } from "@straude/shared/format";
import { loadWorkspaceSource } from "../lib/workspace-source.js";
import { workspaceStatus } from "./workspace.js";
import { requireAuth } from "../lib/auth.js";
import { apiRequest } from "../lib/api.js";
import { detectLocalSources, formatDetectedSources } from "../lib/local-collectors.js";
import type { DashboardData } from "../components/PushSummary.js";

export async function statusCommand(apiUrl?: string): Promise<void> {
  if (loadWorkspaceSource()) return workspaceStatus(apiUrl);
  const config = requireAuth(apiUrl);

  const dashboard = await apiRequest<DashboardData>(config, "/api/cli/dashboard");
  const sources = detectLocalSources();
  const detectedSources = sources.filter((source) => source.detected).map((source) => source.label);

  try {
    const { render } = await import("ink");
    const { createElement } = await import("react");
    const { PushSummary } = await import("../components/PushSummary.js");

    const { waitUntilExit } = render(
      createElement(PushSummary, { dashboard, detectedSources }),
    );
    await waitUntilExit();
  } catch {
    // Fallback: plain text if Ink fails
    const username = dashboard.username?.trim();
    console.log(username ? `@${username}` : "Your account");
    console.log(`  Streak: ${dashboard.streak} day${dashboard.streak !== 1 ? "s" : ""}`);
    console.log(`  This week: $${dashboard.week_cost.toFixed(2)}`);
    if (dashboard.total_output_tokens != null && dashboard.total_output_tokens > 0) {
      console.log(`  ${formatTokens(dashboard.total_output_tokens)} lifetime output tokens`);
    }
    if (dashboard.leaderboard) {
      console.log(`  Global rank: #${dashboard.leaderboard.rank}`);
    }
    console.log(`  Detected sources: ${formatDetectedSources(sources)}`);
  }
}
