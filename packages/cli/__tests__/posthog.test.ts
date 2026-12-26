import { describe, expect, it, vi } from "vitest";
import type { PostHog } from "posthog-node";
import { createLazyPostHog } from "../src/lib/posthog.js";

function createFakeClient() {
  const calls: string[] = [];
  const client = {
    capture: vi.fn((payload: unknown) => {
      calls.push(`capture:${JSON.stringify(payload)}`);
    }),
    captureException: vi.fn((_err: unknown, distinctId?: string) => {
      calls.push(`captureException:${distinctId ?? ""}`);
    }),
    alias: vi.fn(() => {
      calls.push("alias");
    }),
    identify: vi.fn(() => {
      calls.push("identify");
    }),
    _shutdown: vi.fn(async (timeoutMs?: number) => {
      calls.push(`_shutdown:${timeoutMs ?? ""}`);
    }),
    shutdown: vi.fn(async (timeoutMs?: number) => {
      calls.push(`shutdown:${timeoutMs ?? ""}`);
    }),
  };
  return { client: client as unknown as PostHog, mock: client, calls };
}

describe("createLazyPostHog", () => {
  it("loads the client, delivers capture, and flushes when _shutdown runs on the same tick", async () => {
    const { client, mock, calls } = createFakeClient();
    const loadClient = vi.fn(async () => {
      // Simulate async dynamic import("posthog-node")
      await Promise.resolve();
      return client;
    });

    const lazy = createLazyPostHog("phc_test", "https://us.i.posthog.com", loadClient);

    lazy.capture({ distinctId: "u1", event: "cli_first_run" });
    await lazy._shutdown(300);

    expect(loadClient).toHaveBeenCalledTimes(1);
    expect(mock.capture).toHaveBeenCalledWith({ distinctId: "u1", event: "cli_first_run" });
    expect(mock._shutdown).toHaveBeenCalledWith(300);
    expect(calls).toEqual([
      'capture:{"distinctId":"u1","event":"cli_first_run"}',
      "_shutdown:300",
    ]);
  });

  it("delivers queued captureException before shutdown on the same tick", async () => {
    const { client, mock, calls } = createFakeClient();
    const loadClient = vi.fn(async () => client);

    const lazy = createLazyPostHog("phc_test", "https://us.i.posthog.com", loadClient);
    const err = new Error("boom");

    lazy.captureException(err, "u2", { stage: "command" });
    await lazy.shutdown(250);

    expect(loadClient).toHaveBeenCalledTimes(1);
    expect(mock.captureException).toHaveBeenCalledWith(err, "u2", { stage: "command" });
    expect(mock.shutdown).toHaveBeenCalledWith(250);
    expect(calls).toEqual(["captureException:u2", "shutdown:250"]);
  });

  it("does not load posthog-node when _shutdown or shutdown runs without prior events", async () => {
    const loadClient = vi.fn(async () => {
      throw new Error("should not load posthog-node");
    });

    const lazy = createLazyPostHog("phc_test", "https://us.i.posthog.com", loadClient);

    await lazy._shutdown(300);
    await lazy.shutdown(300);

    expect(loadClient).not.toHaveBeenCalled();
  });

  it("swallows client load failures without throwing during shutdown", async () => {
    const loadClient = vi.fn(async () => {
      throw new Error("import failed");
    });

    const lazy = createLazyPostHog("phc_test", "https://us.i.posthog.com", loadClient);

    lazy.capture({ distinctId: "u3", event: "cli_first_run" });
    await expect(lazy._shutdown(300)).resolves.toBeUndefined();
    expect(loadClient).toHaveBeenCalledTimes(1);
  });
});
