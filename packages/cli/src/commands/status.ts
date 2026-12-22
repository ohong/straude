import { loadWorkspaceSource } from "../lib/workspace-source.js";
import { workspaceStatus } from "./workspace.js";
import { classifyError } from "../lib/exit.js";
import { requireAuth } from "../lib/auth.js";
import { apiRequest } from "../lib/api.js";
import type { DashboardData } from "../components/PushSummary.js";

export async function statusCommand(): Promise<void> {
  if (loadWorkspaceSource()) return workspaceStatus();
  const config = requireAuth();

  let dashboard: DashboardData;
  try {
    dashboard = await apiRequest<DashboardData>(config, "/api/cli/dashboard");
  } catch (err) {
    console.error(`Failed to fetch status: ${(err as Error).message}`);
    process.exit(classifyError(err));
  }

  try {
    const { render } = await import("ink");
    const { createElement } = await import("react");
    const { PushSummary } = await import("../components/PushSummary.js");

    const { waitUntilExit } = render(
      createElement(PushSummary, { dashboard }),
    );
    await waitUntilExit();
  } catch (err) {
    // Fallback: plain text if Ink fails
    const username = dashboard.username?.trim();
    console.log(username ? `@${username}` : "Your account");
    console.log(`  Streak: ${dashboard.streak} day${dashboard.streak !== 1 ? "s" : ""}`);
    console.log(`  This week: $${dashboard.week_cost.toFixed(2)}`);
    if (dashboard.leaderboard) {
      console.log(`  Global rank: #${dashboard.leaderboard.rank}`);
    }
  }
}
