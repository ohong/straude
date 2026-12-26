// @vitest-environment jsdom
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { waitForUI } from "./wait-for-ui";
import { queryKeys } from "@/lib/query/keys";
import { NotificationsList } from "@/components/app/notifications/NotificationsList";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

it.each(["Approve", "Decline"])("refreshes counts and suggestions after choosing %s", async (choice) => {
  const client = new QueryClient();
  client.setQueryData(queryKeys.appCounts(), { notification_unread_count: 1 });
  client.setQueryData(queryKeys.rightSidebar(), { suggestions: [] });
  const host = document.createElement("div");
  const root = createRoot(host);
  let decision: boolean | undefined;
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    if (init.method === "PATCH") {
      decision = JSON.parse(String(init.body)).approve;
      return Response.json({ success: true });
    }
    const pending = { id: "n", type: "follow_request", follow_request_id: "request" };
    return Response.json({ notifications: decision === undefined ? [pending] : [], unread_count: 0 });
  });
  try {
    root.render(createElement(QueryClientProvider, { client }, createElement(NotificationsList)));
    await waitForUI(() => expect(host.textContent).toContain(choice));
    [...host.querySelectorAll("button")].find(button => button.textContent === choice)!.click();
    await waitForUI(() => expect(host.textContent).toContain("No notifications yet"));
    expect(decision).toBe(choice === "Approve");
    expect(client.getQueryState(queryKeys.appCounts())?.isInvalidated).toBe(true);
    expect(client.getQueryState(queryKeys.rightSidebar())?.isInvalidated).toBe(true);
  } finally {
    root.unmount();
    client.clear();
    vi.unstubAllGlobals();
  }
});

it("retries the same offset and updates a closed dropdown only after a successful read", async () => {
  let intersect = () => {};
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
      intersect = () => callback([{ isIntersecting: true }]);
    }
    observe() {}
    disconnect() {}
  });
  const offsets: number[] = [];
  let read = false;
  let failWrite = true;
  const page = (offset: number) => ({
    notifications: Array.from({ length: offset ? 1 : 20 }, (_, i) => ({
      id: String(offset + i), type: "follow", actor: { username: "actor" + (offset + i) },
      created_at: "2026-12-20T12:00:00Z", read,
    })),
    unread_count: read ? 0 : 21,
  });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (init.method === "PATCH") {
      if (failWrite) return new Response(null, { status: 500 });
      read = true;
      return Response.json({ success: true });
    }
    const offset = Number(new URL(url, window.location.href).searchParams.get("offset"));
    offsets.push(offset);
    if (read || offsets.length === 2) throw new Error("Offline");
    return Response.json(page(offset));
  });
  const client = new QueryClient();
  client.setQueryData(queryKeys.notifications(), page(0));
  const host = document.createElement("div");
  const root = createRoot(host);
  const button = (label: string) =>
    [...host.querySelectorAll("button")].find((node) => node.textContent === label)!;
  try {
    root.render(createElement(QueryClientProvider, { client }, createElement(NotificationsList)));
    await waitForUI(() => expect(host.querySelectorAll("a")).toHaveLength(20));
    intersect();
    await waitForUI(() => expect(button("Retry")).toBeDefined());
    expect(host.querySelectorAll("a")).toHaveLength(20);
    button("Retry").click();
    await waitForUI(() => expect(host.querySelectorAll("a")).toHaveLength(21));
    expect(offsets).toEqual([0, 20, 20]);
    button("Mark all read").click();
    await waitForUI(() => expect(host.textContent).toContain("Could not mark"));
    expect(client.getQueryData(queryKeys.notifications())).toEqual(page(0));
    failWrite = false;
    button("Mark all read").click();
    await waitForUI(() => expect(button("Mark all read")).toBeUndefined());
    expect(client.getQueryData(queryKeys.notifications({ type: null, limit: 20 }))).toEqual({
      pages: [page(0), page(20)], pageParams: [0, 20],
    });
    expect(client.getQueryData(queryKeys.notifications())).toEqual(page(0));
  } finally {
    root.unmount();
    client.clear();
    vi.unstubAllGlobals();
  }
});
