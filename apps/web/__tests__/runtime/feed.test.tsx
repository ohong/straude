// @vitest-environment jsdom
import { act } from "react";
import { ActivityCard } from "@/components/app/feed/ActivityCard";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { FeedList } from "@/components/app/feed/FeedList";
import type { Post } from "@/types";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));

it("waits for enough feed cards before restoring and saving a deep scroll position", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("IntersectionObserver", class {
    observe() {}
    disconnect() {}
  });
  const main = document.createElement("main");
  document.body.append(main);
  const root = createRoot(main);
  const key = "straude_feed_scroll_following";
  sessionStorage.setItem(key, "600");
  Object.defineProperty(main, "clientHeight", { value: 400 });
  Object.defineProperty(main, "scrollHeight", { get: () => main.textContent?.includes("Second session") ? 1200 : 800 });
  const post: Post = {
    id: "first", user_id: "author", user: { username: "sam", is_public: false } as Post["user"],
    daily_usage_id: "usage", description: null, updated_at: "2026-12-20T12:00:00Z",
    title: "First session", created_at: "2026-12-20T12:00:00Z", images: [],
  };
  let finish!: (response: Response) => void;
  vi.stubGlobal("fetch", (url: string | URL) => String(url).includes("cursor=next")
    ? new Promise<Response>((resolve) => { finish = resolve; })
    : Promise.resolve(Response.json({ posts: [post], next_cursor: "next" })));
  const originalUrl = location.href;
  try {
    await act(async () => root.render(
      <FeedList initialPosts={[]} userId="viewer" />
    ));
    act(() => main.querySelector<HTMLButtonElement>("button[aria-expanded]")!.click());
    await act(async () => {
      [...main.querySelectorAll("button")].find(button => button.textContent === "Following")!.click();
    });
    await act(async () => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
    expect(main.textContent).toContain("First session");
    expect(main.textContent).not.toContain("Share");
    expect(main.scrollTop).toBe(0);
    main.dispatchEvent(new Event("scroll"));
    expect(sessionStorage.getItem(key)).toBe("600");
    await act(async () => finish(Response.json({ posts: [{
      ...post, id: "second", title: "Second session", user: { ...post.user, is_public: true },
    }] })));
    expect(main.textContent).toContain("Share");
    expect(main.scrollTop).toBe(600);
    main.scrollTop = 500;
    main.dispatchEvent(new Event("scroll"));
    expect(sessionStorage.getItem(key)).toBe("500");
  } finally {
    act(() => root.unmount());
    main.remove();
    history.replaceState(null, "", originalUrl);
    sessionStorage.removeItem(key);
    vi.unstubAllGlobals();
  }
});

it("recovers from a failed first read and refreshes pending posts even outside the personal tab", async () => {
  const main = document.createElement("main");
  document.body.append(main);
  const root = createRoot(main);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async () => Response.json({
    posts: [], pending_posts: [{ id: "pending", created_at: "2026-01-02" }],
  }));
  try {
    await act(async () => root.render(<FeedList initialPosts={null} userId="viewer" />));
    const retry = main.querySelector<HTMLButtonElement>('[role="alert"] button');
    expect(retry).toBeTruthy();
    await act(async () => retry!.click());
    await act(async () => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
    expect(main.querySelector('[role="alert"]')).toBeNull();
    expect(main.querySelector('a[href*="/post/pending"]')).toBeTruthy();
  } finally {
    act(() => root.unmount());
    main.remove();
    vi.unstubAllGlobals();
  }
});

it("renders session time, mentions, models and price from the same activity", async () => {
  const now = new Date(2026, 8, 5, 17, 30);
  vi.setSystemTime(now);
  const created_at = new Date(now.getTime() - 15 * 60_000).toISOString();
  const models = ["CLAUDE-HAIKU-5-1", "claude-sonnet-5-2", "gpt-5.3-codex", " o3-mini "];
  const host = document.createElement("div");
  const root = createRoot(host);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const card = async (date: string, cost: number, breakdown: boolean) => {
    const post: Post = {
      id: "entry", user_id: "user", daily_usage_id: "day", title: "Demo", description: "Thanks @alex!",
      user: { username: "sam" } as Post["user"], created_at, updated_at: created_at, images: [],
      daily_usage: {
        id: "day", user_id: "user", created_at, updated_at: created_at, session_count: 1,
        cache_creation_tokens: 0, cache_read_tokens: 0, reasoning_output_tokens: 0,
        date, models, cost_usd: cost, is_verified: true, total_tokens: 100, input_tokens: 80, output_tokens: 20,
        model_breakdown: breakdown ? models.map(model => ({ model, cost_usd: cost / models.length })) : null,
      },
    };
    await act(async () => {
      root.render(<ActivityCard post={post} userId={null} />);
      await import("react-markdown");
    });
    return host;
  };
  try {
    const priced = await card("2026-09-05", 1234.5, true);
    expect(priced.textContent).toContain("15m ago");
    expect(priced.textContent).toContain("$1,234.50");
    expect(priced.querySelector('a[href="/u/alex"]')?.textContent).toBe("@alex");
    const labels = [...priced.querySelectorAll("button[aria-label]")].map(b => b.getAttribute("aria-label")).join(" ");
    for (const name of ["Claude Haiku", "Claude Sonnet", "GPT-5.3-Codex", "o3"]) {
      expect(labels).toContain("25% " + name);
    }
    const backfill = await card("2026-09-03", 0, false);
    expect(backfill.textContent).toContain("2d ago");
    expect(backfill.textContent).toContain("Claude Sonnet");
    expect(backfill.textContent).not.toContain("$0.00");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it("carries the profile owner into every paginated request", async () => {
  const root = createRoot(document.createElement("div"));
  const queries: URLSearchParams[] = [];
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private notify: (entries: { isIntersecting: boolean }[]) => void) {}
    observe() { this.notify([{ isIntersecting: true }]); }
    disconnect() {}
  });
  vi.stubGlobal("fetch", async (url: URL) => {
    queries.push(url.searchParams);
    return Response.json({ posts: [] });
  });
  try {
    const post: Post = {
      id: "post", user_id: "author", daily_usage_id: "day", title: null, description: null, images: [],
      created_at: "2026-11-01", updated_at: "2026-11-01",
    };
    await act(async () => root.render(
      <FeedList initialPosts={[post]} initialNextCursor="next" userId="viewer" profileUserId="author" feedType="user" />
    ));
    expect(queries.map(q => [q.get("type"), q.get("user_id"), q.get("cursor")])).toEqual([["user", "author", "next"]]);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
