import { afterEach, expect, it, vi } from "vitest";
import { COOKIE_CONSENT_COOKIE, COOKIE_CONSENT_EVENT, serializeCookieConsent } from "@/lib/cookie-consent";
import { captureServerActivationEvent, identifyServerActivationUser } from "@/lib/analytics/server";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("keeps capture and identification silent without affirmative server consent", async () => {
  vi.stubEnv("POSTHOG_API_KEY", "fixture");
  const send = vi.fn(async () => new Response());
  vi.stubGlobal("fetch", send);
  for (const analyticsConsent of [undefined, false, true]) {
    const input = { analyticsConsent, distinctId: "person" };
    await captureServerActivationEvent({ ...input, event: "signup_started" });
    await identifyServerActivationUser({ ...input, anonymousDistinctId: "guest" });
    expect(send).toHaveBeenCalledTimes(analyticsConsent ? 2 : 0);
  }
});

it("withdraws persistence immediately and starts a fresh identity only after renewed consent", async () => {
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "fixture");
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", { cookie: "" });
  const { initializeConsentedPostHog } = await import("@/lib/analytics/client");
  const sdk = {
    init: vi.fn(), has_opted_out_capturing: () => false,
    opt_out_capturing: vi.fn(), reset: vi.fn(), opt_in_capturing: vi.fn(),
  };
  const consent = (choice: "essential" | "all") => {
    document.cookie = COOKIE_CONSENT_COOKIE + "=" + serializeCookieConsent(choice);
    window.dispatchEvent(new Event(COOKIE_CONSENT_EVENT));
  };
  const start = () => initializeConsentedPostHog(sdk as unknown as Parameters<typeof initializeConsentedPostHog>[0]);
  expect(start()).toBe(false);
  expect(sdk.init).not.toHaveBeenCalled();
  consent("all");
  expect(start()).toBe(true);
  const policy = sdk.init.mock.calls[0][1];
  expect(policy.opt_out_persistence_by_default).toBe(true);
  expect(policy.before_send({})).not.toBeNull();
  consent("essential");
  expect(policy.before_send({})).toBeNull();
  expect(sdk.opt_out_capturing).toHaveBeenCalledTimes(1);
  expect(sdk.reset).not.toHaveBeenCalled();
  consent("all");
  expect(sdk.init).toHaveBeenCalledTimes(1);
  expect(sdk.reset).toHaveBeenCalledTimes(1);
  expect(sdk.opt_in_capturing).toHaveBeenCalledTimes(1);
});
