import type { SupabaseClient } from "@supabase/supabase-js";
import { loadUsageTotals } from "@/lib/data/usage-totals";
import { prettifyModel } from "@/lib/utils/post-share";
import { formatDateKey } from "@/lib/utils/dates";

export interface ProfileShareCardData {
  username: string;
  display_name: string | null;
  is_public: boolean;
  streak: number;
  total_output_tokens: number;
  recent_output_tokens: number;
  active_days_last_30: number;
  primary_model: string;
  contribution_data: Array<{ date: string; cost_usd: number }>;
}

interface ProfileRow {
  id: string;
  username: string | null;
  display_name: string | null;
  is_public: boolean;
}

function resolvePrimaryModel(
  rows: Array<{ models: string[] | null }>
): string {
  const counts = new Map<string, number>();

  for (const row of rows) {
    for (const model of row.models ?? []) {
      counts.set(model, (counts.get(model) ?? 0) + 1);
    }
  }

  if (counts.size === 0) return "Mixed models";

  const topModel = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];

  return topModel ? prettifyModel(topModel) : "Mixed models";
}

export async function getProfileShareCardData(
  supabase: SupabaseClient,
  profile: ProfileRow
): Promise<ProfileShareCardData> {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const recentStart = new Date(today);
  recentStart.setDate(recentStart.getDate() - 29);
  const recentStartStr = formatDateKey(recentStart);

  const heatmapStart = new Date(today);
  heatmapStart.setDate(heatmapStart.getDate() - 364);

  const [{ data: usageRows }, { totalTokens: total_output_tokens }, { data: streakData }] =
    await Promise.all([
      supabase
        .from("daily_usage")
        .select("date, cost_usd, output_tokens, models")
        .eq("user_id", profile.id)
        .gte("date", formatDateKey(heatmapStart))
        .order("date", { ascending: true }),
      loadUsageTotals(supabase, profile.id),
      supabase.rpc("calculate_user_streak", { p_user_id: profile.id }),
    ]);

  const rows = usageRows ?? [];
  const contribution_data = rows.map((row) => ({
    date: row.date,
    cost_usd: Number(row.cost_usd),
  }));

  const recentRows = rows.filter((row) => row.date >= recentStartStr);
  const recent_output_tokens = recentRows.reduce(
    (sum, row) => sum + Number(row.output_tokens),
    0
  );

  return {
    username: profile.username ?? "anonymous",
    display_name: profile.display_name,
    is_public: profile.is_public,
    streak: typeof streakData === "number" ? streakData : 0,
    total_output_tokens,
    recent_output_tokens,
    active_days_last_30: recentRows.length,
    primary_model: resolvePrimaryModel(recentRows),
    contribution_data,
  };
}
