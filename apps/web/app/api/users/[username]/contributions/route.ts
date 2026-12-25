import { NextResponse, type NextRequest } from "next/server";
import { getServiceClient } from "@/lib/supabase/service";
import { getProfileAccessContext } from "@/lib/profile-access";

type RouteContext = { params: Promise<{ username: string }> };
type ContributionProfileRow = {
  id: string;
  is_public: boolean;
  streak_freezes: number | null;
};

export async function GET(_request: NextRequest, context: RouteContext) {
  const { username } = await context.params;
  const access = await getProfileAccessContext<ContributionProfileRow>(
    username,
    "id, is_public, streak_freezes",
  );
  if (!access) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }
  if (!access.canView) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { profile } = access;
  const db = getServiceClient();

  // Last 52 weeks of data
  const today = new Date();
  const startDate = new Date(today);
  startDate.setDate(startDate.getDate() - 364); // 52 weeks
  const startStr = startDate.toISOString().split("T")[0];

  const [{ data: usage }, { data: posts }, { data: streakData }] = await Promise.all([
    db
      .from("daily_usage")
      .select("date, cost_usd")
      .eq("user_id", profile.id)
      .gte("date", startStr)
      .order("date", { ascending: true }),
    db
      .from("posts")
      .select("daily_usage_id, daily_usage:daily_usage!posts_daily_usage_id_fkey!inner(date)")
      .eq("user_id", profile.id)
      .gte("daily_usage.date", startStr),
    db.rpc("calculate_user_streak", {
      p_user_id: profile.id,
      p_freeze_days: profile.streak_freezes ?? 0,
    }),
  ]);

  const postDates = new Set(
    (posts ?? []).map((p) => {
      const du = p.daily_usage as unknown as { date: string } | null;
      return du?.date;
    }).filter(Boolean)
  );

  const data = (usage ?? []).map((d) => ({
    date: d.date,
    cost_usd: Number(d.cost_usd),
    has_post: postDates.has(d.date),
  }));

  const streak = typeof streakData === "number" ? streakData : 0;

  return NextResponse.json({ data, streak });
}
