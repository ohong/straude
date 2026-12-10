import type { SupabaseClient } from "@supabase/supabase-js";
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

const PAGE_SIZE = 1_000;

async function loadLifetimeOutputTokens(supabase: SupabaseClient, userId: string): Promise<number> {
  let totalTokens = 0;
  let lastDate: string | undefined;
  while (true) {
    const query = supabase
      .from("daily_usage")
      .select("date, output_tokens")
      .eq("user_id", userId)
      .order("date", { ascending: true })
      .limit(PAGE_SIZE);
    const { data, error } = await (lastDate ? query.gt("date", lastDate) : query);
    if (error) throw new Error(`Unable to load lifetime output_tokens: ${error.message}`);
    if (data.length === 0) return totalTokens;

    for (const row of data) totalTokens += Number(row.output_tokens);
    lastDate = data.at(-1)!.date;
  }
}

export async function getProfileShareCardData(
  supabase: SupabaseClient,
  profile: ProfileRow
): Promise<ProfileShareCardData> {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const recentStart = new Date(today);
  recentStart.setDate(recentStart.getDate() - 29);

  const heatmapStart = new Date(today);
  heatmapStart.setDate(heatmapStart.getDate() - 364);

  const [{ data: contributionRows }, total_output_tokens, { data: recentRows }, { data: streakData }] =
    await Promise.all([
      supabase
        .from("daily_usage")
        .select("date, cost_usd")
        .eq("user_id", profile.id)
        .gte("date", formatDateKey(heatmapStart))
        .order("date", { ascending: true }),
      loadLifetimeOutputTokens(supabase, profile.id),
      supabase
        .from("daily_usage")
        .select("date, output_tokens, models")
        .eq("user_id", profile.id)
        .gte("date", formatDateKey(recentStart)),
      supabase.rpc("calculate_user_streak", { p_user_id: profile.id }),
    ]);

  const contribution_data = (contributionRows ?? []).map((row) => ({
    date: row.date,
    cost_usd: Number(row.cost_usd),
  }));

  const recent_output_tokens = (recentRows ?? []).reduce(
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
    active_days_last_30: recentRows?.length ?? 0,
    primary_model: resolvePrimaryModel(recentRows ?? []),
    contribution_data,
  };
}
