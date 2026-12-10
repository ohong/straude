import type { SupabaseClient } from "@supabase/supabase-js";
import {
  USAGE_VIEW_MAX_DAYS,
  buildUsageViewRows,
  shiftDate,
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

  const byKey = new Map<string, AgentDailyRecord>();
  const addRow = (row: AgentDailyRow) => byKey.set(`${row.date}\u0000${row.device_id}\u0000${row.agent}`, row);
  const pageSize = 500;
  const query = () => db.from("usage_agent_daily")
    .select("date,device_id,agent,input_tokens,output_tokens,reasoning_output_tokens,cache_creation_tokens,cache_read_tokens,cost_usd,model_breakdown")
    .eq("user_id", userId);
  const readPage = async (request: ReturnType<typeof query>) => {
    const page = await request.limit(pageSize);
    if (page.error) throw new Error(`Unable to load usage view (${page.error.message})`);
    return (page.data ?? []) as AgentDailyRow[];
  };

  let cursorDate = start;
  for (;;) {
    const rows = await readPage(query().gte("date", cursorDate)
      .order("date").order("device_id").order("agent"));
    if (rows.length < pageSize) {
      rows.forEach(addRow);
      break;
    }

    const lastDate = rows[rows.length - 1]!.date;
    // Re-read a page's boundary group so a sync replacement cannot mix two snapshots.
    if (rows[0]!.date !== lastDate) {
      for (const row of rows) {
        if (row.date < lastDate) addRow(row);
      }
      cursorDate = lastDate;
      continue;
    }

    const dateQuery = () => query().eq("date", lastDate);
    let dateRows = rows;
    for (;;) {
      if (dateRows.length < pageSize) {
        dateRows.forEach(addRow);
        break;
      }

      const lastRow = dateRows[dateRows.length - 1]!;
      const lastDevice = lastRow.device_id;
      if (dateRows[0]!.device_id !== lastDevice) {
        for (const row of dateRows) {
          if (row.device_id !== lastDevice) addRow(row);
        }
        dateRows = await readPage(dateQuery().gte("device_id", lastDevice)
          .order("device_id").order("agent"));
        continue;
      }

      dateRows.forEach(addRow);
      let lastAgent = lastRow.agent;
      for (;;) {
        const more = await readPage(dateQuery().eq("device_id", lastDevice)
          .gt("agent", lastAgent).order("agent"));
        more.forEach(addRow);
        if (more.length < pageSize) break;
        lastAgent = more[more.length - 1]!.agent;
      }

      dateRows = await readPage(dateQuery().gt("device_id", lastDevice)
        .order("device_id").order("agent"));
    }
    cursorDate = shiftDate(lastDate, 1);
  }

  const records = [...byKey.values()];

  // A device ahead of the profile timezone can already hold tomorrow's date.
  const latest = records.reduce((max, record) => (record.date > max ? record.date : max), today);
  return { end: latest, rows: buildUsageViewRows(records) };
}
