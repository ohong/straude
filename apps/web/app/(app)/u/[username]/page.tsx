import { RetryButton } from "@/components/app/shared/RetryButton";
import { createClient } from "@/lib/supabase/server";
import { getServiceClient } from "@/lib/supabase/service";
import { getProfileAccessContext } from "@/lib/profile-access";
import { computeRadarScores } from "@/lib/radar";
import { notFound } from "next/navigation";
import Link from "next/link";
import { MapPin, LinkIcon, Github, Flame, Zap, Users, Lock } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { LevelBadge } from "@/components/app/shared/LevelBadge";
import { TeamBadge } from "@/components/app/shared/TeamBadge";
import { AchievementBadges } from "@/components/app/profile/AchievementBadges";
import { ContributionGraph } from "@/components/app/profile/ContributionGraph";
import { ProfileSharePanel } from "@/components/app/profile/ProfileSharePanel";
import { RadarChart } from "@/components/app/profile/RadarChart";
import { FeedList } from "@/components/app/feed/FeedList";
import { FollowButton } from "@/components/app/profile/FollowButton";
import { InviteButton } from "@/components/app/profile/InviteButton";
import { CrewPopover, type CrewMember } from "@/components/app/profile/CrewPopover";
import { FirstSyncCommandCard } from "@/components/app/activation/FirstSyncCommandCard";
import { GuestSignupCta } from "@/components/app/activation/GuestSignupCta";
import { formatCurrency, formatTokens } from "@/lib/utils/format";
import { enrichFeedPosts, getFeedCursor } from "@/lib/feed-enrichment";
import { buildPairFilter } from "@/lib/message-conversation";
import { todayInTimezone } from "@/lib/usage-view";
import { loadUsageTotals } from "@/lib/data/usage-totals";
import type { FeedPostRow } from "@/types";
import type { Metadata } from "next";

type ProfileRow = {
  id: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
  country: string | null;
  region: string | null;
  link: string | null;
  github_username: string | null;
  team_url: string | null;
  team_favicon_url: string | null;
  is_public: boolean;
  timezone: string | null;
  streak_freezes: number | null;
  referred_by: string | null;
};

export async function generateMetadata({
  params,
}: {
  params: Promise<{ username: string }>;
}): Promise<Metadata> {
  const { username } = await params;
  return {
    title: `@${username}`,
    description: `See @${username}'s Claude Code usage on Straude — spend, streaks, output tokens, and session history.`,
    alternates: { canonical: `/u/${username}` },
  };
}

