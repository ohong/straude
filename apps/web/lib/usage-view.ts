export const USAGE_VIEW_MAX_DAYS = 90;
export const USAGE_WINDOW_DAYS = [7, 30, 90] as const;
export type UsageWindowDays = (typeof USAGE_WINDOW_DAYS)[number];
export type UsageMetric = "cost" | "tokens";

export function parseUsageWindowDays(value: string | string[] | null | undefined): UsageWindowDays {
  const raw = Array.isArray(value) ? value[0] : value;
  const days = Number(raw);
  return (USAGE_WINDOW_DAYS as readonly number[]).includes(days)
    ? (days as UsageWindowDays)
    : 30;
}

export function parseUsageMetric(value: string | string[] | null | undefined): UsageMetric {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw === "tokens" ? "tokens" : "cost";
}

/** Rows synced before per-tool tracking; their tool is unknown. */
export const LEGACY_TOOL = "legacy-unpartitioned";

export interface UsageTokens {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  reasoning: number;
  /** Tokens with no known type: legacy remainders. */
  other: number;
}

/** One date x tool x model cell, summed across devices. `model` is "" for usage no model accounts for. */
export interface UsageViewRow {
  date: string;
  tool: string;
  model: string;
  cost: number;
  tokens: UsageTokens;
}

export interface UsageViewData {
  /** Last day of the widest window, as YYYY-MM-DD in the user's timezone. */
  end: string;
  rows: UsageViewRow[];
}

export interface AgentDailyRecord {
  date: string;
  agent: string;
  input_tokens: number | string;
  output_tokens: number | string;
  reasoning_output_tokens: number | string;
  cache_creation_tokens: number | string;
  cache_read_tokens: number | string;
  cost_usd: number | string;
  model_breakdown: Array<Record<string, unknown>> | null;
}

const TOKEN_KEYS = ["input", "cacheRead", "cacheWrite", "output", "reasoning", "other"] as const;
const DAY_MS = 86_400_000;
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const emptyTokens = (): UsageTokens => ({
  input: 0, cacheRead: 0, cacheWrite: 0, output: 0, reasoning: 0, other: 0,
});

export const totalTokens = (tokens: UsageTokens) =>
  TOKEN_KEYS.reduce((sum, key) => sum + tokens[key], 0);

function addTokens(target: UsageTokens, source: UsageTokens) {
  for (const key of TOKEN_KEYS) target[key] += source[key];
}

const count = (value: unknown) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

export function toMicrodollars(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 1_000_000) : 0;
}

export function fromMicrodollars(microdollars: number): number {
  return microdollars / 1_000_000;
}

function readTokens(source: Record<string, unknown>, legacy: boolean): UsageTokens {
  const reasoning = count(source.reasoning_output_tokens);
  return {
    input: count(source.input_tokens),
    cacheRead: count(source.cache_read_tokens),
    cacheWrite: count(source.cache_creation_tokens),
    output: count(source.output_tokens),
    // Legacy rows store their unattributed remainder in the reasoning column.
    reasoning: legacy ? 0 : reasoning,
    other: legacy ? reasoning : 0,
  };
}

export function shiftDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export function enumerateDates(start: string, end: string): string[] {
  const dates: string[] = [];
  for (let date = start; date <= end; date = shiftDate(date, 1)) dates.push(date);
  return dates;
}

export function windowStart(end: string, days: number): string {
  return shiftDate(end, -(days - 1));
}

/**
 * Flattens stored per-device tool rows into date x tool x model cells. Each
 * stored row's own totals are authoritative: whatever its model breakdown does
 * not account for lands in a cell with model "", so sums always match the row.
 */
export function buildUsageViewRows(records: readonly AgentDailyRecord[]): UsageViewRow[] {
  const cells = new Map<string, Omit<UsageViewRow, "cost"> & { costMicro: number }>();
  const cell = (date: string, tool: string, model: string) => {
    const key = `${date}\u0000${tool}\u0000${model}`;
    let row = cells.get(key);
    if (!row) {
      row = { date, tool, model, costMicro: 0, tokens: emptyTokens() };
      cells.set(key, row);
    }
    return row;
  };

  for (const record of records) {
    const legacy = record.agent === LEGACY_TOOL;
    const remaining = readTokens(record as unknown as Record<string, unknown>, legacy);
    let remainingCostMicro = toMicrodollars(record.cost_usd);

    for (const entry of record.model_breakdown ?? []) {
      if (!entry || typeof entry !== "object") continue;
      const model = typeof entry.model === "string" ? entry.model : "";
      if (model === "") continue;
      const tokens = readTokens(entry, legacy);
      for (const key of TOKEN_KEYS) {
        tokens[key] = Math.min(tokens[key], remaining[key]);
        remaining[key] -= tokens[key];
      }
      const costMicro = Math.min(toMicrodollars(entry.cost_usd), remainingCostMicro);
      remainingCostMicro -= costMicro;
      if (costMicro === 0 && totalTokens(tokens) === 0) continue;
      const target = cell(record.date, record.agent, model);
      target.costMicro += costMicro;
      addTokens(target.tokens, tokens);
    }

    if (remainingCostMicro > 0 || totalTokens(remaining) > 0) {
      const target = cell(record.date, record.agent, "");
      target.costMicro += remainingCostMicro;
      addTokens(target.tokens, remaining);
    }
  }

  return [...cells.values()]
    .sort((a, b) => compareText(a.date, b.date) || compareText(a.tool, b.tool) || compareText(a.model, b.model))
    .map(({ costMicro, ...row }) => ({ ...row, cost: fromMicrodollars(costMicro) }));
}

interface UsageToolTotals {
  tool: string;
  cost: number;
  totalTokens: number;
  costShare: number;
  tokenShare: number;
  activeDays: number;
}

