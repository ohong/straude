// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { CommentThread } from "@/components/app/post/CommentThread";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("posthog-js/react", () => ({ usePostHog: () => ({ capture: vi.fn() }) }));

it("retries the next page and attaches later replies without duplicating earlier comments", async () => {
  const comment = {
    id: "root", user_id: "author", post_id: "post", parent_comment_id: null,
    content: "First", created_at: "2026-01-01", updated_at: "2026-01-01",
  };
  const reply = { ...comment, id: "reply", parent_comment_id: "root", content: "Reply" };
  const request = vi.fn().mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValueOnce(Response.json({ comments: [comment, reply] }));
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    act(() => root.render(
      <CommentThread postId="post" initialComments={[comment]} initialCursor="later" userId={null} />
    ));
    const more = [...container.querySelectorAll("button")].find((button) => button.textContent === "Load more comments")!;
    await act(async () => more.click());
    expect(container.querySelector('[role="alert"]')).toBeTruthy();
    await act(async () => more.click());
    expect(request).toHaveBeenLastCalledWith("/api/posts/post/comments?cursor=later");
    expect(container.querySelectorAll("article")).toHaveLength(2);
    expect(container.querySelectorAll("article article")).toHaveLength(1);
    expect(container.textContent).not.toContain("Load more comments");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("shows one comment when the last page arrives before the submission response", async () => {
  const comment = {
    id: "saved", user_id: "me", post_id: "post", parent_comment_id: null,
    content: "Hello", created_at: "2026-01-01", updated_at: "2026-01-01",
  };
  let finish!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn()
    .mockReturnValueOnce(new Promise<Response>((resolve) => { finish = resolve; }))
    .mockResolvedValueOnce(Response.json({ comments: [comment] })));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    act(() => root.render(
      <CommentThread postId="post" initialComments={[]} initialCursor="later" userId="me" />
    ));
    const input = container.querySelector("#new-comment-input")!;
    act(() => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, comment.content);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const button = (label: string) => [...container.querySelectorAll("button")].find(b => b.textContent === label)!;
    act(() => button("Post").click());
    expect(container.querySelectorAll("article")).toHaveLength(1);
    await act(async () => button("Load more comments").click());
    await act(async () => finish(Response.json(comment)));
    expect(container.querySelectorAll("article")).toHaveLength(1);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
