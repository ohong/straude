"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "@/lib/utils/cn";
import { formatCurrency, formatTokens } from "@/lib/utils/format";
import { Avatar } from "@/components/ui/Avatar";
import { Badge } from "@/components/ui/Badge";
import { LevelBadge } from "@/components/app/shared/LevelBadge";
import { TeamBadge } from "@/components/app/shared/TeamBadge";
import { queryKeys } from "@/lib/query/keys";
import type { LeaderboardEntry } from "@/types";

type RankedUser = Omit<LeaderboardEntry, "username"> & {
  username: string | null;
  display_name: string | null;
};

async function fetchLeaderboard(
  period: string,
  region: string,
  signal?: AbortSignal,
): Promise<RankedUser[]> {
  const params = new URLSearchParams({ period, limit: "50" });
  if (region) params.set("region", region);
  const res = await fetch(`/api/leaderboard?${params.toString()}`, { signal });
  if (!res.ok) throw new Error("Failed to load leaderboard");
  const data = (await res.json()) as { entries?: RankedUser[] };
  return data.entries ?? [];
}

function userLabel(entry: RankedUser) {
  return entry.username || entry.display_name?.trim() || "Straude user";
}

function UserName({ entry, mobile = false }: { entry: RankedUser; mobile?: boolean }) {
  if (!entry.username) return <span className="truncate font-medium">{userLabel(entry)}</span>;
  return (
    <Link
      href={`/u/${entry.username}`}
      className={cn("truncate font-medium", mobile ? "before:absolute before:inset-0 before:content-['']" : "hover:underline")}
    >
      {entry.username}
    </Link>
  );
}

const PERIODS = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "all_time", label: "All Time" },
];

const REGIONS = [
  { value: "", label: "Global" },
  { value: "north_america", label: "N. America" },
  { value: "south_america", label: "S. America" },
  { value: "europe", label: "Europe" },
  { value: "asia", label: "Asia" },
  { value: "africa", label: "Africa" },
  { value: "oceania", label: "Oceania" },
];

function rankVariant(rank: number): "rank-1" | "rank-2" | "rank-3" | "rank-top10" | "default" {
  if (rank === 1) return "rank-1";
  if (rank === 2) return "rank-2";
  if (rank === 3) return "rank-3";
  if (rank <= 10) return "rank-top10";
  return "default";
}

