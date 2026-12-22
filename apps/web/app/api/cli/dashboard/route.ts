import { todayInTimezone, windowStart } from "@/lib/usage-view";
import { aheadOf } from "@/lib/data/leaderboard";
import { NextResponse } from "next/server";
import { verifyCliTokenWithRefresh } from "@/lib/api/cli-auth";
import {
  CliIdentityUnavailableError,
  isActiveCliUser,
} from "@/lib/api/active-cli-user";
import { getServiceClient } from "@/lib/supabase/service";

export async function GET(request: Request) {
  // Auth: verify CLI JWT from Authorization header
  const authHeader = request.headers.get("authorization");
  const auth = verifyCliTokenWithRefresh(authHeader);
  if (!auth) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    if (!(await isActiveCliUser(auth.userId))) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  } catch (error) {
    if (error instanceof CliIdentityUnavailableError) {
      return NextResponse.json(
        { error: "Identity verification unavailable" },
        { status: 503 },
      );
    }
    throw error;
  }

  const userId = auth.userId;

  const db = getServiceClient();

  // 1. User profile: username + level
  const { data: profile, error: profileError } = await db
    .from("users")
    .select("username, streak_freezes, timezone")
    .eq("id", userId)
    .single();

  if (profileError || !profile) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  // 2. Daily usage (last 28 days)
  const todayStr = todayInTimezone(profile.timezone, new Date());
  const startStr = windowStart(todayStr, 28);
  const d7Str = windowStart(todayStr, 7);
  const d14Str = windowStart(todayStr, 14);

  // These reads are independent; serial round trips can exhaust the CLI's request budget.
  const [
    { data: levelRow },
    { data: usage },
    { data: lifetime, error: lifetimeError },
    { data: breakdownRows },
    { data: streakData },
    { data: userEntry },
  ] = await Promise.all([
    db
      .from("user_levels")
      .select("level")
      .eq("user_id", userId)
      .maybeSingle(),
    db
      .from("daily_usage")
      .select("date, cost_usd")
      .eq("user_id", userId)
      .gte("date", startStr)
      .lte("date", todayStr)
      .order("date", { ascending: true }),
    db.rpc("get_user_usage_totals", { p_user_id: userId }).single<{ total_output_tokens: number | string }>(),
    db
      .from("daily_usage")
      .select("model_breakdown")
      .eq("user_id", userId)
      .gte("date", d7Str)
      .lte("date", todayStr)
      .not("model_breakdown", "is", null),
    db.rpc("calculate_user_streak", {
      p_user_id: userId,
      p_freeze_days: profile.streak_freezes ?? 0,
    }),
    db
      .from("leaderboard_weekly")
      .select("total_cost")
      .eq("user_id", userId)
      .maybeSingle(),
  ]);

  const daily = (usage ?? []).map((d) => ({
    date: d.date as string,
    cost_usd: Number(d.cost_usd),
  }));

  if (lifetimeError || lifetime?.total_output_tokens == null) {
    return NextResponse.json({ error: "Unable to load lifetime usage" }, { status: 503 });
  }
  const total_output_tokens = Number(lifetime.total_output_tokens);

  // 3b. Model breakdown (last 7 days aggregate, matching the scorecard window)
  const modelAgg = new Map<string, number>();
  for (const row of breakdownRows ?? []) {
    const entries = row.model_breakdown as Array<{ model: string; cost_usd: number }> | null;
    if (!entries) continue;
    for (const entry of entries) {
      modelAgg.set(entry.model, (modelAgg.get(entry.model) ?? 0) + entry.cost_usd);
    }
  }
  const model_breakdown = [...modelAgg.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([model, cost_usd]) => ({ model, cost_usd }));

  let week_cost = 0;
  let prev_week_cost = 0;
  for (const entry of daily) {
    if (entry.date >= d7Str && entry.date <= todayStr) {
      week_cost += entry.cost_usd;
    } else if (entry.date >= d14Str && entry.date < d7Str) {
      prev_week_cost += entry.cost_usd;
    }
  }

  // 4. Streak
  const streak = typeof streakData === "number" ? streakData : 0;

  // 5. Leaderboard neighbors
  let leaderboard: {
    rank: number;
    cost: number;
    total_users: number;
    above: Array<{ username: string; cost: number; rank: number }>;
    below: Array<{ username: string; cost: number; rank: number }>;
  } | null = null;

  if (userEntry) {
    const userCost = Number(userEntry.total_cost);

    const [
      { count },
      { count: totalCount },
      { data: aboveRows },
      { data: belowRows },
    ] = await Promise.all([
      db
        .from("leaderboard_weekly")
        .select("*", { count: "exact", head: true })
        .or(aheadOf(userId, userCost)),
      db
        .from("leaderboard_weekly")
        .select("*", { count: "exact", head: true }),
      db
        .from("leaderboard_weekly")
        .select("username, total_cost")
        .or(aheadOf(userId, userCost))
        .order("total_cost", { ascending: true })
        .order("user_id", { ascending: false })
        .limit(2),
      db
        .from("leaderboard_weekly")
        .select("username, total_cost")
        .or(`total_cost.lt.${userCost},and(total_cost.eq.${userCost},user_id.gt.${userId})`)
        .order("total_cost", { ascending: false })
        .order("user_id", { ascending: true })
        .limit(2),
    ]);

    const rank = (count ?? 0) + 1;
    const totalUsers = totalCount ?? 0;

    const above = (aboveRows ?? []).map((r, i) => ({
      username: r.username as string,
      cost: Number(r.total_cost),
      rank: rank - (i + 1),
    })).reverse();

    const below = (belowRows ?? []).map((r, i) => ({
      username: r.username as string,
      cost: Number(r.total_cost),
      rank: rank + (i + 1),
    }));

    leaderboard = { rank, cost: userCost, total_users: totalUsers, above, below };
  }

  const headers: Record<string, string> = {};
  if (auth.refreshedToken) {
    headers["X-Straude-Refreshed-Token"] = auth.refreshedToken;
  }

  return NextResponse.json(
    {
      username: profile.username,
      level: levelRow ? Number(levelRow.level) : null,
      streak,
      window_end: todayStr,
      daily,
      week_cost,
      prev_week_cost,
      leaderboard,
      model_breakdown,
      total_output_tokens,
    },
    { headers },
  );
}
