"use client";

import { Fragment, useEffect, useLayoutEffect, useRef, useState, useCallback } from "react";
import Link from "next/link";
import { ChevronDown, Copy, Check } from "lucide-react";
import { ActivityCard } from "./ActivityCard";
import { PendingPostsNudge } from "./PendingPostsNudge";
import { FirstSyncCommandCard } from "@/components/app/activation/FirstSyncCommandCard";
import { GuestSignupCta } from "@/components/app/activation/GuestSignupCta";
import { cn } from "@/lib/utils/cn";
import { useClipboardFeedback } from "@/lib/utils/useClipboardFeedback";
import type { Post } from "@/types";

const FEED_LOAD_ERROR = "Couldn’t load feed. Please try again.";
const SYNC_COMMAND = "npx straude@latest";

function SyncCommandHint() {
  const [copyFailed, setCopyFailed] = useState(false);
  const { copied, copyText } = useClipboardFeedback();

  return (
    <div className="hidden items-center gap-2.5 sm:flex">
      <span className="text-xs text-muted whitespace-nowrap">
        Sync your sessions:
      </span>
      <button
        type="button"
        onClick={() => void copyText(SYNC_COMMAND).then((ok) => setCopyFailed(!ok))}
        className="flex items-center gap-2 rounded border border-border bg-background px-3 py-1 font-mono text-xs text-foreground hover:border-accent hover:text-accent transition-colors"
        aria-label="Copy sync command"
      >
        <span>{SYNC_COMMAND}</span>
        {copied && !copyFailed ? (
          <Check size={12} className="text-accent" aria-hidden="true" />
        ) : (
          <Copy size={12} className="text-muted" aria-hidden="true" />
        )}
      </button>
      {copyFailed && <span role="alert" className="text-xs text-error">Copy the command manually.</span>}
    </div>
  );
}

type FeedType = "global" | "following" | "mine" | "user";

const TAB_LABELS: Partial<Record<FeedType, string>> = {
  global: "Global",
  following: "Following",
  mine: "My Sessions",
};

