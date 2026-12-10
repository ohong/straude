import { LEGACY_TOOL, type UsageMetric, type UsageSummary } from "@/lib/usage-view";

const TOOL_LABELS: Record<string, string> = {
  claude: "Claude Code",
  codex: "Codex",
  pi: "Pi",
  grok: "Grok",
  opencode: "OpenCode",
  antigravity: "Antigravity",
  copilot: "Copilot",
  droid: "Droid",
  kimi: "Kimi",
  hermes: "Hermes",
  openclaw: "OpenClaw",
  omo: "OmO",
  [LEGACY_TOOL]: "Earlier syncs",
};

export function toolLabel(tool: string): string {
  return Object.hasOwn(TOOL_LABELS, tool) ? TOOL_LABELS[tool]! : tool;
}

export function inkColor(percent: number): string {
  return `color-mix(in oklab, var(--color-foreground) ${percent}%, var(--color-background))`;
}

const FALLBACK_COLORS = [
  "var(--color-secondary-blue)",
  inkColor(55),
  "color-mix(in oklab, var(--color-secondary-blue) 55%, var(--color-foreground))",
  inkColor(38),
  inkColor(70),
];

/** Colours keyed off the all-time ranking so a tool keeps its colour across windows and metrics. */
export function toolColors(rankedTools: readonly string[]): Map<string, string> {
  const colors = new Map<string, string>();
  let fallbackIndex = 0;
  for (const tool of rankedTools) {
    if (tool === "claude") {
      colors.set(tool, "var(--color-accent)");
    } else if (tool === "codex") {
      colors.set(tool, "var(--color-foreground)");
    } else if (tool === LEGACY_TOOL) {
      colors.set(tool, inkColor(45));
    } else {
      colors.set(tool, FALLBACK_COLORS[fallbackIndex++ % FALLBACK_COLORS.length]);
    }
  }
  return colors;
}

const HALF_CENT_MICRODOLLARS = 5_000;
const toMicrodollars = (usd: number) => Math.round(usd * 1_000_000);

export function modelTableRows(summary: UsageSummary, metric: UsageMetric) {
  const rows: (Omit<UsageSummary["models"][number], "tool"> & { tool: string | null })[] = [];
  let remainder = 0;
  for (const model of summary.models) {
    if (model.model === "" && model.totalTokens === 0 && toMicrodollars(model.cost) < HALF_CENT_MICRODOLLARS) {
      remainder += model.cost;
    } else {
      rows.push(model);
    }
  }

  if (toMicrodollars(remainder) >= HALF_CENT_MICRODOLLARS) {
    rows.push({
      tool: null,
      model: "",
      cost: remainder,
      totalTokens: 0,
      costShare: remainder / summary.cost,
      tokenShare: 0,
    });
    rows.sort((a, b) => metric === "cost"
      ? b.cost - a.cost || b.totalTokens - a.totalTokens
      : b.totalTokens - a.totalTokens || b.cost - a.cost);
  }
  return rows;
}
