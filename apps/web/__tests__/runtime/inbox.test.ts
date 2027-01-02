// @vitest-environment jsdom
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { waitForUI } from "./wait-for-ui";
import { MessagesInbox } from "@/components/app/messages/MessagesInbox";
import { queryKeys } from "@/lib/query/keys";

it.each([null, "alice"])("keeps UUID links, receipts and replies in one thread for username %s", async (name) => {
  const id = "00000000-0000-4000-8000-000000000001";
  const created = "2026-12-21T12:00:00Z";
  const threads = ["alice", "bob"].map((username) => ({
    counterpart_id: username === "alice" ? id : username, counterpart_username: username === "alice" ? name : username,
    counterpart_avatar_url: null, counterpart_display_name: null,
    last_message_id: username, last_message_content: "Preview",
    last_message_created_at: created, last_message_sender_id: username,
    last_message_is_from_me: false, last_message_has_attachment: false, unread_count: 1,
  }));
  const receipts: string[] = [];
  const replies: unknown[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    if (init.method === "PATCH") {
      receipts.push(JSON.parse(String(init.body)).with);
      return receipts.length === 1 ? Response.json({ error: "Offline" }, { status: 500 }) : Response.json({});
    }
    if (init.method === "POST") {
      const reply = JSON.parse(String(init.body));
      replies.push(reply);
      return Response.json({ id: "m2", sender_id: "me", recipient_id: id, content: reply.content,
        attachments: [], created_at: created, read_at: null });
    }
    return new Promise(() => {});
  });
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const client = new QueryClient();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    root.render(createElement(QueryClientProvider, { client }, createElement(MessagesInbox, {
      initialUsername: id,
      initialThreads: { threads, unread_count: 2 },
      initialConversation: {
        counterpart: { id, username: name, display_name: null, avatar_url: null },
        current_user_id: "me",
        messages: [{
          id: "m1", sender_id: id, recipient_id: "me", content: "Alice only",
          attachments: [], read_at: null, created_at: created,
        }],
      },
    })));
    await waitForUI(() => expect(host.textContent).toContain("Could not mark messages read"));
    expect(receipts).toEqual([id]);
    expect(host.querySelector("aside button")?.getAttribute("aria-pressed")).toBe("true");
    expect(host.textContent).toContain("Alice only");
    host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click();
    await waitForUI(() => expect(receipts).toEqual([id, id]));
    const field = host.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Hello");
    field.dispatchEvent(new Event("input", { bubbles: true }));
    host.querySelectorAll("aside button")[1].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await waitForUI(() => expect(window.location.search).toBe("?with=bob"));
    await waitForUI(() => expect(host.textContent).not.toContain("Alice only"));
    expect(host.querySelector("textarea")).toBeNull();
    host.querySelectorAll("aside button")[0].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await waitForUI(() => expect(host.textContent).toContain(name ? "Message @alice" : "Message Straude user"));
    expect(host.textContent).not.toContain(id);
    expect(host.textContent).toContain("Alice only");
    expect(host.querySelector("textarea")?.value).toBe("Hello");
    const send = host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    await waitForUI(() => expect(send.disabled).toBe(false));
    send.click();
    await waitForUI(() => expect(replies).toEqual([{ recipientUsername: id, content: "Hello" }]));
  } finally {
    root.unmount();
    client.clear();
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("refreshes on return without dropping history, a draft or a pending reply", async () => {
  const counterpart = { id: "alice", username: "alice", display_name: null, avatar_url: null };
  const message = (id: string) => ({
    id, sender_id: "alice", recipient_id: "me", content: id, attachments: [],
    created_at: "2026-12-21T12:00:00Z", read_at: "2026-12-21T12:01:00Z",
  });
  const conversation = { counterpart, current_user_id: "me", has_more: true };
  const started = Promise.withResolvers<void>();
  const receipts: string[] = [];
  let latest = "First return";
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (init.method === "PATCH") {
      receipts.push(JSON.parse(String(init.body)).with);
      return Response.json({});
    }
    if (init.method === "POST") {
      started.resolve();
      return new Promise(() => {});
    }
    if (url.endsWith("/threads")) return Response.json({ threads: [{
      counterpart_id: "alice", counterpart_username: "alice", last_message_content: latest,
      last_message_created_at: "2026-12-21T12:00:00Z", unread_count: 0,
    }] });
    if (url.includes("before=")) {
      return Response.json({ ...conversation, messages: [message("First return"), message("Between pages")] });
    }
    const first = latest === "First return" ? "Overlap" : "New page";
    return Response.json({ ...conversation, messages: [message(first), { ...message(latest), read_at: null }] });
  });
  const scroll = vi.fn();
  HTMLElement.prototype.scrollIntoView = scroll;
  const client = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    root.render(createElement(QueryClientProvider, { client }, createElement(MessagesInbox, {
      initialUsername: "alice",
      initialThreads: { threads: [], unread_count: 0 },
      initialConversation: { ...conversation, messages: [message("Older message"), message("Overlap")] },
    })));
    await waitForUI(() => expect(host.querySelector("textarea")).toBeTruthy());
    const field = host.querySelector("textarea")!;
    function type(value: string) {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
    const history = host.querySelector<HTMLElement>("section .overflow-y-auto")!;
    Object.defineProperty(history, "scrollHeight", { value: 1000 });
    function scrollUp() {
      history.scrollTop = 120;
      history.dispatchEvent(new Event("scroll"));
    }
    scrollUp();
    type("Sending now");
    const send = host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    await waitForUI(() => expect(send.disabled).toBe(false));
    scroll.mockClear();
    send.click();
    await waitForUI(() => expect(host.querySelector("section")?.textContent).toContain("Sending now"));
    await waitForUI(() => expect(scroll.mock.contexts.at(-1)).toBe(history.firstElementChild!.lastElementChild));
    await started.promise;
    type("Next draft");
    scrollUp();
    scroll.mockClear();
    window.dispatchEvent(new Event("focus"));
    await waitForUI(() => expect(host.querySelector("section")?.textContent).toContain(latest));
    await waitForUI(() => expect(host.querySelector("aside")?.textContent).toContain(latest));
    latest = "Second return";
    document.dispatchEvent(new Event("visibilitychange"));
    await waitForUI(() => expect(host.querySelector("section")?.textContent).toContain(latest));
    expect(host.textContent).toContain("Older message");
    expect(host.textContent).toContain("Between pages");
    expect(host.textContent).toContain("Sending now");
    expect(host.querySelector("textarea")?.value).toBe("Next draft");
    expect(scroll).not.toHaveBeenCalled();
    expect(receipts).toEqual([]);
    history.scrollTop = 1000;
    history.dispatchEvent(new Event("scroll"));
    await waitForUI(() => expect(receipts).toEqual(["alice"]));
  } finally {
    root.unmount();
    client.clear();
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("keeps a message unread when it arrives while earlier ones are being marked", async () => {
  const message = (id: string, minute: number) => ({
    id, sender_id: "alice", recipient_id: "me", content: id, attachments: [],
    created_at: `2026-12-21T12:0${minute}:00Z`, read_at: null,
  });
  const conversation = {
    counterpart: { id: "alice", username: "alice", display_name: null, avatar_url: null },
    current_user_id: "me",
  };
  const thread = (id: string, unread_count: number) => ({
    threads: [{
      counterpart_id: "alice", counterpart_username: "alice", last_message_id: id, last_message_content: id,
      last_message_created_at: "2026-12-21T12:00:00Z", unread_count,
    }],
    unread_count,
  });
  const receipts: unknown[] = [];
  const firstReceipt = Promise.withResolvers<Response>();
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (init.method === "PATCH") {
      receipts.push(JSON.parse(String(init.body)).through);
      return receipts.length === 1 ? firstReceipt.promise : Response.json({});
    }
    // The second message reaches the thread list first, then the open conversation.
    if (url.endsWith("/threads")) return Response.json(thread("Second", 1));
    return Response.json({ ...conversation, messages: [
      { ...message("First", 1), read_at: "2026-12-21T12:03:00Z" }, message("Second", 2),
    ] });
  });
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const client = new QueryClient();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    root.render(createElement(QueryClientProvider, { client }, createElement(MessagesInbox, {
      initialUsername: "alice",
      initialThreads: thread("First", 1) as never,
      initialConversation: { ...conversation, messages: [message("First", 1)] },
    })));
    await waitForUI(() => expect(receipts).toEqual(["2026-12-21T12:01:00Z"]));
    firstReceipt.resolve(Response.json({}));
    await waitForUI(() => expect(host.querySelector("section")?.textContent).toContain("Second"));
    await waitForUI(() => expect(receipts).toEqual(["2026-12-21T12:01:00Z", "2026-12-21T12:02:00Z"]));
  } finally {
    root.unmount();
    client.clear();
    host.remove();
    vi.unstubAllGlobals();
  }
});

