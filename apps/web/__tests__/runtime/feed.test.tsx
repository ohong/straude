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

it("drops a page still loading when the feed changes", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let intersect!: () => void;
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
      intersect = () => callback([{ isIntersecting: true }]);
    }
    observe() {}
    disconnect() {}
  });
  const post = (title: string) => ({
    id: title, user_id: "author", user: { username: "sam", is_public: true },
    daily_usage_id: "usage", description: null, updated_at: "2026-12-20T12:00:00Z",
    title, created_at: "2026-12-20T12:00:00Z", images: [],
  }) as unknown as Post;
  const pages: string[] = [];
  let finishPage!: (response: Response) => void;
  vi.stubGlobal("fetch", (url: string | URL) => {
    if (!String(url).includes("cursor=")) {
      return Promise.resolve(Response.json({ posts: [post("Following post")], next_cursor: "following-2" }));
    }
    pages.push(new URL(String(url)).searchParams.get("cursor")!);
    return new Promise<Response>((resolve) => { finishPage = resolve; });
  });
  const main = document.createElement("main");
  document.body.append(main);
  const root = createRoot(main);
  const originalUrl = location.href;
  try {
    await act(async () => root.render(
      <FeedList initialPosts={[post("Global post")]} initialNextCursor="global-2" userId="viewer" />
    ));
    act(() => intersect());
    expect(main.textContent).toContain("Loading…");
    const finishGlobal = finishPage;
    act(() => main.querySelector<HTMLButtonElement>("button[aria-expanded]")!.click());
    await act(async () => {
      [...main.querySelectorAll("button")].find(button => button.textContent === "Following")!.click();
    });
    await act(async () => finishGlobal(Response.json({ posts: [post("Late global post")], next_cursor: null })));
    expect(main.textContent).toContain("Following post");
    expect(main.textContent).not.toContain("Late global post");
    expect(main.textContent).not.toContain("Loading…");
    act(() => intersect());
    expect(pages).toEqual(["global-2", "following-2"]);
  } finally {
    act(() => root.unmount());
    main.remove();
    history.replaceState(null, "", originalUrl);
    vi.unstubAllGlobals();
  }
});
