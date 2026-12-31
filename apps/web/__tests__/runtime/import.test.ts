// @vitest-environment jsdom
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { waitForUI } from "./wait-for-ui";
import ImportPage from "@/app/(app)/settings/import/page";

vi.mock("posthog-js/react", () => ({ usePostHog: () => ({ capture: vi.fn() }) }));

it("keeps committed posts visible and names only failed days for retry", async () => {
  const dates = ["2026-12-10", "2026-12-11", "2026-12-12"];
  const results = dates.slice(0, 2).map((date) => ({ date, post_url: `/post/${date}` }));
  const send = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(Response.json({
    errors: ["Write failed"], results,
  }, { status: 500 }));
  vi.stubGlobal("fetch", send);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    root.render(createElement(ImportPage));
    await waitForUI(() => expect(host.querySelector("textarea")).toBeTruthy());
    const input = host.querySelector("textarea")!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    setValue.call(input, JSON.stringify({ daily: dates.map(period => ({
      period, totalCost: 12.5, modelsUsed: ["test-model"],
    })) }));
    input.dispatchEvent(new Event("input", { bubbles: true }));
    const submit = host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    await waitForUI(() => expect(submit.disabled).toBe(false));
    submit.click();
    await waitForUI(() => expect(host.querySelector('[role="alert"]')).toBeTruthy());
    expect(submit.disabled).toBe(false);
    const { entries } = JSON.parse(send.mock.calls[0][1].body);
    expect(entries).toMatchObject(dates.map(date => ({
      date, data: { date, costUSD: 12.5, models: ["test-model"] },
    })));
    submit.click();
    await waitForUI(() => expect(host.querySelectorAll("a")).toHaveLength(2));
    expect([...host.querySelectorAll("a")].map((a) => a.pathname)).toEqual(results.map((r) => r.post_url));
    const failure = host.querySelector('[role="alert"]')!.textContent;
    expect(failure).toContain(dates[2]);
    expect(failure).not.toContain(dates[0]);
    expect(failure).not.toContain(dates[1]);
  } finally {
    root.unmount();
    host.remove();
    vi.unstubAllGlobals();
  }
});