async function phoneInbox(run: (host: HTMLElement, scroll: ReturnType<typeof vi.fn>, refresh: () => void) => Promise<void>) {
  vi.stubGlobal("innerWidth", 390);
  const created = "2026-12-21T12:00:00Z";
  let latest = "Original";
  const threads = () => [{
    counterpart_id: "alice", counterpart_username: "alice", counterpart_avatar_url: null, counterpart_display_name: null,
    last_message_id: latest, last_message_content: latest, last_message_created_at: created,
    last_message_sender_id: "alice", last_message_is_from_me: false, last_message_has_attachment: false, unread_count: 0,
  }];
  vi.stubGlobal("fetch", async (url: string) => url.endsWith("/threads")
    ? Response.json({ threads: threads(), unread_count: 0 })
    : Response.json({
        counterpart: { id: "alice", username: "alice", display_name: null, avatar_url: null },
        current_user_id: "me",
        messages: [{ id: latest, content: latest, sender_id: "alice", recipient_id: "me",
          attachments: [], created_at: created, read_at: created }],
      }));
  const scroll = vi.fn();
  HTMLElement.prototype.scrollIntoView = scroll;
  const client = new QueryClient();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    root.render(createElement(QueryClientProvider, { client }, createElement(MessagesInbox, {
      initialUsername: null, initialThreads: { threads: threads(), unread_count: 0 },
    })));
    await waitForUI(() => expect(host.querySelector("aside button")).toBeTruthy());
    // An idle client can also mean React hasn't installed the focus listener or started prefetching yet.
    await waitForUI(() => expect(client.getQueryData(queryKeys.messageConversation("alice"))).toMatchObject({
      messages: [{ id: "Original" }],
    }));
    await waitForUI(() => expect(client.isFetching()).toBe(0));
    await run(host, scroll, () => {
      latest = "Updated";
      window.dispatchEvent(new Event("focus"));
    });
  } finally {
    root.unmount();
    client.clear();
    host.remove();
    vi.unstubAllGlobals();
  }
}

it("opens prefetched history at the refreshed preview", () => phoneInbox(async (host, _, refresh) => {
  refresh();
  await waitForUI(() => expect(host.querySelector("aside")?.textContent).toContain("Updated"));
  host.querySelector<HTMLButtonElement>("aside button")!.click();
  await waitForUI(() => expect(host.querySelector("section")?.textContent).toContain("Updated"));
}));

it("scrolls to the latest message when reopening the same thread on a phone", () => phoneInbox(async (host, scroll) => {
  host.querySelector<HTMLButtonElement>("aside button")!.click();
  await waitForUI(() => expect(scroll).toHaveBeenCalled());
  const history = host.querySelector<HTMLElement>("section .overflow-y-auto")!;
  Object.defineProperty(history, "scrollHeight", { value: 1000 });
  history.dispatchEvent(new Event("scroll"));
  host.querySelector<HTMLButtonElement>('[data-testid="messages-back-button"]')!.click();
  await waitForUI(() => expect(host.querySelector("textarea")).toBeNull());
  scroll.mockClear();
  host.querySelector<HTMLButtonElement>("aside button")!.click();
  await waitForUI(() => expect(scroll).toHaveBeenCalled());
}));
