import type { SupabaseClient } from "@supabase/supabase-js";
import { fromMicrodollars, LEGACY_TOOL, shiftDate, toMicrodollars } from "@/lib/usage-view";

interface PersonalReviewDay {
  date: string;
  cost_usd: number | string;
  output_tokens: number | string;
  model_breakdown: unknown;
  updated_at: string | null;
}

interface PersonalReviewAgent {
  date: string;
  device_id: string;
  agent: string;
  cost_usd: number | string;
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
}

const MAX_RETRIES = 3;
const PAGE_SIZE = 500;

function personalWeekRange(now: Date) {
  const end = now.toISOString().slice(0, 10);
  const start = shiftDate(end, -((now.getUTCDay() + 6) % 7));
  return { start, end, previous_start: shiftDate(start, -7), previous_end: shiftDate(end, -7) };
}

function compareNames(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function summarizePersonalWeek(
  current: PersonalReviewDay[],
  previous: PersonalReviewDay[],
  agents: PersonalReviewAgent[],
  range: ReturnType<typeof personalWeekRange>,
): PersonalWeeklyReview {
  const totals = (rows: PersonalReviewDay[]) => ({
    estimated_value_usd: fromMicrodollars(rows.reduce((sum, row) => sum + toMicrodollars(row.cost_usd), 0)),
    output_tokens: rows.reduce((sum, row) => {
      const tokens = Number(row.output_tokens);
      return sum + (Number.isFinite(tokens) && tokens >= 0 ? tokens : 0);
    }, 0),
    received_days: rows.length,
  });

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
  for (const day of current) {
    const dayBudget = toMicrodollars(day.cost_usd);
    let modelBudget = dayBudget;
    let toolBudget = dayBudget;
    for (const entry of Array.isArray(day.model_breakdown) ? day.model_breakdown : []) {
      if (!entry || typeof entry !== "object" || typeof entry.model !== "string" || !entry.model) continue;
      const rawCost: unknown = entry.cost_usd;
      if (typeof rawCost !== "number" && (typeof rawCost !== "string" || !rawCost.trim())) continue;
      const cost = Number(rawCost);
      if (!Number.isFinite(cost) || cost < 0) continue;
      const attributed = Math.min(toMicrodollars(cost), modelBudget);
      modelBudget -= attributed;
      modelValues.set(entry.model, (modelValues.get(entry.model) ?? 0) + attributed);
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

  const breakdown = (values: Map<string, number>) => [...values]
    .sort(([a, aCost], [b, bCost]) => bCost - aCost || compareNames(a, b))
    .map(([name, cost]) => ({ name, estimated_value_usd: fromMicrodollars(cost) }));

  return {
    ...range,
    current: totals(current),
    previous: totals(previous),
    models: breakdown(modelValues),
    tools: breakdown(toolValues),
    model_unattributed_usd: fromMicrodollars(modelUnattributedMicro),
    tool_unattributed_usd: fromMicrodollars(toolUnattributedMicro),
  };
}

async function readCurrentAgents(db: SupabaseClient, userId: string, start: string, end: string) {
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

async function readCurrentWeek(db: SupabaseClient, userId: string, start: string, end: string) {
  const query = <Fields extends string>(fields: Fields) => db.from("daily_usage").select(fields)
    .eq("user_id", userId).gte("date", start).lte("date", end);

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const before = await query("date,cost_usd,output_tokens,model_breakdown,updated_at");
    if (before.error) return null;
    const agents = await readCurrentAgents(db, userId, start, end);
    if (!agents) return null;
    const after = await query("date,updated_at");
    if (after.error) return null;

    const versions = new Map(before.data.map((row) => [row.date, row.updated_at]));
    if (after.data.length === versions.size && after.data.every((row) => (
      versions.has(row.date) && versions.get(row.date) === row.updated_at
    ))) {
      return { days: before.data, agents };
    }
  }

  return null;
}

/** Call only with a verified, authenticated user's ID; agent rows are service-only. */
export async function loadPersonalWeeklyReview(db: SupabaseClient, userId: string): Promise<PersonalWeeklyReview | null> {
  const range = personalWeekRange(new Date());
  const [current, previous] = await Promise.all([
    readCurrentWeek(db, userId, range.start, range.end),
    db.from("daily_usage").select("date,cost_usd,output_tokens,model_breakdown,updated_at")
      .eq("user_id", userId).gte("date", range.previous_start).lte("date", range.previous_end),
  ]);
  if (!current || previous.error) return null;
  return summarizePersonalWeek(current.days, previous.data, current.agents, range);
}
