import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getServiceClient } from "@/lib/supabase/service";
import { loadUsageTotals } from "@/lib/data/usage-totals";
import type {
  RightSidebarSuggestedUser,
  RightSidebarTopUser,
} from "@/lib/query/right-sidebar";

type ActiveUserRelation = {
  id: string;
  username: string;
  avatar_url: string | null;
  bio: string | null;
  is_public: boolean;
};

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const service = getServiceClient();

  // Fetch all independent sidebar inputs in a single parallel batch instead of
  // waiting on follows before querying candidates; filter out followed IDs in memory.
  const [
    { data: topUsers },
    { data: following },
    usageTotals,
    { data: pinnedUsers },
    { data: recentlyActive },
    { data: newSignups },
  ] = await Promise.all([
    supabase
      .from("leaderboard_weekly")
      .select("user_id, username, avatar_url, total_cost")
      .order("total_cost", { ascending: false })
      .limit(5),
    supabase
      .from("follows")
      .select("following_id")
      .eq("follower_id", user.id),
    loadUsageTotals(supabase, user.id),
    service
      .from("users")
      .select("id, username, avatar_url, bio")
      .eq("is_pinned_suggestion", true)
      .eq("is_public", true),
    service
      .from("daily_usage")
      .select("user_id, users!inner(id, username, avatar_url, bio, is_public)")
      .not("users.username", "is", null)
      .order("date", { ascending: false })
      .limit(40),
    service
      .from("users")
      .select("id, username, avatar_url, bio")
      .eq("is_public", true)
      .not("username", "is", null)
      .order("created_at", { ascending: false })
      .limit(25),
  ]);

  const excludedSet = new Set([
    user.id,
    ...(following?.map((f) => f.following_id) ?? []),
  ]);

  const eligiblePinned = (pinnedUsers ?? []).filter(
    (candidate) => candidate.username && !excludedSet.has(candidate.id),
  );
  const pinnedIds = new Set(eligiblePinned.map((u) => u.id));
  const seenIds = new Set<string>();
  const activeUsers: RightSidebarSuggestedUser[] = [];

  for (const row of recentlyActive ?? []) {
    const candidate = row.users as unknown as ActiveUserRelation;
    if (
      !excludedSet.has(candidate.id) &&
      !seenIds.has(candidate.id) &&
      !pinnedIds.has(candidate.id) &&
      candidate.is_public
    ) {
      seenIds.add(candidate.id);
      activeUsers.push({
        id: candidate.id,
        username: candidate.username,
        avatar_url: candidate.avatar_url,
        bio: candidate.bio,
      });
    }
  }

  const merged: RightSidebarSuggestedUser[] = [...activeUsers];

  for (const candidate of newSignups ?? []) {
    if (!candidate.username || excludedSet.has(candidate.id)) continue;
    if (pinnedIds.has(candidate.id) || merged.some((item) => item.id === candidate.id)) continue;
    merged.push({
      id: candidate.id,
      username: candidate.username,
      avatar_url: candidate.avatar_url,
      bio: candidate.bio,
    });
  }

  const pinnedList: RightSidebarSuggestedUser[] = eligiblePinned.map((candidate) => ({
    id: candidate.id,
    username: candidate.username as string,
    avatar_url: candidate.avatar_url,
    bio: candidate.bio,
  }));
  const organicLimit = Math.max(0, 5 - pinnedList.length);
  const suggested = [...merged.slice(0, organicLimit), ...pinnedList].slice(0, 5);

  return NextResponse.json({
    suggested,
    topUsers: (topUsers ?? []) as RightSidebarTopUser[],
    totalOutputTokens: usageTotals.totalTokens,
  });
}
