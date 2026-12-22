import { NextResponse, type NextRequest } from "next/server";
import {
  LEADERBOARD_PERIODS,
  loadLeaderboardEntries,
  loadLeaderboardRank,
  type LeaderboardPeriod,
} from "@/lib/data/leaderboard";
import { getAuthIdentity } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { getServiceClient } from "@/lib/supabase/service";
import { firstRelation } from "@/lib/utils/first-relation";

export async function GET(request: NextRequest) {
  const [supabase, identity] = await Promise.all([
    createClient(),
    getAuthIdentity(),
  ]);
  const db = getServiceClient();

  const { searchParams } = request.nextUrl;
  const requestedPeriod = searchParams.get("period") ?? "week";
  const region = searchParams.get("region");
  const cursor = searchParams.get("cursor");
  const offset = cursor?.startsWith("offset-") ? Number(cursor.slice(7)) : 0;
  if (!Number.isSafeInteger(offset) || offset < 0) return NextResponse.json({ error: "Invalid cursor" }, { status: 400 });
  const requestedLimit = Number(searchParams.get("limit") ?? 50);
  const limit = Number.isFinite(requestedLimit)
    ? Math.min(Math.max(Math.trunc(requestedLimit), 1), 100)
    : 50;

  if (!LEADERBOARD_PERIODS.includes(requestedPeriod as LeaderboardPeriod)) {
    return NextResponse.json({ error: "Invalid period" }, { status: 400 });
  }

  const period = requestedPeriod as LeaderboardPeriod;
  let entries;
  try {
    entries = await loadLeaderboardEntries({ period, region, cursor, limit });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Leaderboard unavailable" },
      { status: 500 }
    );
  }

  // Fetch streaks + levels + team badges in parallel in a single roundtrip
  const userIds = entries.map((entry) => entry.user_id);
  const [{ data: streakRows }, { data: userRows }] = userIds.length > 0
    ? await Promise.all([
        supabase.rpc("calculate_streaks_batch", { p_user_ids: userIds }),
        db
          .from("users")
          .select("id, team_url, team_favicon_url, user_levels(level)")
          .in("id", userIds),
      ])
    : [{ data: [] }, { data: [] }];

  const streakMap = new Map<string, number>();
  for (const row of streakRows ?? []) {
    streakMap.set(row.user_id, row.streak);
  }

  const levelMap = new Map<string, number>();
  const teamMap = new Map<string, { team_url: string | null; team_favicon_url: string | null }>();
  for (const row of userRows ?? []) {
    const level = firstRelation(row.user_levels)?.level;
    if (level !== undefined && level !== null) {
      levelMap.set(row.id, Number(level));
    }
    teamMap.set(row.id, {
      team_url: row.team_url ?? null,
      team_favicon_url: row.team_favicon_url ?? null,
    });
  }

  // Assign ranks, streaks, levels, and team affiliation
  const ranked = entries.map((entry, i) => ({
    ...entry,
    rank: offset + i + 1,
    total_cost: Number(entry.total_cost),
    total_output_tokens: Number(entry.total_output_tokens),
    streak: streakMap.get(entry.user_id) ?? 0,
    level: levelMap.get(entry.user_id),
    team_url: teamMap.get(entry.user_id)?.team_url ?? null,
    team_favicon_url: teamMap.get(entry.user_id)?.team_favicon_url ?? null,
  }));

  // Find current user's rank
  let user_rank: number | undefined;
  if (identity) {
    const found = ranked.find((e) => e.user_id === identity.id);
    if (found) {
      user_rank = found.rank;
    } else {
      user_rank =
        (await loadLeaderboardRank(period, identity.id, region)) ?? undefined;
    }
  }

  const next_cursor =
    ranked.length === limit
      ? `offset-${offset + limit}`
      : undefined;

  return NextResponse.json({ entries: ranked, user_rank, next_cursor });
}