export function LeaderboardTable({
  entries: initialEntries,
  currentUserId,
  currentPeriod: initialPeriod,
  currentRegion: initialRegion,
}: {
  entries: RankedUser[];
  currentUserId: string | null;
  currentPeriod: string;
  currentRegion: string | null;
  userCountry?: string | null;
}) {
  const queryClient = useQueryClient();
  const normalizedInitialRegion = initialRegion ?? "";
  const [period, setPeriod] = useState(initialPeriod);
  const [region, setRegion] = useState(normalizedInitialRegion);

  const isInitialSelection =
    period === initialPeriod && region === normalizedInitialRegion;

  const leaderboardQuery = useQuery({
    queryKey: queryKeys.leaderboard({ period, region }),
    queryFn: ({ signal }) => fetchLeaderboard(period, region, signal),
    initialData: isInitialSelection ? initialEntries : undefined,
    placeholderData: keepPreviousData,
    staleTime: 20_000,
  });

  const entries = leaderboardQuery.data ?? initialEntries;

  const prefetchTab = useCallback(
    (nextPeriod: string, nextRegion: string) => {
      if (nextPeriod === period && nextRegion === region) return;
      void queryClient.prefetchQuery({
        queryKey: queryKeys.leaderboard({ period: nextPeriod, region: nextRegion }),
        queryFn: ({ signal }) => fetchLeaderboard(nextPeriod, nextRegion, signal),
        staleTime: 20_000,
      });
    },
    [period, queryClient, region],
  );

  function navigate(nextPeriod: string, nextRegion: string) {
    if (nextPeriod === period && nextRegion === region) return;
    setPeriod(nextPeriod);
    setRegion(nextRegion);
    const params = new URLSearchParams();
    params.set("period", nextPeriod);
    if (nextRegion) params.set("region", nextRegion);
    window.history.replaceState(null, "", `/leaderboard?${params.toString()}`);
  }

  return (
    <div>
      {/* Period tabs */}
      <div className="flex justify-center-safe overflow-x-auto border-b border-border">
        {PERIODS.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            aria-pressed={period === value}
            onClick={() => navigate(value, region)}
            onMouseEnter={() => prefetchTab(value, region)}
            onFocus={() => prefetchTab(value, region)}
            className={cn(
              "shrink-0 border-b-2 border-transparent px-4 py-3 text-sm font-semibold text-muted transition-colors sm:px-5",
              period === value && "border-b-accent text-accent",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Region filter */}
      <div className="flex gap-1 overflow-x-auto border-b border-border px-[var(--app-page-padding-x)] py-2">
        {REGIONS.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            onClick={() => navigate(period, value)}
            onMouseEnter={() => prefetchTab(period, value)}
            onFocus={() => prefetchTab(period, value)}
            className={cn(
              "shrink-0 rounded-[4px] px-3 py-1 text-xs font-semibold transition-colors",
              region === value
                ? "bg-foreground text-background"
                : "text-muted hover:text-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {leaderboardQuery.isError && (
        <p role="alert" className="border-b border-border px-6 py-3 text-sm text-error">
          Couldn’t load leaderboard.{" "}
          <button
            type="button"
            className="underline"
            onClick={() => void leaderboardQuery.refetch()}
          >
            Retry
          </button>
        </p>
      )}

      {/* Desktop table */}
      <div className={cn("hidden overflow-x-auto transition-opacity duration-150 sm:block", leaderboardQuery.isPlaceholderData && "opacity-70")}>
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-border text-xs uppercase tracking-widest text-muted">
              <th className="px-6 py-3 font-semibold">Rank</th>
              <th className="px-6 py-3 font-semibold">User</th>
              <th className="px-6 py-3 text-right font-semibold">Cost</th>
              <th className="px-6 py-3 text-right font-semibold">Output</th>
              <th className="px-6 py-3 text-right font-semibold">Streak</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => (
              <tr
                key={entry.user_id}
                className={cn(
                  "border-b border-border hover:bg-subtle",
                  entry.user_id === currentUserId &&
                    "border-l-4 border-l-accent bg-highlight-row",
                )}
              >
                <td className="px-6 py-3">
                  <Badge variant={rankVariant(entry.rank)}>{entry.rank}</Badge>
                </td>
                <td className="px-6 py-3">
                  <div className="flex items-center gap-3">
                    {entry.username ? (
                      <Link href={`/u/${entry.username}`} aria-label={`Profile of @${entry.username}`} className="shrink-0">
                        <Avatar src={entry.avatar_url} alt="" fallback={entry.username} size="sm" />
                      </Link>
                    ) : (
                      <Avatar src={entry.avatar_url} alt="" fallback={userLabel(entry)} size="sm" />
                    )}
                    <div className="flex min-w-0 items-center gap-2">
                      <UserName entry={entry} />
                      <TeamBadge
                        url={entry.team_url}
                        faviconUrl={entry.team_favicon_url}
                        size="sm"
                      />
                      {entry.level ? (
                        <LevelBadge level={entry.level} />
                      ) : null}
                    </div>
                    {entry.country && (
                      <span className="text-xs text-muted">{entry.country}</span>
                    )}
                  </div>
                </td>
                <td className="px-6 py-3 text-right font-mono font-medium tabular-nums text-accent">
                  ${formatCurrency(entry.total_cost)}
                </td>
                <td className="px-6 py-3 text-right font-mono tabular-nums">
                  {formatTokens(entry.total_output_tokens)}
                </td>
                <td className="px-6 py-3 text-right font-mono tabular-nums">
                  {entry.streak > 0 ? `${entry.streak}d` : "-"}
                </td>
              </tr>
            ))}
            {entries.length === 0 && (
              <tr>
                <td colSpan={5} className="px-[var(--app-page-padding-x)] py-12 text-center text-muted">
                  No entries yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Mobile card list */}
      <div className="sm:hidden">
        {entries.map((entry) => (
          <div
            key={entry.user_id}
            className={cn(
              "relative flex items-center gap-3 border-b border-border px-[var(--app-page-padding-x)] py-3 hover:bg-subtle",
              entry.user_id === currentUserId &&
                "border-l-4 border-l-accent bg-highlight-row",
            )}
          >
            <Badge variant={rankVariant(entry.rank)}>{entry.rank}</Badge>
            <Avatar
              src={entry.avatar_url}
              alt={userLabel(entry)}
              fallback={userLabel(entry)}
              size="sm"
            />
            <div className="flex-1 overflow-hidden">
              <div className="flex items-center gap-2">
                {/* Stretched link: ::before covers the whole row so the row
                    stays clickable, while TeamBadge below uses position:
                    relative to remain an independent click target without
                    nesting <a> inside <a>. */}
                <UserName entry={entry} mobile />
                <TeamBadge
                  url={entry.team_url}
                  faviconUrl={entry.team_favicon_url}
                  size="sm"
                  className="relative"
                />
                {entry.level ? (
                  <Badge
                    variant="default"
                    className="font-mono tabular-nums text-accent"
                    title={`L${entry.level} · 30-day heat check`}
                  >
                    L{entry.level}
                  </Badge>
                ) : null}
              </div>
              {entry.country && (
                <p className="text-xs text-muted">{entry.country}</p>
              )}
            </div>
            <div className="text-right">
              <p className="font-mono text-sm font-medium tabular-nums text-accent">
                ${formatCurrency(entry.total_cost)}
              </p>
              <p className="font-mono text-xs tabular-nums text-muted">
                {formatTokens(entry.total_output_tokens)}
              </p>
            </div>
          </div>
        ))}
        {entries.length === 0 && (
          <p className="px-[var(--app-page-padding-x)] py-12 text-center text-muted">No entries yet.</p>
        )}
      </div>
    </div>
  );
}
