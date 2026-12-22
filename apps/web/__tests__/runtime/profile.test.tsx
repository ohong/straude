// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProfileSharePanel } from "@/components/app/profile/ProfileSharePanel";
import SettingsClient, { type SettingsProfile } from "@/components/app/settings/SettingsClient";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

it("locks profile, notification and privacy edits until the save finishes", async () => {
  const profile = { username: "sam", bio: "Hello", is_public: true } as SettingsProfile;
  let finish!: (response: Response) => void;
  vi.stubGlobal("fetch", () => new Promise<Response>((resolve) => { finish = resolve; }));
  act(() => root.render(<SettingsClient initialProfile={profile} />));
  const fields = [...container.querySelectorAll("#settings-bio, input[type=checkbox]")];
  expect(fields.length).toBeGreaterThanOrEqual(3);
  act(() => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(fields.every(field => field.matches(":disabled"))).toBe(true);
  await act(async () => finish(Response.json(profile)));
  expect(fields.every(field => !field.matches(":disabled"))).toBe(true);
  expect(container.textContent).toContain("Saved successfully.");
});

it("refreshes both the preview and download after another sync on the same day", async () => {
  const request = vi.fn().mockResolvedValue(new Response(null, { status: 500 }));
  vi.stubGlobal("fetch", request);
  const render = (version: string) => act(() => root.render(
    <ProfileSharePanel username="sam" isPublic isOwner cacheVersion={version} />
  ));
  render("2026-12-01T10:00:00+00:00");
  const before = container.querySelector("img")!.src;
  render("2026-12-01T11:00:00+00:00");
  const preview = new URL(container.querySelector("img")!.src);
  expect(preview.href).not.toBe(before);
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Download PNG"]')!.click());
  preview.searchParams.set("download", "1");
  const download = new URL(request.mock.calls[0][0], preview);
  expect(download.pathname).toBe(preview.pathname);
  expect(Object.fromEntries(download.searchParams)).toEqual(Object.fromEntries(preview.searchParams));
});
