import type { SupabaseClient } from "@supabase/supabase-js";
import { fromMicrodollars, LEGACY_TOOL, shiftDate, toMicrodollars } from "@/lib/usage-view";

interface PersonalReviewDay {
  date: string;
  cost_usd: number | string;
  output_tokens: number | string;
  model_breakdown: unknown;
  updated_at: string | null;
  total_tokens?: number | string;
}

interface PersonalReviewAgent {
  date: string;
  device_id: string;
  agent: string;
  cost_usd: number | string;
}

interface PersonalReviewCategoryComparison {
  name: string;
  current_estimated_value_usd: number | null;
  previous_estimated_value_usd: number | null;
}

interface PersonalReviewFreshness {
  last_received_at: string | null;
  latest_usage_date: string | null;
}

interface PersonalReviewComparison extends PersonalReviewFreshness {
  expected_days: number;
  current_active_days: number;
  previous_active_days: number;
  models: PersonalReviewCategoryComparison[];
  tools: PersonalReviewCategoryComparison[];
  previous_model_unattributed_usd: number;
  previous_tool_unattributed_usd: number;
}

export interface PersonalWeeklyReview {
  start: string;
  end: string;
  previous_start: string;
  previous_end: string;
  current: { estimated_value_usd: number; output_tokens: number; received_days: number };
  previous: { estimated_value_usd: number; output_tokens: number; received_days: number };
  models: Array<{ name: string; estimated_value_usd: number }>;
  tools: Array<{ name: string; estimated_value_usd: number }>;
  model_unattributed_usd: number;
  tool_unattributed_usd: number;
  comparison?: PersonalReviewComparison;
}

const MAX_RETRIES = 3;
const PAGE_SIZE = 500;
const DAILY_SNAPSHOT = "date,cost_usd,output_tokens,model_breakdown,updated_at";
const LEGACY_UNATTRIBUTED_MODELS = new Set(["legacy-unattributed", "legacy-combined-unattributed"]);

function personalWeekRange(now: Date) {
  const end = now.toISOString().slice(0, 10);
  const expectedDays = ((now.getUTCDay() + 6) % 7) + 1;
  const start = shiftDate(end, 1 - expectedDays);
  return {
    range: { start, end, previous_start: shiftDate(start, -7), previous_end: shiftDate(end, -7) },
    expectedDays,
  };
}

