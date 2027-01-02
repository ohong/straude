import type { AgentUsageComponent } from "@straude/shared/usage-protocol";

export const WORKSPACE_COLLECTION_SCOPE = "Connected sources include Antigravity, Gemini CLI, and OpenCode. For these tools, tokens count even when the price is unknown and the estimate is $0. Missing local logs can leave a received day incomplete.";

interface ReportSource {
  id: string; user_id: string; start_date: string;
  first_sync_at: string | null; last_received_at: string | null; revoked_at: string | null;
  latest_usage_date?: string | null;
}
/** Whether a source is still reporting. The report and the setup page share these rules. */
export function sourceFreshness(
  source: Pick<ReportSource, "first_sync_at" | "last_received_at" | "revoked_at" | "latest_usage_date">,
  nowMs: number,
): "removed" | "never-synced" | "no-usage" | "usage-behind" | "sync-overdue" | "fresh" {
  if (source.revoked_at) return "removed";
  if (!source.first_sync_at || !source.last_received_at) return "never-synced";
  if (!source.latest_usage_date) return "no-usage";
  if (source.latest_usage_date < shiftDate(new Date(nowMs).toISOString().slice(0, 10), -1)) return "usage-behind";
  if (nowMs - Date.parse(source.last_received_at) > 2 * DAY) return "sync-overdue";
  return "fresh";
}
export interface ReportDay {
  source_id: string; user_id: string; date: string; agents: AgentUsageComponent[];
}
export interface WorkspaceReportInput {
  workspace: { id: string; name: string };
  members: { user_id: string; removed_at: string | null }[];
  sources: ReportSource[];
  days: ReportDay[];
}
const DAY = 86_400_000;
const shiftDate = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
export function weekBounds(week: string | null, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  const monday = shiftDate(today, -((now.getUTCDay() + 6) % 7));
  const start = week ?? monday;
  const parsed = new Date(`${start}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !Number.isFinite(parsed.getTime())
    || parsed.toISOString().slice(0, 10) !== start || parsed.getUTCDay() !== 1 || start > monday) {
    throw new Error("Choose a Monday on or before the current week (UTC).");
  }
  const end = shiftDate(start, 6);
  const through = end < today ? end : today;
  return { start, end, through, previous_start: shiftDate(start, -7), previous_through: shiftDate(through, -7), incomplete: end >= today };
}
const emptyTotal = () => ({ estimated_value_usd: 0, tokens: 0 });
type Total = ReturnType<typeof emptyTotal>;
const add = (total: Total, cost: number, tokens: number) => {
  total.estimated_value_usd += Number(cost);
  total.tokens += Number(tokens);
};

export function buildWorkspaceReport(input: WorkspaceReportInput, week: string | null, now = new Date()) {
  const period = weekBounds(week, now);
  const currentDays = input.days.filter(d => d.date >= period.start && d.date <= period.through);
  const previousDays = input.days.filter(d => d.date >= period.previous_start && d.date <= period.previous_through);
  const currentPeople = new Set(currentDays.map(d => d.user_id));
  const previousPeople = new Set(previousDays.map(d => d.user_id));
  const common = new Set([...currentPeople].filter(id => previousPeople.has(id)));
  const current = emptyTotal(), previous = emptyTotal(), commonCurrent = emptyTotal(), commonPrevious = emptyTotal();
  const drivers = new Map<string, { tool: string; model: string; current: Total; previous: Total }>();
  const tools = new Map<string, { tool: string; current: Total; previous: Total }>();
  for (const [days, side, total, commonTotal] of [
    [currentDays, "current", current, commonCurrent], [previousDays, "previous", previous, commonPrevious],
  ] as const) {
    for (const day of days) for (const agent of day.agents) {
      add(total, agent.cost_usd, agent.total_tokens);
      if (common.has(day.user_id)) add(commonTotal, agent.cost_usd, agent.total_tokens);
      let tool = tools.get(agent.agent);
      if (!tool) {
        tool = { tool: agent.agent, current: emptyTotal(), previous: emptyTotal() };
        tools.set(agent.agent, tool);
      }
      add(tool[side], agent.cost_usd, agent.total_tokens);
      let attributedCost = 0;
      let attributedTokens = 0;
      for (const model of agent.model_breakdown) {
        const modelCost = Number(model.cost_usd);
        const modelTokens = Number(model.total_tokens);
        attributedCost += modelCost;
        attributedTokens += modelTokens;
        const key = `${agent.agent}\0${model.model}`;
        let driver = drivers.get(key);
        if (!driver) {
          driver = { tool: agent.agent, model: model.model, current: emptyTotal(), previous: emptyTotal() };
          drivers.set(key, driver);
        }
        add(driver[side], modelCost, modelTokens);
      }
      // Older collectors may not attribute all usage to models. Keep that gap visible.
      if (agent.total_tokens > attributedTokens || agent.cost_usd > attributedCost + 0.000001) {
        const key = `${agent.agent}\0`;
        let driver = drivers.get(key);
        if (!driver) {
          driver = { tool: agent.agent, model: "Unattributed", current: emptyTotal(), previous: emptyTotal() };
          drivers.set(key, driver);
        }
        add(driver[side], Math.max(0, agent.cost_usd - attributedCost), Math.max(0, agent.total_tokens - attributedTokens));
      }
    }
  }
  function coverage(start: string, through: string, days: ReportDay[]) {
    let expected = 0;
    const received = new Set<string>();
    for (const d of days) received.add(`${d.source_id}:${d.date}`);
    const startMs = Date.parse(start);
    const throughMs = Date.parse(through);
    const windowDays = Math.floor((throughMs - startMs) / DAY) + 1;
    for (const source of input.sources) {
      const revokedDate = source.revoked_at ? source.revoked_at.slice(0, 10) : null;
      if (source.start_date <= start && (!revokedDate || revokedDate >= through)) {
        if (windowDays > 0) expected += windowDays;
        continue;
      }
      const effStart = source.start_date > start ? source.start_date : start;
      const effEnd = revokedDate && revokedDate < through ? revokedDate : through;
      if (effStart <= effEnd) {
        expected += Math.floor((Date.parse(effEnd) - Date.parse(effStart)) / DAY) + 1;
      }
    }
    return { received_source_days: received.size, expected_source_days: expected };
  }
  const activeSources = input.sources.filter(s => !s.revoked_at);
  const activeSourceUsers = new Set(activeSources.map(s => s.user_id));
  const activeMembers = input.members.filter(m => !m.removed_at);
  const nowMs = now.getTime();
  const freshness = activeSources.map(s => sourceFreshness(s, nowMs));
  return {
    workspace: input.workspace, generated_at: now.toISOString(), period,
    current, previous, delta_estimated_value_usd: current.estimated_value_usd - previous.estimated_value_usd,
    contributors: { current: currentPeople.size, previous: previousPeople.size, common: common.size,
      new: [...currentPeople].filter(id => !previousPeople.has(id)).length,
      absent: [...previousPeople].filter(id => !currentPeople.has(id)).length },
    same_contributors: { current: commonCurrent, previous: commonPrevious,
      delta_estimated_value_usd: commonCurrent.estimated_value_usd - commonPrevious.estimated_value_usd },
    coverage: { current: coverage(period.start, period.through, currentDays),
      previous: coverage(period.previous_start, period.previous_through, previousDays),
      active_members: activeMembers.length,
      unconnected_members: activeMembers.filter(m => !activeSourceUsers.has(m.user_id)).length,
      never_synced_sources: freshness.filter(f => f === "never-synced").length,
      stale_sources: freshness.filter(f => f === "no-usage" || f === "usage-behind" || f === "sync-overdue").length },
    tools: [...tools.values()].sort((a, b) => b.current.estimated_value_usd - a.current.estimated_value_usd),
    models: [...drivers.values()].sort((a, b) => b.current.estimated_value_usd - a.current.estimated_value_usd),
  };
}
export type WorkspaceReport = ReturnType<typeof buildWorkspaceReport>;

export function workspaceReportCsv(report: WorkspaceReport): string {
  const rows: (string | number)[][] = [
    ["section", "metric", "tool", "model", "current", "previous", "unit"],
    ["period", "start", "", "", report.period.start, report.period.previous_start, "UTC date"],
    ["period", "through", "", "", report.period.through, report.period.previous_through, "UTC date"],
    ["period", "incomplete_week", "", "", String(report.period.incomplete), "", "boolean"],
    ["metadata", "generated_at", "", "", report.generated_at, "", "UTC timestamp"],
    ["metadata", "collection_scope", "", "", WORKSPACE_COLLECTION_SCOPE, "", "limitation"],
    ["total", "estimated_value", "", "", report.current.estimated_value_usd, report.previous.estimated_value_usd, "estimated value USD at API prices; actual billed charges unknown"],
    ["total", "tokens", "", "", report.current.tokens, report.previous.tokens, "tokens"],
    ["participation", "contributors", "", "", report.contributors.current, report.contributors.previous, "people with received days, including zero usage"],
    ["participation", "new_contributors", "", "", report.contributors.new, "", "people"],
    ["participation", "absent_contributors", "", "", report.contributors.absent, "", "people"],
    ["participation", "common_contributors", "", "", report.contributors.common, report.contributors.common, "people"],
    ["same_contributors", "estimated_value", "", "", report.same_contributors.current.estimated_value_usd, report.same_contributors.previous.estimated_value_usd, "estimated value USD at API prices; actual billed charges unknown"],
    ["coverage", "received_source_days", "", "", report.coverage.current.received_source_days, report.coverage.previous.received_source_days, "source days"],
    ["coverage", "expected_source_days", "", "", report.coverage.current.expected_source_days, report.coverage.previous.expected_source_days, "source days"],
    ...(["active_members", "unconnected_members", "never_synced_sources", "stale_sources"] as const).map(key => ["setup_now", key, "", "", report.coverage[key], "", "count"]),
  ];
  for (const [section, entries] of [["tool", report.tools], ["model", report.models]] as const) {
    for (const entry of entries) {
      rows.push([section, "estimated_value", entry.tool, "model" in entry ? entry.model : "", entry.current.estimated_value_usd, entry.previous.estimated_value_usd, "estimated value USD at API prices; actual billed charges unknown"]);
      rows.push([section, "tokens", entry.tool, "model" in entry ? entry.model : "", entry.current.tokens, entry.previous.tokens, "tokens"]);
    }
  }
  return rows.map(row => row.map(value => {
    // Quoting alone does not prevent formula execution in spreadsheet applications.
    const string = String(value);
    const safe = typeof value === "string" && /^[=+@\-\t\r]/.test(string) ? `'${string}` : string;
    return `"${safe.replaceAll('"', '""')}"`;
  }).join(",")).join("\r\n") + "\r\n";
}
