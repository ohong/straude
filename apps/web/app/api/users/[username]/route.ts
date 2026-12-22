import { loadLeaderboardRank } from "@/lib/data/leaderboard";
import { NextResponse, type NextRequest } from "next/server";
import { getServiceClient } from "@/lib/supabase/service";
import { getProfileAccessContext } from "@/lib/profile-access";

type RouteContext = { params: Promise<{ username: string }> };
type PublicProfileRow = {
  id: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
  country: string | null;
  region: string | null;
  link: string | null;
  github_username: string | null;
  is_public: boolean;
  streak_freezes: number | null;
};
type TotalCostAggregateRow = {
  total_cost: number | string | null;
};

export async function GET(_request: NextRequest, context: RouteContext) {
  const { username } = await context.params;
  const access = await getProfileAccessContext<PublicProfileRow>(
    username,
    "id, username, display_name, avatar_url, bio, country, region, link, github_username, is_public, streak_freezes",
  );

  if (!access) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }
  if (!access.canView) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { authUserId, isOwn, isFollowing, profile } = access;
  const db = getServiceClient();

  // All independent queries in parallel
  const [
    followersRes,
    followingRes,
    postsRes,
    streakRes,
    totalCostRes,
    levelRes,
    globalRank,
    regionalRank,
  ] = await Promise.all([
    db
      .from("follows")
      .select("*", { count: "exact", head: true })
      .eq("following_id", profile.id),
    db
      .from("follows")
      .select("*", { count: "exact", head: true })
      .eq("follower_id", profile.id),
    db
      .from("posts")
      .select("*", { count: "exact", head: true })
      .eq("user_id", profile.id),
    db.rpc("calculate_user_streak", {
      p_user_id: profile.id,
      p_freeze_days: profile.streak_freezes ?? 0,
    }),
    db
      .from("daily_usage")
      .select("total_cost:cost_usd.sum()")
      .eq("user_id", profile.id),
    db
      .from("user_levels")
      .select("level")
      .eq("user_id", profile.id)
      .maybeSingle(),
    profile.is_public && profile.username ? loadLeaderboardRank("week", profile.id) : null,
    profile.is_public && profile.username && profile.region
      ? loadLeaderboardRank("week", profile.id, profile.region)
      : null,
  ]);

  const streak = typeof streakRes.data === "number" ? streakRes.data : 0;
  const totalCostRows = totalCostRes.data as TotalCostAggregateRow[] | null;
  const total_cost = Number(totalCostRows?.[0]?.total_cost ?? 0);
  const is_following = !isOwn && !!authUserId && isFollowing;

  return NextResponse.json({
    id: profile.id,
    username: profile.username,
    display_name: profile.display_name,
    avatar_url: profile.avatar_url,
    bio: profile.bio,
    country: profile.country,
    region: profile.region,
    link: profile.link,
    github_username: profile.github_username,
    is_public: profile.is_public,
    followers_count: followersRes.count ?? 0,
    following_count: followingRes.count ?? 0,
    posts_count: postsRes.count ?? 0,
    streak,
    total_cost,
    level: levelRes.data?.level ? Number(levelRes.data.level) : null,
    global_rank: globalRank ?? undefined,
    regional_rank: regionalRank ?? undefined,
    is_following,
  });
}