export default async function ProfilePage({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  const { username } = await params;
  const access = await getProfileAccessContext<ProfileRow>(
    username,
    "id, username, display_name, avatar_url, bio, country, region, link, github_username, team_url, team_favicon_url, is_public, timezone, streak_freezes, referred_by",
  );
  if (!access) notFound();

  const { authUserId, canView, isFollowing, isOwn, profile } = access;
  const supabase = await createClient();
  const db = getServiceClient();

  if (!canView) {
    const pending = authUserId && await db.from("follow_requests")
      .select("id").eq("follower_id", authUserId).eq("following_id", profile.id).maybeSingle();
    return (
      <>
        <header className="sticky top-0 z-10 flex h-14 items-center border-b border-border bg-background px-4 sm:px-6">
          <h3 className="text-lg font-medium">@{username}</h3>
        </header>
        <div className="border-b border-border px-4 py-5 sm:p-6">
          <div className="flex items-start gap-4 sm:gap-5">
            <Avatar src={profile.avatar_url} alt={profile.username ?? ""} size="lg" fallback={profile.username ?? "?"} />
            <div className="flex-1">
              <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                <h1 className="text-xl font-medium sm:text-2xl" style={{ letterSpacing: "-0.03em" }}>
                  {profile.display_name ?? profile.username}
                </h1>
                {authUserId && (
                  <FollowButton username={username} initialFollowing={false} privateProfile initialRequested={Boolean(pending && pending.data)} />
                )}
              </div>
              {profile.display_name && (
                <p className="text-sm text-muted">@{profile.username}</p>
              )}
            </div>
          </div>
        </div>
        <div className="flex flex-col items-center gap-2 px-4 py-16 text-center">
          <Lock size={32} className="text-muted" />
          <p className="text-sm font-medium">This profile is private</p>
          <p className="text-sm text-muted">
            {!authUserId
              ? `Sign in to request to follow @${username}.`
              : pending && pending.data
                ? `Follow request pending. Once @${username} approves it, you’ll see their activity.`
                : `Request to follow @${username} to see their activity.`}
          </p>
        </div>
      </>
    );
  }

  // Run ALL independent queries in a single parallel batch.
  // Everything here only depends on profile.id (available from phase 1).
  const today = todayInTimezone(profile.timezone, new Date());
  const currentYear = Number(today.slice(0, 4));
  const yearStart = `${currentYear}-01-01`;
  const yearEnd = `${currentYear}-12-31`;
  const feedPromise = supabase.rpc("get_feed", {
    p_type: "user",
    p_user_id: profile.id,
    p_limit: 20,
  });
  const enrichedPostsPromise = feedPromise.then(({ data: posts, error }) => {
    if (error) return null;
    if (!posts || posts.length === 0) return [];

    const feedPosts = (posts as Record<string, unknown>[]).map((row) => ({
      ...row,
      user: Array.isArray(row.user) ? row.user[0] : row.user,
      daily_usage: Array.isArray(row.daily_usage) ? row.daily_usage[0] : row.daily_usage,
      kudos_count: (row.kudos_count as number) ?? 0,
      comment_count: (row.comment_count as number) ?? 0,
    })) as FeedPostRow[];

    return enrichFeedPosts({
      posts: feedPosts,
      userId: authUserId,
      userScopedClient: supabase,
    });
  });

  const [
    { count: followersCount },
    { count: followingCount },
    { count: postsCount },
    { data: streak },
    totals,
    { data: usageRows },
    { data: achievements },
    { data: levelRow },
    { data: referrerData },
    { data: crewMembers },
    { data: contributions },
    { data: existingThread },
    radarResponse,
    normalizedPosts,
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
    db.rpc("calculate_user_streak", { p_user_id: profile.id, p_freeze_days: profile.streak_freezes ?? 0 }),
    loadUsageTotals(db, profile.id).catch(() => null),
    db.from("daily_usage").select("updated_at").eq("user_id", profile.id)
      .order("updated_at", { ascending: false }).limit(1),
    db
      .from("user_achievements")
      .select("*")
      .eq("user_id", profile.id),
    db
      .from("user_levels")
      .select("level")
      .eq("user_id", profile.id)
      .maybeSingle(),
    profile.referred_by
      ? db
          .from("users")
          .select("username, avatar_url")
          .eq("id", profile.referred_by)
          .single()
      : Promise.resolve({ data: null }),
    db
      .from("users")
      .select("username, display_name, avatar_url")
      .eq("referred_by", profile.id)
      .eq("is_public", true)
      .order("created_at", { ascending: true }),
    db
      .from("daily_usage")
      .select("date, cost_usd, posts!posts_daily_usage_id_fkey(id)")
      .eq("user_id", profile.id)
      .gte("date", yearStart)
      .lte("date", yearEnd),
    !profile.is_public && !isOwn && authUserId
      ? db.from("direct_messages").select("id")
          .or(buildPairFilter(authUserId, profile.id))
          .limit(1).maybeSingle()
      : Promise.resolve({ data: null }),
    computeRadarScores(profile.id).catch(() => null),
    enrichedPostsPromise,
  ]);

  const hasUsage = Boolean(usageRows?.length);
  const contributionData = contributions?.map((c) => ({
    date: c.date,
    cost_usd: Number(c.cost_usd),
    has_post: Array.isArray(c.posts) ? c.posts.length > 0 : Boolean(c.posts),
  }));

  const nextCursor = getFeedCursor(normalizedPosts ?? [], 20);

  return (
    <>
      {/* Profile header */}
      <div className="border-b border-border px-4 py-5 sm:p-6">
        <div className="flex items-start gap-4 sm:gap-5">
          <Avatar src={profile.avatar_url} alt={profile.username ?? ""} size="lg" fallback={profile.username ?? "?"} />
          <div className="flex-1">
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                <h1 className="text-xl font-medium sm:text-2xl" style={{ letterSpacing: "-0.03em" }}>
                  {profile.display_name ?? profile.username}
                </h1>
                <TeamBadge
                  url={profile.team_url}
                  faviconUrl={profile.team_favicon_url}
                  size="md"
                />
                {levelRow?.level ? (
                  <LevelBadge level={Number(levelRow.level)} />
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                {!isOwn && authUserId && (
                  <>
                    <FollowButton
                      username={username}
                      key={`${username}-${isFollowing}`}
                      initialFollowing={isFollowing}
                      privateProfile={!profile.is_public}
                    />
                    {(profile.is_public || existingThread) && (
                      <Link
                        href={`/messages?with=${encodeURIComponent(username)}`}
                        className="border border-border px-3 py-1 text-sm font-semibold hover:bg-subtle"
                        style={{ borderRadius: 4 }}
                      >
                        Message
                      </Link>
                    )}
                  </>
                )}
                {isOwn && (
                  <>
                    <Link
                      href="/settings"
                      className="border border-border px-3 py-1 text-sm font-semibold hover:bg-subtle"
                      style={{ borderRadius: 4 }}
                    >
                      Edit Profile
                    </Link>
                    {profile.is_public && <InviteButton username={username} />}
                  </>
                )}
              </div>
            </div>
            {profile.display_name && (
              <p className="text-sm text-muted">@{profile.username}</p>
            )}
            {profile.bio && <p className="mt-2 text-sm">{profile.bio}</p>}
            <div className="mt-2 flex flex-wrap gap-4 text-sm text-muted">
              {profile.country && (
                <span className="inline-flex items-center gap-1">
                  <MapPin size={14} /> {profile.country}
                </span>
              )}
              {profile.link && (
                <a
                  href={profile.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-accent hover:underline"
                >
                  <LinkIcon size={14} /> {profile.link.replace(/^https?:\/\//, "")}
                </a>
              )}
              {profile.github_username && (
                <a
                  href={`https://github.com/${profile.github_username}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 hover:text-foreground"
                >
                  <Github size={14} /> {profile.github_username}
                </a>
              )}
              {referrerData?.username && (
                <span className="inline-flex items-center gap-1">
                  <Users size={14} /> Recruited by{" "}
                  <Link href={`/u/${referrerData.username}`} className="text-accent hover:underline">
                    @{referrerData.username}
                  </Link>
                </span>
              )}
            </div>
            <div className="mt-3 flex gap-6 text-sm">
              <Link href={`/u/${username}/follows?tab=following`} className="hover:underline">
                <strong>{followingCount ?? "—"}</strong>{" "}
                <span className="text-muted">Following</span>
              </Link>
              <Link href={`/u/${username}/follows?tab=followers`} className="hover:underline">
                <strong>{followersCount ?? "—"}</strong>{" "}
                <span className="text-muted">Followers</span>
              </Link>
              <span>
                <strong>{postsCount ?? "—"}</strong>{" "}
                <span className="text-muted">Activities</span>
              </span>
            </div>
          </div>
        </div>

        {(!totals || !usageRows || !contributions || !achievements || !crewMembers || followersCount == null || followingCount == null || postsCount == null || streak == null) && (
          <p role="alert" className="mt-3 text-sm">Some profile statistics are unavailable. <RetryButton /></p>
        )}
        {isOwn && usageRows && !hasUsage ? (
          <div className="mt-6">
            <FirstSyncCommandCard surface="profile" />
          </div>
        ) : (
          <>
            {/* Stats row */}
            <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div>
                <p className="text-[0.7rem] uppercase tracking-widest text-muted">Streak</p>
                <p className="inline-flex items-center gap-1 font-[family-name:var(--font-mono)] text-lg font-medium tabular-nums">
                  <Flame size={16} className="text-accent" />
                  {streak ?? "—"} days
                </p>
              </div>
              <div>
                <p className="text-[0.7rem] uppercase tracking-widest text-muted">Output Tokens</p>
                <p className="inline-flex items-center gap-1 font-[family-name:var(--font-mono)] text-lg font-medium tabular-nums">
                  <Zap size={16} className="text-accent" />
                  {totals ? formatTokens(totals.totalTokens) : "—"}
                </p>
              </div>
              <div>
                <p className="text-[0.7rem] uppercase tracking-widest text-muted">Total Spend</p>
                <p className="font-[family-name:var(--font-mono)] text-lg font-medium tabular-nums text-accent">
                  {totals ? `$${formatCurrency(totals.totalCost)}` : "—"}
                </p>
              </div>
              {(crewMembers ?? []).length > 0 && (
                <div className="min-w-0">
                  <CrewPopover
                    count={(crewMembers ?? []).length}
                    members={(crewMembers ?? []) as CrewMember[]}
                  />
                </div>
              )}
            </div>

            {/* Achievement badges */}
            {achievements && (achievements.length > 0 || isOwn) && (
              <div className="mt-6">
                <p className="mb-2 text-[0.7rem] uppercase tracking-widest text-muted">Achievements</p>
                <AchievementBadges earned={achievements} showLocked={isOwn} />
              </div>
            )}
          </>
        )}
      </div>

      {!authUserId && hasUsage && (
        <GuestSignupCta surface="profile" ctaLocation="profile_after_stats" />
      )}

      {/* Contribution graph */}
      {hasUsage && (
      <div className="border-b border-border px-4 py-5 sm:p-6">
        <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-muted">
          Contributions
        </p>
        {contributionData && <ContributionGraph data={contributionData} today={today} />}
        <div className="flex flex-col gap-4 md:flex-row md:items-stretch">
          {(profile.is_public || isOwn) && (
            <div className="min-w-0 md:flex-[5]">
              <ProfileSharePanel
                username={profile.username ?? username}
                isPublic={profile.is_public}
                isOwner={isOwn}
                cacheVersion={usageRows?.[0]?.updated_at}
              />
            </div>
          )}
          {radarResponse && (
            <div className="min-w-0 md:flex-[4]">
              <RadarChart data={radarResponse} />
            </div>
          )}
        </div>
      </div>
      )}

      {/* Posts */}
      <div>
        <div className="border-b border-border px-4 py-3 sm:px-6">
          <p className="text-xs font-semibold uppercase tracking-widest text-muted">
            Recent Activities
          </p>
        </div>
        {normalizedPosts === null ? (
          <p role="alert" className="px-4 py-12 text-center text-sm">
            Recent activities unavailable. <RetryButton />
          </p>
        ) : normalizedPosts.length > 0 ? (
          <FeedList
            initialPosts={normalizedPosts}
            initialNextCursor={nextCursor}
            userId={authUserId}
            feedType="user"
            profileUserId={profile.id}
            showTabs={false}
          />
        ) : (
          <div className="px-4 py-12 text-center text-sm text-muted sm:px-6">
            {isOwn && usageRows && !hasUsage
              ? "Your first synced session will appear here."
              : "No activities yet."}
          </div>
        )}
      </div>
    </>
  );
}
