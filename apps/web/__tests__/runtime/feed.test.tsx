// @vitest-environment jsdom
import { act } from "react";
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
