import { buildWorkspaceReport, type WorkspaceReportInput } from "@/lib/workspace-report";

export type Week = "previous" | "current";
export const weeks = { previous: "Dec 7–13", current: "Dec 14–20" };
export const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

// Each fictional work source reports daily USD estimates, Monday to Sunday.
// A null day is missing. A zero is a real receipt and counts toward coverage.
const returning = [
  { tool: "claude", previous: [6, 10, 7, 11, 6, 2, 0], current: [4, 9, 7, 12, 10, 0, null] },
  { tool: "claude", previous: [8, 9, 8, 9, 4, 1, 0], current: [6, 10, 3, 11, 8, 4, 0] },
  { tool: "claude", previous: [4, 6, 4, 10, 12, 1, 2], current: [4, 9, 6, 7, 9, 3, 3] },
  { tool: "codex", previous: [2, 5, 6, 4, 4, 0, null], current: [4, 6, 3, 9, 3, 0, 0] },
  { tool: "codex", previous: [3, 3, 3, 4, 5, 2, 0], current: [4, 6, 4, 6, 2, 3, 0] },
  { tool: "codex", previous: [2, 4, 5, 2, 3, 1, 2], current: [2, 5, 5, 5, 5, 2, 1] },
];
const newcomers = [
  { tool: "claude", previous: [], current: [5, 5, 4, 8, 3, 0, 0] },
  { tool: "codex", previous: [], current: [2, 4, 3, 2, 4, 0, 0] },
];

function sampleAgent(agent: string, cost_usd: number) {
  const model = agent === "claude" ? "Claude Sonnet" : "GPT-5.3-Codex";
  const usage = {
    cost_usd,
    input_tokens: cost_usd * 100_000,
    output_tokens: cost_usd * 30_000,
    reasoning_output_tokens: 0,
    cache_creation_tokens: 0,
    cache_read_tokens: cost_usd * 800_000,
    total_tokens: cost_usd * 930_000,
  };
  return { agent, ...usage, models: [model], model_breakdown: [{ model, ...usage }] };
}

function sampleReport(withNewcomers: boolean) {
  const members = Array.from({ length: 10 }, (_, i) => ({ user_id: `sample-${i}`, removed_at: null }));
  const sources = withNewcomers ? [...returning, ...newcomers] : returning;
  const input: WorkspaceReportInput = {
    workspace: { id: "demo", name: "Harbor Workshop" },
    members, sources: [], days: [],
  };

  sources.forEach(({ tool, previous, current }, i) => {
    const { user_id } = members[i]!;
    const source_id = `work-${i}`;
    const start = previous.length ? 7 : 14;
    const date = (day: number) => `2026-12-${String(start + day).padStart(2, "0")}`;
    const daily = [...previous, ...current];
    const latest = date(daily.findLastIndex(value => value !== null));
    input.sources.push({
      id: source_id, user_id, start_date: date(0), revoked_at: null,
      first_sync_at: `${date(0)}T18:00:00Z`, last_received_at: `${latest}T23:00:00Z`, latest_usage_date: latest,
    });
    daily.forEach((value, day) => {
      if (value === null) return;
      input.days.push({ user_id, source_id, date: date(day), agents: [sampleAgent(tool, value)] });
    });
  });

  const report = buildWorkspaceReport(input, "2026-12-14", new Date("2026-12-21T09:00:00Z"));
  const dailyValues = (week: Week) => weekdays.map((day, index) => {
    const total = (name: string) => sources.reduce((sum, source) =>
      sum + (source.tool === name ? source[week][index] ?? 0 : 0), 0);
    return { day, claude: total("claude"), codex: total("codex") };
  });
  return { report, previous: dailyValues("previous"), current: dailyValues("current") };
}

export const all = sampleReport(true);
export const same = sampleReport(false);
export type Sample = typeof all;
