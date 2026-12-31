// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProfileSharePanel } from "@/components/app/profile/ProfileSharePanel";
import SettingsClient, { type SettingsProfile } from "@/components/app/settings/SettingsClient";
import { ImageLightbox } from "@/components/app/shared/ImageLightbox";
import { GuestHeader } from "@/components/app/shared/GuestHeader";
import { ContributionGraph } from "@/components/app/profile/ContributionGraph";
import { WorkspaceListClient } from "@/components/app/workspaces/WorkspaceListClient";
import { WorkspaceDetailClient } from "@/components/app/workspaces/WorkspaceDetailClient";
import { buildWorkspaceReport } from "@/lib/workspace-report";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ refresh: vi.fn() }) }));

const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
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
  expect(container.textContent).toContain("Settings saved.");
});

it("reports failed settings writes and unlocks the form", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  const profile = { username: "sam", bio: "Hello", is_public: true } as SettingsProfile;
  act(() => root.render(<SettingsClient initialProfile={profile} />));
  const fields = [...container.querySelectorAll("form input, form textarea, form button[type=submit]")];
  expect(fields.length).toBeGreaterThan(0);
  await act(async () => {
    container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(container.querySelector('[role="alert"]')).toBeTruthy();
  expect(fields.every(field => !field.matches(":disabled"))).toBe(true);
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

it("renders a stable guest header and keeps client-only forms inert before hydration", () => {
  const markup = renderToStaticMarkup(<GuestHeader />);
  vi.stubGlobal("localStorage", { getItem: () => "returning" });
  expect(renderToStaticMarkup(<GuestHeader />)).toBe(markup);
  const html = new DOMParser().parseFromString(renderToStaticMarkup(<WorkspaceListClient />), "text/html");
  expect(html.querySelector("form input[required]")).toBeTruthy();
  expect(html.querySelector("form :is(input,button):enabled")).toBeNull();
});

it("keeps an entry point in the calendar and cycles focus inside the image dialog", () => {
  act(() => root.render(<ContributionGraph data={[]} today="2026-06-01" />));
  expect(container.querySelectorAll('svg [tabindex="0"]')).toHaveLength(1);
  act(() => root.render(<ImageLightbox images={["/1.jpg", "/2.jpg"]} initialIndex={0} onClose={() => {}} />));
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(dialog.getAttribute("aria-label")).toBeTruthy();
  const buttons = [...dialog.querySelectorAll("button")];
  expect(buttons.length).toBeGreaterThan(1);
  for (const button of buttons) expect(button.getAttribute("aria-label") || button.textContent).toBeTruthy();
  const tab = (shiftKey: boolean) => document.dispatchEvent(new KeyboardEvent("keydown", {
    key: "Tab", shiftKey, cancelable: true, bubbles: true,
  }));
  expect(document.activeElement).toBe(buttons[0]);
  tab(true);
  expect(document.activeElement).toBe(buttons.at(-1));
  tab(false);
  expect(document.activeElement).toBe(buttons[0]);
});

it("agrees on source freshness across the roster and the keyboard-accessible weekly report", async () => {
  const now = new Date("2026-11-06T09:00:00Z");
  vi.setSystemTime(now);
  const workspace = { id: "team", name: "Team" };
  const members = [{ user_id: "u", role: "owner", joined_at: "2026-11-01", removed_at: null }];
  const sources = ["2026-11-06", "2026-11-02", null].map((latest_usage_date, index) => ({
    id: String(index), name: "Laptop", user_id: "u", start_date: "2026-11-02",
    first_sync_at: now.toISOString(), last_received_at: now.toISOString(), revoked_at: null, latest_usage_date,
  }));
  const detail = { workspace, members, sources, role: "member", invites: [] };
  const report = buildWorkspaceReport({ ...detail, days: [{
    source_id: "0", user_id: "u", date: "2026-11-06", agents: [{
      agent: "codex", models: [], cost_usd: 0, total_tokens: 0, input_tokens: 0, output_tokens: 0,
      reasoning_output_tokens: 0, cache_read_tokens: 0, cache_creation_tokens: 0, model_breakdown: [],
    }],
  }] }, null, now);
  expect(report.coverage.stale_sources).toBe(2);
  vi.stubGlobal("fetch", async (url: string) => Response.json(url.endsWith("/report") ? report : detail));
  await act(async () => root.render(<WorkspaceDetailClient workspaceId={workspace.id} />));
  const states = [...container.querySelectorAll("li p")].map(p => p.textContent).filter(t => t.startsWith("Laptop"));
  expect(new Set(states).size).toBe(sources.length);
  const region = container.querySelector("table")?.closest<HTMLElement>('[role="region"]');
  expect(region?.tabIndex).toBe(0);
  expect(region?.getAttribute("aria-label") || region?.getAttribute("aria-labelledby")).toBeTruthy();
});