function compareNames(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function summarizeTotals(rows: PersonalReviewDay[]) {
  return {
    estimated_value_usd: fromMicrodollars(rows.reduce((sum, row) => sum + toMicrodollars(row.cost_usd), 0)),
    output_tokens: rows.reduce((sum, row) => {
      const tokens = Number(row.output_tokens);
      return sum + (Number.isFinite(tokens) && tokens >= 0 ? tokens : 0);
    }, 0),
    received_days: rows.length,
  };
}

function readModelCosts(breakdown: unknown) {
  const models: { name: string; costMicro: number }[] = [];
  if (!Array.isArray(breakdown)) return models;

  const entries: unknown[] = breakdown;
  for (const entry of entries) {
    if (!entry || typeof entry !== "object" || !("model" in entry) || !("cost_usd" in entry)) continue;
    if (typeof entry.model !== "string" || !entry.model) continue;
    const rawCost = entry.cost_usd;
    if (typeof rawCost !== "number" && (typeof rawCost !== "string" || !rawCost.trim())) continue;
    const cost = Number(rawCost);
    if (!Number.isFinite(cost) || cost < 0) continue;
    models.push({ name: entry.model, costMicro: toMicrodollars(cost) });
  }
  return models;
}

function attributeWeek(days: PersonalReviewDay[], agents: PersonalReviewAgent[], compare: boolean) {
  const agentsByDate = new Map<string, PersonalReviewAgent[]>();
  for (const row of agents) {
    const rows = agentsByDate.get(row.date);
    if (rows) rows.push(row);
    else agentsByDate.set(row.date, [row]);
  }

  const modelValues = new Map<string, number>();
  const toolValues = new Map<string, number>();
  let modelUnattributedMicro = 0;
  let toolUnattributedMicro = 0;
  for (const day of days) {
    const dayBudget = toMicrodollars(day.cost_usd);
    let modelBudget = dayBudget;
    let toolBudget = dayBudget;
    const models = readModelCosts(day.model_breakdown);
    const hasLegacyRemainder = compare && models.some(({ name, costMicro }) => (
      LEGACY_UNATTRIBUTED_MODELS.has(name) && costMicro > 0
    ));
    for (const { name, costMicro } of models) {
      if (compare && LEGACY_UNATTRIBUTED_MODELS.has(name)) continue;
      // Legacy submissions list model names with a zero cost when no per-model cost is known.
      if (hasLegacyRemainder && costMicro === 0) continue;
      const attributed = Math.min(costMicro, modelBudget);
      modelBudget -= attributed;
      modelValues.set(name, (modelValues.get(name) ?? 0) + attributed);
    }

    const tools = agentsByDate.get(day.date) ?? [];
    tools.sort((a, b) => compareNames(a.device_id, b.device_id) || compareNames(a.agent, b.agent));
    for (const row of tools) {
      if (!row.agent || row.agent === LEGACY_TOOL) continue;
      const attributed = Math.min(toMicrodollars(row.cost_usd), toolBudget);
      toolBudget -= attributed;
      toolValues.set(row.agent, (toolValues.get(row.agent) ?? 0) + attributed);
    }

    modelUnattributedMicro += modelBudget;
    toolUnattributedMicro += toolBudget;
  }

  return { models: modelValues, tools: toolValues, modelUnattributedMicro, toolUnattributedMicro };
}

function breakdown(values: Map<string, number>) {
  return [...values]
    .sort(([a, aCost], [b, bCost]) => bCost - aCost || compareNames(a, b))
    .map(([name, cost]) => ({ name, estimated_value_usd: fromMicrodollars(cost) }));
}

function compareCategories(current: Map<string, number>, previous: Map<string, number>) {
  const names = new Set([...current.keys(), ...previous.keys()]);
  const value = (cost: number | undefined) => cost === undefined ? null : fromMicrodollars(cost);
  const largestValue = (name: string) => Math.max(current.get(name) ?? 0, previous.get(name) ?? 0);

  return [...names]
    .sort((a, b) => largestValue(b) - largestValue(a) || compareNames(a, b))
    .map((name) => ({
      name,
      current_estimated_value_usd: value(current.get(name)),
      previous_estimated_value_usd: value(previous.get(name)),
    }));
}

function countActiveDays(days: PersonalReviewDay[]) {
  return days.filter((day) => Number(day.total_tokens) > 0 || Number(day.cost_usd) > 0).length;
}

function summarizePersonalWeek(
  current: WeekSnapshot,
  previousDays: PersonalReviewDay[],
  range: ReturnType<typeof personalWeekRange>["range"],
  comparison?: { previousAgents: PersonalReviewAgent[]; expectedDays: number; freshness: PersonalReviewFreshness },
): PersonalWeeklyReview {
  const currentAttribution = attributeWeek(current.days, current.agents, Boolean(comparison));
  const review: PersonalWeeklyReview = {
    ...range,
    current: summarizeTotals(current.days),
    previous: summarizeTotals(previousDays),
    models: breakdown(currentAttribution.models),
    tools: breakdown(currentAttribution.tools),
    model_unattributed_usd: fromMicrodollars(currentAttribution.modelUnattributedMicro),
    tool_unattributed_usd: fromMicrodollars(currentAttribution.toolUnattributedMicro),
  };

  if (comparison) {
    const previousAttribution = attributeWeek(previousDays, comparison.previousAgents, true);
    review.comparison = {
      ...comparison.freshness,
      expected_days: comparison.expectedDays,
      current_active_days: countActiveDays(current.days),
      previous_active_days: countActiveDays(previousDays),
      models: compareCategories(currentAttribution.models, previousAttribution.models),
      tools: compareCategories(currentAttribution.tools, previousAttribution.tools),
      previous_model_unattributed_usd: fromMicrodollars(previousAttribution.modelUnattributedMicro),
      previous_tool_unattributed_usd: fromMicrodollars(previousAttribution.toolUnattributedMicro),
    };
  }

  return review;
}

async function readWeekAgents(db: SupabaseClient, userId: string, start: string, end: string) {
  const agents: PersonalReviewAgent[] = [];
  const query = () => db.from("usage_agent_daily").select("date,device_id,agent,cost_usd")
    .eq("user_id", userId).gte("date", start).lte("date", end)
    .order("date").order("device_id").order("agent").limit(PAGE_SIZE);

  let cursorDate = start;
  while (cursorDate <= end) {
    const page = await query().gte("date", cursorDate);
    if (page.error) return null;
    const rows = page.data;
    if (rows.length < PAGE_SIZE) {
      agents.push(...rows);
      break;
    }

    const lastDate = rows[rows.length - 1]!.date;
    // Read boundary groups again so each cursor can advance within its own group.
    agents.push(...rows.filter((row) => row.date !== lastDate));
    const dateQuery = () => query().eq("date", lastDate);
    let devicePage = await dateQuery();
    for (;;) {
      if (devicePage.error) return null;
      const deviceRows = devicePage.data;
      if (deviceRows.length < PAGE_SIZE) {
        agents.push(...deviceRows);
        break;
      }

      const lastDevice = deviceRows[deviceRows.length - 1]!.device_id;
      if (deviceRows[0]!.device_id !== lastDevice) {
        agents.push(...deviceRows.filter((row) => row.device_id !== lastDevice));
        devicePage = await dateQuery().gte("device_id", lastDevice);
        continue;
      }

      agents.push(...deviceRows);
      let lastAgent = deviceRows[deviceRows.length - 1]!.agent;
      for (;;) {
        const more = await dateQuery().eq("device_id", lastDevice).gt("agent", lastAgent);
        if (more.error) return null;
        agents.push(...more.data);
        if (more.data.length < PAGE_SIZE) break;
        lastAgent = more.data[more.data.length - 1]!.agent;
      }
      devicePage = await dateQuery().gt("device_id", lastDevice);
    }

    cursorDate = shiftDate(lastDate, 1);
  }

  return agents;
}

interface WeekSnapshot {
  days: PersonalReviewDay[];
  agents: PersonalReviewAgent[];
}

async function readWeek(
  db: SupabaseClient, userId: string, start: string, end: string, compare = false,
): Promise<WeekSnapshot | null> {
  const query = <Fields extends string>(fields: Fields) => db.from("daily_usage").select(fields)
    .eq("user_id", userId).gte("date", start).lte("date", end);

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const before = await (compare
      ? query("date,cost_usd,output_tokens,model_breakdown,updated_at,total_tokens")
      : query(DAILY_SNAPSHOT));
    if (before.error) return null;
    const agents = await readWeekAgents(db, userId, start, end);
    if (!agents) return null;
    const after = await query("date,updated_at");
    if (after.error) return null;

    const days: PersonalReviewDay[] = before.data;
    const versions = new Map(days.map((row) => [row.date, row.updated_at]));
    if (after.data.length === versions.size && after.data.every((row) => (
      versions.has(row.date) && versions.get(row.date) === row.updated_at
    ))) {
      return { days, agents };
    }
  }

  return null;
}

