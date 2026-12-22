"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query/keys";
import Link from "next/link";
import { useState, useEffect, useRef } from "react";
import { Avatar } from "@/components/ui/Avatar";
import { cn } from "@/lib/utils/cn";
import { FollowRequest } from "./FollowRequest";
import { timeAgo, notificationMessage, notificationHref } from "@/lib/utils/notifications";
import type { NotificationsResponse } from "@/lib/query/notifications";
import { useMarkNotificationsRead } from "./useMarkNotificationsRead";

const NOTIFICATION_TYPES = [
  { value: null, label: "All" },
  { value: "follow", label: "Follows" },
  { value: "kudos", label: "Kudos" },
  { value: "comment", label: "Comments" },
  { value: "mention", label: "Mentions" },
  { value: "referral", label: "Referrals" },
] as const;

const PAGE_SIZE = 20;

export function NotificationsList({
  initialData,
}: {
  initialData?: NotificationsResponse;
} = {}) {
  const [typeFilter, setTypeFilter] = useState<string | null>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const markRead = useMarkNotificationsRead();
  const {
    data, error, isPending, isFetching, isFetchNextPageError, hasNextPage, fetchNextPage, refetch,
  } = useInfiniteQuery({
    queryKey: queryKeys.notifications({ type: typeFilter, limit: PAGE_SIZE }),
    initialPageParam: 0,
    queryFn: async ({ pageParam, signal }): Promise<NotificationsResponse> => {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(pageParam) });
      if (typeFilter) params.set("type", typeFilter);
      const response = await fetch(`/api/notifications?${params}`, { signal });
      if (!response.ok) throw new Error("Failed to load notifications.");
      return response.json();
    },
    initialData:
      typeFilter === null && initialData
        ? { pages: [initialData], pageParams: [0] }
        : undefined,
    getNextPageParam: (page, _, offset) =>
      page.notifications.length === PAGE_SIZE ? offset + PAGE_SIZE : undefined,
    retry: false,
    staleTime: 10_000,
  });
  const notifications = data?.pages.flatMap((page) => page.notifications) ?? [];
  const unreadCount = data?.pages[0]?.unread_count ?? 0;

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || error || isFetching || !hasNextPage) return;
    const observer = new IntersectionObserver(
      ([entry]) => { if (entry?.isIntersecting) void fetchNextPage({ cancelRefetch: false }); },
      { rootMargin: "200px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [error, isFetching, hasNextPage, fetchNextPage]);

  return (
    <div>
      {/* Type filter tabs — matches leaderboard period tabs */}
      <div className="flex items-center justify-between border-b border-border">
        <div className="flex flex-1 justify-center-safe overflow-x-auto">
          {NOTIFICATION_TYPES.map(({ value, label }) => (
            <button
              key={label}
              type="button"
              aria-pressed={typeFilter === value}
              onClick={() => setTypeFilter(value)}
              className={cn(
                "shrink-0 border-b-2 border-transparent px-4 py-3 text-sm font-semibold text-muted sm:px-5",
                typeFilter === value && "border-b-accent text-accent",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        {unreadCount > 0 && (
          <button
            type="button"
            disabled={markRead.isPending}
            onClick={() => markRead.mutate(null)}
            className="shrink-0 px-4 text-xs text-muted hover:text-foreground sm:px-6"
          >
            Mark all read
          </button>
        )}
      </div>

      {markRead.isError && <p role="alert" className="p-4 text-sm text-error">Could not mark notifications read. Try again.</p>}

      {/* Notification list — matches search result items */}
      {isPending && notifications.length === 0 ? (
        <div>
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="flex items-center gap-4 border-b border-border px-4 py-4 sm:px-6">
              <div className="h-8 w-8 shrink-0 animate-pulse rounded-full bg-subtle" />
              <div className="flex-1 overflow-hidden">
                <p className="text-sm leading-snug">
                  <span className="inline-block h-3.5 w-3/4 animate-pulse rounded bg-subtle" />
                </p>
                <p className="mt-0.5 text-xs">
                  <span className="inline-block h-2.5 w-16 animate-pulse rounded bg-subtle" />
                </p>
              </div>
            </div>
          ))}
        </div>
      ) : !error && notifications.length === 0 ? (
        <p className="px-6 py-12 text-center text-sm text-muted">
          {typeFilter
            ? `No ${NOTIFICATION_TYPES.find((t) => t.value === typeFilter)?.label.toLowerCase()} notifications`
            : "No notifications yet"}
        </p>
      ) : (
        <div>
          {notifications.map((n) => n.type === "follow_request" && n.follow_request_id ? (
            <FollowRequest key={n.id} id={n.follow_request_id}
              name={n.actor?.username ? `@${n.actor.username}` : "A Straude user"} />
          ) : (
            <Link
              key={n.id}
              href={notificationHref(n)}
              onClick={() => {
                if (!n.read) markRead.mutate(n.id);
              }}
              className={cn(
                "flex items-center gap-4 border-b border-border px-4 py-4 hover:bg-subtle sm:px-6",
                !n.read && "bg-subtle/50",
              )}
            >
              <Avatar
                src={n.actor?.avatar_url ?? null}
                size="sm"
                fallback={n.actor?.username ?? "?"}
              />
              <div className="flex-1 overflow-hidden">
                <p className="text-sm leading-snug">
                  {notificationMessage(n)}
                </p>
                <p
                  suppressHydrationWarning
                  className="mt-0.5 text-xs text-muted"
                >
                  {timeAgo(n.created_at)}
                </p>
              </div>
              {!n.read && (
                <span className="h-2 w-2 shrink-0 rounded-full bg-accent" />
              )}
            </Link>
          ))}
        </div>
      )}

      {error && (
        <p role="alert" className="p-4 text-center text-sm text-error">
          Failed to load notifications.{" "}
          <button
            type="button"
            className="underline"
            disabled={isFetching}
            onClick={() => isFetchNextPageError ? void fetchNextPage() : void refetch()}
          >
            Retry
          </button>
        </p>
      )}

      {/* Infinite scroll sentinel */}
      <div ref={sentinelRef} className="h-px" />
    </div>
  );
}
