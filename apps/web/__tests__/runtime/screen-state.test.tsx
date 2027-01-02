// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import CliVerifyPage from "@/app/cli/verify/page";
import { RecapPage } from "@/components/app/recap/RecapPage";
import { WorkspaceDetailClient } from "@/components/app/workspaces/WorkspaceDetailClient";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams("code=TEST1234&verify_secret=secret"),
}));
vi.mock("@/components/app/recap/RecapCard", () => ({ RecapCard: () => null }));
vi.mock("@/components/app/WeeklyWorkspaceReport", () => ({ default: () => null }));

const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;
const button = (label: string) => [...container.querySelectorAll("button")]
  .find((el) => el.textContent?.trim() === label)!;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

it("shows a failed recap download only on the card it was for", async () => {
  const recap = { username: "sam", is_public: true } as never;
  vi.stubGlobal("fetch", async (url: string) => url.includes("/image")
    ? new Response(null, { status: 500 })
    : Response.json(recap));
  act(() => root.render(<RecapPage initialData={recap} />));
  await act(async () => button("Download PNG").click());
  expect(container.textContent).toContain("Could not generate the recap PNG.");
  await act(async () => button("This Month").click());
  expect(button("Download PNG").disabled).toBe(false);
  expect(container.textContent).not.toContain("Could not generate the recap PNG.");
});

it("keeps authorization and audience changes from overlapping", async () => {
  let finish!: (response: Response) => void;
  vi.stubGlobal("fetch", (_url: string, init?: RequestInit) => init?.method
    ? new Promise<Response>((resolve) => { finish = resolve; })
    : Promise.resolve(Response.json({ is_public: true })));
  await act(async () => root.render(<CliVerifyPage />));
  act(() => button("Make my profile private").click());
  expect(button("Authorize CLI").disabled).toBe(true);
  await act(async () => finish(Response.json({})));
  act(() => button("Authorize CLI").click());
  expect(button("Make my profile public").disabled).toBe(true);
  await act(async () => finish(Response.json({ error: "Expired" }, { status: 400 })));
  expect(container.textContent).toContain("Expired");
  expect(button("Authorize CLI").disabled).toBe(false);
});

it("keeps a one-time invitation link when a different invitation is revoked", async () => {
  const invite = (id: string) => ({
    id, email: `${id}@example.test`, expires_at: "2027-02-01T00:00:00Z", accepted_at: null, revoked_at: null,
  });
  const detail = {
    role: "owner", workspace: { id: "workspace", name: "Team" }, members: [], sources: [],
    invites: [invite("older")],
  };
  const posts: ((response: Response) => void)[] = [];
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) => init.method === "POST"
    ? new Promise<Response>((resolve) => { posts.push(resolve); })
    : Promise.resolve(Response.json({ ...detail, invites: [invite("older"), invite("newer")] })));
  act(() => root.render(
    <WorkspaceDetailClient workspaceId="workspace" initialDetail={detail as never} initialLoadedAt={Date.parse("2027-01-01")} />
  ));
  const email = container.querySelector<HTMLInputElement>("#invite-email")!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(email, "newer@example.test");
    email.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => email.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(button("Creating…")).toBeTruthy();
  expect(button("Refresh setup status")).toBeTruthy();
  await act(async () => posts[0](Response.json({ invite: { id: "newer" }, token: "one-time" })));
  const link = () => container.querySelector<HTMLInputElement>("#invitation-link")?.value;
  expect(link()).toContain("one-time");
  const revoke = (id: string) => act(() => container.querySelector<HTMLButtonElement>(
    `[aria-label="Revoke invitation for ${id}@example.test"]`,
  )!.click());
  revoke("older");
  await act(async () => posts[1](Response.json({ ok: true })));
  expect(link()).toContain("one-time");
  revoke("newer");
  await act(async () => posts[2](Response.json({ ok: true })));
  expect(link()).toBeUndefined();
});
