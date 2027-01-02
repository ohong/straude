// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PostEditor } from "@/components/app/post/PostEditor";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("posthog-js/react", () => ({ usePostHog: () => ({ capture: vi.fn() }) }));

const post = {
  id: "post", user_id: "author", daily_usage_id: "usage",
  title: "$12.00", description: null, images: ["/image.png"],
  created_at: "2026-12-01", updated_at: "2026-12-01",
};
const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;

function button(label: string) {
  return [...container.querySelectorAll("button")].find((el) => el.textContent?.trim() === label)!;
}

function type(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!;
  setter.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("localStorage", window.sessionStorage);
  root = createRoot(container);
  act(() => root.render(<PostEditor post={post} autoEdit />));
});

afterEach(() => {
  act(() => root.unmount());
  localStorage.clear();
  vi.unstubAllGlobals();
});

it("leaves the title under sync control when only the description changes", async () => {
  const request = vi.fn().mockResolvedValue(new Response());
  vi.stubGlobal("fetch", request);
  act(() => type(container.querySelector("textarea")!, "Notes"));
  await act(async () => button("Save changes").click());
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ description: "Notes", images: post.images });
});

it("waits for the caption and keeps newer typing", async () => {
  let finish!: (response: Response) => void;
  vi.stubGlobal("fetch", () => new Promise<Response>((resolve) => { finish = resolve; }));
  act(() => button("Generate caption").click());
  expect(button("Save changes").disabled).toBe(true);
  const title = container.querySelector<HTMLInputElement>('[aria-label="Post title"]')!;
  act(() => type(title, "My edit"));
  await act(async () => finish(Response.json({ title: "Suggested", description: "Notes" })));
  expect(title.value).toBe("My edit");
  expect(container.querySelector("textarea")!.value).toBe("Notes");
  expect(button("Save changes").disabled).toBe(false);
});

it("recovers from a rejected save and clears the draft on confirmed discard", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Offline")));
  vi.stubGlobal("confirm", () => true);
  act(() => type(container.querySelector("textarea")!, "Draft"));
  localStorage.setItem("straude_draft_post", JSON.stringify({ description: "Draft" }));
  await act(async () => button("Save changes").click());
  expect(button("Save changes").disabled).toBe(false);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Could not save changes");
  act(() => button("Cancel").click());
  act(() => button("Edit post").click());
  expect(container.querySelector("textarea")!.value).toBe("");
  expect(localStorage.getItem("straude_draft_post")).toBeNull();
});

it("includes an upload that finishes after the user starts editing", async () => {
  let finish!: (response: Response) => void;
  const upload = new Promise<Response>((resolve) => { finish = resolve; });
  const request = vi.fn().mockReturnValueOnce(upload).mockResolvedValue(new Response());
  vi.stubGlobal("fetch", request);
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, "files", { value: [new File(["image"], "shot.png", { type: "image/png" })] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(button("Save changes").disabled).toBe(true);
  await act(async () => finish(Response.json({ url: "/shot.png" })));
  await act(async () => button("Save changes").click());
  expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({
    description: null, images: ["/image.png", "/shot.png"],
  });
});

it("keeps the delete dialog open until the post is gone", async () => {
  let finish!: (response: Response) => void;
  vi.stubGlobal("fetch", () => new Promise<Response>((resolve) => { finish = resolve; }));
  const inDialog = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')]
    .find((el) => el.textContent === label)!;
  act(() => button("Cancel").click());
  await act(async () => button("Delete").click());
  act(() => inDialog("Delete post").click());
  expect(inDialog("Cancel").disabled).toBe(true);
  await act(async () => finish(new Response(null, { status: 500 })));
  expect(inDialog("Cancel").disabled).toBe(false);
  expect(document.querySelector('[role="alertdialog"] [role="alert"]')?.textContent).toContain("Could not delete post");
});