export function FeedList({
  initialPosts,
  initialNextCursor,
  userId,
  feedType: initialFeedType = "global",
  showTabs = true,
  pendingPosts = [],
  profileUserId,
}: {
  initialPosts: Post[] | null;
  initialNextCursor?: string | null;
  userId: string | null;
  feedType?: FeedType;
  showTabs?: boolean;
  pendingPosts?: Post[];
  /** When viewing another user's profile, pass their ID so pagination fetches their posts. */
  profileUserId?: string;
}) {
  const [feedType, setFeedType] = useState<FeedType>(initialFeedType);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [posts, setPosts] = useState<Post[]>(initialPosts ?? []);
  const [pending, setPending] = useState<Post[]>(pendingPosts);
  const [cursor, setCursor] = useState<string | null>(initialNextCursor ?? null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(initialPosts === null ? FEED_LOAD_ERROR : null);
  const [switching, setSwitching] = useState(false);
  const cursorRef = useRef(cursor);
  const loadingRef = useRef(false);
  const feedTypeRef = useRef(feedType);
  const [sentinel, setSentinel] = useState<HTMLDivElement | null>(null);
  const activeRequestRef = useRef<AbortController | null>(null);
  const tabCacheRef = useRef<
    Partial<Record<FeedType, { posts: Post[]; cursor: string | null; pending: Post[] }>>
  >({
    [initialFeedType]: {
      posts: initialPosts ?? [],
      cursor: initialNextCursor ?? null,
      pending: pendingPosts,
    },
  });

  useLayoutEffect(() => {
    cursorRef.current = cursor;
    feedTypeRef.current = feedType;
  }, [cursor, feedType]);

  // Close dropdown on outside click or Escape
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node))
        setDropdownOpen(false);
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setDropdownOpen(false);
    }
    document.addEventListener("click", handleClick);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("click", handleClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const loadMore = useCallback(async () => {
    if (!cursorRef.current || loadingRef.current) return;
    const controller = new AbortController();
    activeRequestRef.current?.abort();
    activeRequestRef.current = controller;
    loadingRef.current = true;
    setLoading(true);
    setError(null);

    try {
      const feedUrl = new URL("/api/feed", window.location.origin);
      feedUrl.searchParams.set("type", feedTypeRef.current);
      feedUrl.searchParams.set("cursor", cursorRef.current);
      feedUrl.searchParams.set("limit", "20");
      if (profileUserId) feedUrl.searchParams.set("user_id", profileUserId);
      const res = await fetch(feedUrl, { signal: controller.signal });
      if (!res.ok) throw new Error("Failed to load posts");
      const data = await res.json();

      if (controller.signal.aborted) return;

      if (data.posts?.length) {
        setPosts((prev) => {
          const nextPosts = [...prev, ...data.posts];
          tabCacheRef.current[feedTypeRef.current] = {
            posts: nextPosts,
            cursor: data.next_cursor ?? null,
            pending: tabCacheRef.current[feedTypeRef.current]?.pending ?? [],
          };
          return nextPosts;
        });
        setCursor(data.next_cursor ?? null);
      } else {
        setCursor(null);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError("Couldn\u2019t load more posts.");
    } finally {
      if (activeRequestRef.current === controller) {
        activeRequestRef.current = null;
        loadingRef.current = false;
        setLoading(false);
      }
    }
  }, [profileUserId]);

  const restoredTab = useRef<FeedType | null>(null);
  useLayoutEffect(() => {
    if (switching) {
      restoredTab.current = null;
      return;
    }
    if (feedType === "user") return;
    const main = document.querySelector("main");
    if (!main) return;
    const key = `straude_feed_scroll_${feedType}`;
    if (restoredTab.current !== feedType) {
      if (error) return;
      const target = Number(sessionStorage.getItem(key));
      if (cursor && target > main.scrollHeight - main.clientHeight) {
        const frame = requestAnimationFrame(() => void loadMore());
        return () => cancelAnimationFrame(frame);
      }
      main.scrollTop = target;
      restoredTab.current = feedType;
    }
    const savePosition = () => sessionStorage.setItem(key, String(main.scrollTop));
    main.addEventListener("scroll", savePosition);
    return () => main.removeEventListener("scroll", savePosition);
  }, [cursor, error, feedType, loadMore, switching]);

  useEffect(() => {
    if (!sentinel) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) loadMore();
      },
      { rootMargin: "200px" }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [loadMore, sentinel]);

  const switchTab = useCallback(
    async (newType: FeedType, retry = false) => {
      if (!retry && newType === feedType) return;
      const controller = new AbortController();
      activeRequestRef.current?.abort();
      activeRequestRef.current = controller;
      loadingRef.current = false;

      // Save current tab state in memory so switching back is instant (<16ms)
      tabCacheRef.current[feedType] = { posts, cursor, pending };

      const cached = !retry ? tabCacheRef.current[newType] : undefined;
      setFeedType(newType);
      setError(null);
      if (cached) {
        setPosts(cached.posts);
        setCursor(cached.cursor);
        setPending(cached.pending);
        setSwitching(false);
      } else {
        setSwitching(true);
        setPosts([]);
        setCursor(null);
      }

      // Update URL without full page reload
      const url = newType === "global" ? "/feed" : `/feed?tab=${newType}`;
      if (!retry) window.history.replaceState(null, "", url);

      try {
        const res = await fetch(`/api/feed?type=${newType}&limit=20`, {
          signal: controller.signal,
        });
        if (!res.ok) throw new Error("Failed to load feed");
        const data = await res.json();

        if (controller.signal.aborted) return;

        const nextPosts: Post[] = data.posts ?? [];
        const nextCursor: string | null = data.next_cursor ?? null;
        const nextPending: Post[] = data.pending_posts ?? [];
        tabCacheRef.current[newType] = {
          posts: nextPosts,
          cursor: nextCursor,
          pending: nextPending,
        };
        setPosts(nextPosts);
        setCursor(nextCursor);
        setPending(nextPending);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (!cached) setError(FEED_LOAD_ERROR);
      } finally {
        if (activeRequestRef.current === controller) {
          activeRequestRef.current = null;
          setSwitching(false);
        }
      }
    },
    [cursor, feedType, pending, posts]
  );

  return (
    <div>
      {/* Sync command + feed type dropdown in one row (logged-in only) */}
      {userId && (
        <div className="flex flex-wrap items-center gap-3 border-b border-border px-[var(--app-page-padding-x)] py-3">
          <SyncCommandHint />

          {showTabs && (
            <div ref={dropdownRef} className="relative ml-auto">
              <button
                type="button"
                onClick={() => setDropdownOpen((v) => !v)}
                className="flex items-center gap-1 text-sm font-medium text-muted hover:text-foreground"
                aria-expanded={dropdownOpen}
              >
                {TAB_LABELS[feedType]}
                <ChevronDown size={14} aria-hidden="true" />
              </button>

              {dropdownOpen && (
                <div className="absolute right-0 top-full mt-1 w-40 rounded border border-border bg-background shadow-lg z-10">
                  {(Object.keys(TAB_LABELS) as FeedType[]).map((type) => (
                    <button
                      key={type}
                      type="button"
                      onClick={() => {
                        setDropdownOpen(false);
                        switchTab(type);
                      }}
                      className={cn(
                        "flex w-full items-center px-4 py-2.5 text-sm hover:bg-subtle",
                        feedType === type ? "font-semibold text-foreground" : "text-muted",
                      )}
                    >
                      {TAB_LABELS[type]}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {pending.length > 0 && <PendingPostsNudge posts={pending} />}

      {switching ? (
        <div className="flex justify-center py-12" role="status">
          <span className="text-sm text-muted">Loading&hellip;</span>
        </div>
      ) : error && posts.length === 0 ? (
        <div role="alert" className="flex flex-col items-center gap-2 px-6 py-20 text-center">
          <p className="text-sm text-error">{error}</p>
          <button
            type="button"
            onClick={() => { setError(null); switchTab(feedType, true); }}
            className="text-sm font-medium text-accent hover:underline"
          >
            Retry
          </button>
        </div>
      ) : posts.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
          {userId && feedType === "mine" ? (
            <FirstSyncCommandCard surface="feed" />
          ) : (
            <>
              <p className="text-lg font-medium">
                {feedType === "following"
                  ? "No posts from people you follow yet"
                  : "No posts yet"}
              </p>
              <p className="mt-2 text-sm text-muted">
                {feedType === "following"
                  ? <Link href="/search" className="text-accent underline">Find people to follow</Link>
                  : "Check back soon."}
              </p>
            </>
          )}
        </div>
      ) : (
        <>
          {posts.map((post, index) => (
            <Fragment key={post.id}>
              <ActivityCard post={post} userId={userId} />
              {!userId && feedType === "global" && index === Math.min(4, posts.length - 1) && (
                <GuestSignupCta surface="feed" ctaLocation="feed_after_posts" />
              )}
            </Fragment>
          ))}
          {error && (
            <div role="alert" className="flex flex-col items-center gap-2 py-8">
              <p className="text-sm text-error">{error}</p>
              <button
                type="button"
                onClick={() => { setError(null); loadMore(); }}
                className="text-sm font-medium text-accent hover:underline"
              >
                Retry
              </button>
            </div>
          )}
          {cursor && !error && (
            <div ref={setSentinel} className="flex justify-center py-8" role="status" aria-live="polite">
              {loading && (
                <span className="text-sm text-muted">Loading&hellip;</span>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