interface UsageModelTotals {
  tool: string;
  model: string;
  cost: number;
  totalTokens: number;
  costShare: number;
  tokenShare: number;
}

export interface UsageDayTotals {
  date: string;
  cost: number;
  totalTokens: number;
  byTool: Map<string, { cost: number; totalTokens: number }>;
}

export interface UsageSummary {
  cost: number;
  totalTokens: number;
  tokens: UsageTokens;
  activeDays: number;
  /** Cache reads over all input (uncached + cache read + cache write); null without input. */
  cacheHitRate: number | null;
  /** Sorted by the chosen metric, largest first. */
  tools: UsageToolTotals[];
  /** Sorted by the chosen metric, largest first. */
  models: UsageModelTotals[];
  /** Every date in the window in ascending order, including days with no usage. */
  days: UsageDayTotals[];
}

interface UsageMicroTotals {
  costMicro: number;
  totalTokens: number;
}

function usageTotalsInDollars({ costMicro, totalTokens }: UsageMicroTotals) {
  return { cost: fromMicrodollars(costMicro), totalTokens };
}

export function summarizeUsage(
  rows: readonly UsageViewRow[],
  options: { start: string; end: string; metric: UsageMetric; tool?: string | null },
): UsageSummary {
  const { start, end, metric, tool = null } = options;
  const days = new Map<string, UsageMicroTotals & { date: string; byTool: Map<string, UsageMicroTotals> }>(
    enumerateDates(start, end).map((date) => [date, { date, costMicro: 0, totalTokens: 0, byTool: new Map() }]),
  );
  const tokens = emptyTokens();
  const tools = new Map<string, UsageMicroTotals & { dates: Set<string> }>();
  const models = new Map<string, UsageMicroTotals & { tool: string; model: string }>();
  const activeDates = new Set<string>();
  let costMicro = 0;

  for (const row of rows) {
    const day = days.get(row.date);
    if (!day || (tool !== null && row.tool !== tool)) continue;
    const rowTokens = totalTokens(row.tokens);
    const rowCostMicro = toMicrodollars(row.cost);
    if (rowCostMicro === 0 && rowTokens <= 0) continue;

    costMicro += rowCostMicro;
    addTokens(tokens, row.tokens);
    activeDates.add(row.date);

    day.costMicro += rowCostMicro;
    day.totalTokens += rowTokens;
    const dayTool = day.byTool.get(row.tool);
    day.byTool.set(row.tool, {
      costMicro: (dayTool?.costMicro ?? 0) + rowCostMicro,
      totalTokens: (dayTool?.totalTokens ?? 0) + rowTokens,
    });

    let toolTotals = tools.get(row.tool);
    if (!toolTotals) {
      toolTotals = { costMicro: 0, totalTokens: 0, dates: new Set() };
      tools.set(row.tool, toolTotals);
    }
    toolTotals.costMicro += rowCostMicro;
    toolTotals.totalTokens += rowTokens;
    toolTotals.dates.add(row.date);

    const modelKey = `${row.tool}\u0000${row.model}`;
    let modelTotals = models.get(modelKey);
    if (!modelTotals) {
      modelTotals = { tool: row.tool, model: row.model, costMicro: 0, totalTokens: 0 };
      models.set(modelKey, modelTotals);
    }
    modelTotals.costMicro += rowCostMicro;
    modelTotals.totalTokens += rowTokens;
  }

  const allTokens = totalTokens(tokens);
  const share = (value: number, whole: number) => (whole > 0 ? value / whole : 0);
  const byMetric = (a: UsageMicroTotals, b: UsageMicroTotals) =>
    metric === "cost"
      ? b.costMicro - a.costMicro || b.totalTokens - a.totalTokens
      : b.totalTokens - a.totalTokens || b.costMicro - a.costMicro;
  const allInput = tokens.input + tokens.cacheRead + tokens.cacheWrite;

  return {
    cost: fromMicrodollars(costMicro),
    totalTokens: allTokens,
    tokens,
    activeDays: activeDates.size,
    cacheHitRate: allInput > 0 ? tokens.cacheRead / allInput : null,
    tools: [...tools]
      .sort(([a, left], [b, right]) => byMetric(left, right) || compareText(a, b))
      .map(([name, totals]) => ({
        tool: name,
        ...usageTotalsInDollars(totals),
        costShare: share(totals.costMicro, costMicro),
        tokenShare: share(totals.totalTokens, allTokens),
        activeDays: totals.dates.size,
      })),
    models: [...models.values()]
      .sort((a, b) => byMetric(a, b) || compareText(a.model, b.model) || compareText(a.tool, b.tool))
      .map((totals) => ({
        tool: totals.tool,
        model: totals.model,
        ...usageTotalsInDollars(totals),
        costShare: share(totals.costMicro, costMicro),
        tokenShare: share(totals.totalTokens, allTokens),
      })),
    days: [...days.values()].map((day) => ({
      date: day.date,
      ...usageTotalsInDollars(day),
      byTool: new Map([...day.byTool].map(([name, totals]) => [name, usageTotalsInDollars(totals)])),
    })),
  };
}

/** Tools ranked by cost over every loaded row, so a tool keeps its colour across windows and metrics. */
export function rankTools(rows: readonly UsageViewRow[]): string[] {
  const costs = new Map<string, number>();
  for (const row of rows) costs.set(row.tool, (costs.get(row.tool) ?? 0) + toMicrodollars(row.cost));
  return [...costs]
    .sort((a, b) => b[1] - a[1] || compareText(a[0], b[0]))
    .map(([tool]) => tool);
}

/** Today's date in an IANA timezone; falls back to UTC for an unknown zone. */
export function todayInTimezone(timezone: string | null | undefined, now: Date): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone || "UTC", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}