async function readFreshness(db: SupabaseClient, userId: string): Promise<PersonalReviewFreshness> {
  const [receipt, latest] = await Promise.all([
    db.from("usage_submission_outcomes").select("created_at")
      .eq("user_id", userId).eq("outcome->>status", "committed")
      .order("created_at", { ascending: false }).limit(1).maybeSingle(),
    db.from("daily_usage").select("date").eq("user_id", userId)
      .order("date", { ascending: false }).limit(1).maybeSingle(),
  ]);
  return {
    last_received_at: receipt.error ? null : receipt.data?.created_at ?? null,
    latest_usage_date: latest.error ? null : latest.data?.date ?? null,
  };
}

/** Call only with a verified, authenticated user's ID; attribution and receipts are service-only. */
export async function loadPersonalWeeklyReview(
  db: SupabaseClient, userId: string, options?: { compare: boolean },
): Promise<PersonalWeeklyReview | null> {
  const { range, expectedDays } = personalWeekRange(new Date());
  const currentRequest = readWeek(db, userId, range.start, range.end, options?.compare);

  if (options?.compare) {
    const [current, previous, freshness] = await Promise.all([
      currentRequest,
      readWeek(db, userId, range.previous_start, range.previous_end, true),
      readFreshness(db, userId),
    ]);
    if (!current || !previous) return null;
    return summarizePersonalWeek(current, previous.days, range, {
      previousAgents: previous.agents,
      expectedDays,
      freshness,
    });
  }

  const [current, previous] = await Promise.all([
    currentRequest,
    db.from("daily_usage").select(DAILY_SNAPSHOT)
      .eq("user_id", userId).gte("date", range.previous_start).lte("date", range.previous_end),
  ]);
  if (!current || previous.error) return null;
  return summarizePersonalWeek(current, previous.data, range);
}
