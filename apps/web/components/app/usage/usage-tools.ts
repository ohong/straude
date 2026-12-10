import { LEGACY_TOOL, fromMicrodollars, toMicrodollars, type UsageMetric, type UsageSummary } from "@/lib/usage-view";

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

export function toolLabels(rankedTools: readonly string[]): Map<string, string> {
  const labels = new Map<string, string>();
  const counts = new Map<string, number>();
  for (const tool of new Set(rankedTools)) {
    const label = toolLabel(tool);
    labels.set(tool, label);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const controlLabel = "All tools";
  const used = new Set([controlLabel]);
  for (const [label, count] of counts) {
    if (count === 1) used.add(label);
  }
  for (const [tool, label] of labels) {
    if (label !== controlLabel && counts.get(label) === 1) continue;
    const base = `${label} (${tool})`;
    let candidate = base;
    for (let suffix = 2; used.has(candidate); suffix += 1) {
      candidate = `${base} #${suffix}`;
    }
    labels.set(tool, candidate);
    used.add(candidate);
  }
  return labels;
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

export function modelTableRows(summary: UsageSummary, metric: UsageMetric) {
  const rows: (Omit<UsageSummary["models"][number], "tool"> & { tool: string | null })[] = [];
  let remainderMicro = 0;
  for (const model of summary.models) {
    const costMicro = toMicrodollars(model.cost);
    if (model.model === "" && model.totalTokens === 0 && costMicro < HALF_CENT_MICRODOLLARS) {
      remainderMicro += costMicro;
    } else {
      rows.push({ ...model, cost: fromMicrodollars(costMicro) });
    }
  }

  if (remainderMicro >= HALF_CENT_MICRODOLLARS) {
    const summaryCostMicro = toMicrodollars(summary.cost);
    rows.push({
      tool: null,
      model: "",
      cost: fromMicrodollars(remainderMicro),
      totalTokens: 0,
      costShare: summaryCostMicro > 0 ? remainderMicro / summaryCostMicro : 0,
      tokenShare: 0,
    });
    rows.sort((a, b) => metric === "cost"
      ? b.cost - a.cost || b.totalTokens - a.totalTokens
      : b.totalTokens - a.totalTokens || b.cost - a.cost);
  }
  return rows;
}
