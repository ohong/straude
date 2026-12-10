import type { SupabaseClient } from "@supabase/supabase-js";
import {
  USAGE_VIEW_MAX_DAYS,
  buildUsageViewRows,
  todayInTimezone,
  windowStart,
  type AgentDailyRecord,
  type UsageViewData,
} from "@/lib/usage-view";

type AgentDailyRow = AgentDailyRecord & { device_id: string };

/** Call only with a verified, authenticated user's ID; agent rows are service-only. */
export async function loadUsageView(
  db: SupabaseClient,
  userId: string,
  timezone: string | null | undefined,
): Promise<UsageViewData> {
  const today = todayInTimezone(timezone, new Date());
  const start = windowStart(today, USAGE_VIEW_MAX_DAYS);

  // Multiple devices and tools can exceed PostgREST's default row limit.
  const byKey = new Map<string, AgentDailyRecord>();
  let cursorDate = start;
  let cursorOffset = 0;
  const pageSize = 500;
  for (;;) {
    const page = await db.from("usage_agent_daily")
      .select("date,device_id,agent,input_tokens,output_tokens,reasoning_output_tokens,cache_creation_tokens,cache_read_tokens,cost_usd,model_breakdown")
      .eq("user_id", userId).gte("date", cursorDate)
      .order("date").order("device_id").order("agent")
      .range(cursorOffset, cursorOffset + pageSize - 1);
    if (page.error) throw new Error(`Unable to load usage view (${page.error.message})`);
    const rows = (page.data ?? []) as AgentDailyRow[];
    for (const row of rows) {
      byKey.set(`${row.date}\u0000${row.device_id}\u0000${row.agent}`, row);
    }
    if (rows.length < pageSize) break;

    const lastDate = rows[rows.length - 1]!.date;
    if (lastDate > cursorDate) {
      cursorDate = lastDate;
      cursorOffset = 0;
    } else {
      cursorOffset += pageSize;
    }
  }

  const records = [...byKey.values()];

  // A device ahead of the profile timezone can already hold tomorrow's date.
  const latest = records.reduce((max, record) => (record.date > max ? record.date : max), today);
  return { end: latest, rows: buildUsageViewRows(records) };
}
