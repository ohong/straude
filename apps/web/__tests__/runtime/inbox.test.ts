// @vitest-environment jsdom
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { MessagesInbox } from "@/components/app/messages/MessagesInbox";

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
    await vi.waitFor(() => expect(host.textContent).toContain("Could not mark messages read"));
    expect(receipts).toEqual([id]);
    expect(host.querySelector("aside button")?.getAttribute("aria-pressed")).toBe("true");
    expect(host.textContent).toContain("Alice only");
    host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click();
    await vi.waitFor(() => expect(receipts).toEqual([id, id]));
    const field = host.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Hello");
    field.dispatchEvent(new Event("input", { bubbles: true }));
    host.querySelectorAll("aside button")[1].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await vi.waitFor(() => expect(window.location.search).toBe("?with=bob"));
    await vi.waitFor(() => expect(host.textContent).not.toContain("Alice only"));
    expect(host.querySelector("textarea")).toBeNull();
    host.querySelectorAll("aside button")[0].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await vi.waitFor(() => expect(host.textContent).toContain(name ? "Message @alice" : "Message Straude user"));
    expect(host.textContent).not.toContain(id);
    expect(host.textContent).toContain("Alice only");
    expect(host.querySelector("textarea")?.value).toBe("Hello");
    const send = host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    await vi.waitFor(() => expect(send.disabled).toBe(false));
    send.click();
    await vi.waitFor(() => expect(replies).toEqual([{ recipientUsername: id, content: "Hello" }]));
  } finally {
    root.unmount();
    client.clear();
    host.remove();
    vi.unstubAllGlobals();
  }
});
