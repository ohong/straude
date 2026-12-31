import { afterEach, expect, it, vi } from "vitest";
import { COOKIE_CONSENT_COOKIE, COOKIE_CONSENT_EVENT, serializeCookieConsent } from "@/lib/cookie-consent";
import { captureServerActivationEvent, identifyServerActivationUser } from "@/lib/analytics/server";

afterEach(() => {
  vi.doUnmock("posthog-js");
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
  const sdk = {
    init: vi.fn(), capture: vi.fn(), has_opted_out_capturing: () => false,
    opt_out_capturing: vi.fn(), reset: vi.fn(), opt_in_capturing: vi.fn(),
  };
  const consent = (choice: "essential" | "all") => {
    document.cookie = COOKIE_CONSENT_COOKIE + "=" + serializeCookieConsent(choice);
    window.dispatchEvent(new Event(COOKIE_CONSENT_EVENT));
  };
  vi.doMock("posthog-js", () => ({ default: sdk }));
  const { captureConsentedPostHogEvent: capture } = await import("@/lib/analytics/client");
  await capture("view");
  expect(sdk.capture).not.toHaveBeenCalled();
  // Consent can change while the browser is loading the SDK.
  consent("all");
  const deferred = capture("view");
  consent("essential");
  await deferred;
  expect(sdk.init).not.toHaveBeenCalled();
  consent("all");
  await capture("view");
  expect(sdk.capture).toHaveBeenCalledTimes(1);
  const policy = sdk.init.mock.calls[0][1];
  expect(policy.opt_out_persistence_by_default).toBe(true);
  expect(policy.before_send({})).not.toBeNull();
  consent("essential");
  await capture("view");
  expect(sdk.capture).toHaveBeenCalledTimes(1);
  expect(policy.before_send({})).toBeNull();
  expect(sdk.opt_out_capturing).toHaveBeenCalledTimes(1);
  expect(sdk.reset).not.toHaveBeenCalled();
  consent("all");
  expect(sdk.init).toHaveBeenCalledTimes(1);
  expect(sdk.reset).toHaveBeenCalledTimes(1);
  expect(sdk.opt_in_capturing).toHaveBeenCalledTimes(1);
});
