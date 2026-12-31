import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

it("derives local storage and API origins from one complete stack status", async () => {
  const { localSupabaseEndpoints } = await import("@/scripts/local-supabase-status.mjs");
  for (const api of ["http://127.0.0.1:55121", "http://[::1]:56231"]) {
    const status = new Map([
      ["API_URL", api],
      ["DB_URL", "postgresql://localhost:55122/postgres"],
      ["PUBLISHABLE_KEY", "public-fixture"],
      ["SECRET_KEY", "server-fixture"],
    ]);
    expect(localSupabaseEndpoints(status)).toMatchObject({
      apiUrl: api, storageUrl: new URL("/storage/v1", api).href,
    });
    for (const key of status.keys()) {
      const incomplete = new Map(status);
      incomplete.delete(key);
      expect(() => localSupabaseEndpoints(incomplete), key).toThrow();
    }
  }
});

it.each([false, true])("serves app assets and share images in the intended origin (hosted=%s)", async (hosted) => {
  // Node 20 supports URL.canParse but lacks URL.parse.
  vi.stubGlobal("URL", Object.defineProperty(class extends URL {}, "parse", { value: undefined }));
  vi.stubEnv("VERCEL", hosted ? "1" : undefined);
  vi.stubEnv("NEXT_PUBLIC_APP_URL", hosted ? "https://example.org" : "http://localhost:3100");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:55555");
  const { default: config } = await import("@/next.config");
  const rules = await config.headers!();
  const headers = new Headers();
  for (const rule of rules) {
    for (const { key, value } of rule.headers) headers.set(key, value);
  }
  const policy = headers.get("Content-Security-Policy")!.split(";").map(s => s.trim().split(/\s+/));
  expect(policy.some(([name]) => name === "upgrade-insecure-requests")).toBe(hosted);
  expect(policy.find(([name]) => name === "worker-src")).toContain("blob:");
  for (const directive of ["connect-src", "img-src"]) {
    const allowed = policy.find(([name]) => name === directive);
    expect(allowed?.includes("http://127.0.0.1:55555")).toBe(!hosted);
  }
  expect(headers.get("Cross-Origin-Resource-Policy")).toBe("cross-origin");
});

it("registers scheduled web jobs in the app project and points each to a route", () => {
  const root = path.resolve(__dirname, "../..");
  const config: { crons?: { path: string }[] } = JSON.parse(readFileSync(path.join(root, "vercel.json"), "utf8"));
  const paths = (config.crons ?? []).map(job => job.path);
  expect(paths.length).toBeGreaterThan(0);
  for (const route of paths) {
    expect(existsSync(path.join(root, "app", route, "route.ts")), route).toBe(true);
  }
});

it("keeps public reads open and applies session redirects only to page requests", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://db.example.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "fixture");
  const { NextRequest } = await import("next/server");
  const { proxy } = await import("@/proxy");
  const { COOKIE_CONSENT_COOKIE, serializeCookieConsent } = await import("@/lib/cookie-consent");
  const read = (path: string, cookie = "") => proxy(new NextRequest("https://example.test" + path, { headers: { cookie } }));
  expect((await read("/post/abc")).status).toBe(200);
  for (const path of ["/post/new", "/settings/import", "/notifications"]) {
    const redirect = new URL((await read(path)).headers.get("location")!);
    expect(redirect.pathname).toBe("/login");
    expect(redirect.searchParams.get("next")).toBe(path);
  }
  expect((await read("/ingest/events")).status).toBe(204);
  const consent = COOKIE_CONSENT_COOKIE + "=" + serializeCookieConsent("all");
  const analytics = await read("/ingest/events", consent);
  expect(analytics.status).toBe(200);
  expect(analytics.headers.has("Server-Timing")).toBe(false);
});
