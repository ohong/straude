// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  TOKEN_REFRESH_AFTER_DAYS,
  createCliToken,
  verifyCliToken,
  verifyCliTokenWithRefresh,
} from "@/lib/api/cli-auth";
import { modelColor } from "@/lib/constants/model-colors";
import {
  getCookieConsentFromCookieString,
  parseCookieConsent,
  serializeCookieConsent,
} from "@/lib/cookie-consent";
import { appendVary, preferredRepresentation } from "@/lib/http/content-negotiation";
import {
  isAllowedAvatarUrl,
  isFirstPartyPublicStorageUrl,
  isStoragePathOwnedByUser,
  normalizeMessageAttachmentInput,
} from "@/lib/storage";
import { safeAuthNext } from "@/lib/supabase/redirect";
import { buildWorkspaceReport, workspaceReportCsv } from "@/lib/workspace-report";

const WEB_ROOT = path.resolve(__dirname, "..", "..");
const REPO_ROOT = path.resolve(WEB_ROOT, "..", "..");

describe("storage and SSRF allowlist invariants", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("rejects traversal, scheme downgrade, subdomain spoofing, and bucket confusion", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://proj.supabase.co");

    expect(
      isAllowedAvatarUrl("https://proj.supabase.co/storage/v1/object/public/avatars/u1/a.png"),
    ).toBe(true);
    expect(isAllowedAvatarUrl("https://avatars.githubusercontent.com/u/1234")).toBe(true);

    for (const bad of [
      "http://avatars.githubusercontent.com/u/1234",
      "https://avatars.githubusercontent.com.evil.com/u/1234",
      "https://evil.com/avatar.png",
      "https://proj.supabase.co/storage/v1/object/public/avatars/../dm-attachments/secret.png",
      "https://proj.supabase.co/storage/v1/object/public/avatars/%2e%2e/secret.png",
      "https://proj.supabase.co/storage/v1/object/public/dm-attachments/u1/secret.png",
      "javascript:alert(1)",
    ]) {
      expect(isAllowedAvatarUrl(bad), bad).toBe(false);
    }

    expect(
      isFirstPartyPublicStorageUrl(
        "https://proj.supabase.co/storage/v1/object/public/post-images/u1/p.png",
        "avatars",
      ),
    ).toBe(false);

    expect(isStoragePathOwnedByUser("user-1/avatar.png", "user-1")).toBe(true);
    expect(isStoragePathOwnedByUser("user-1/../user-2/avatar.png", "user-1")).toBe(false);
    expect(isStoragePathOwnedByUser("/user-1/avatar.png", "user-1")).toBe(false);
    expect(isStoragePathOwnedByUser("user-10/avatar.png", "user-1")).toBe(false);

    expect(
      normalizeMessageAttachmentInput({
        bucket: "dm-attachments",
        path: "user-1/../user-2/file.txt",
        name: "file.txt",
        type: "text/plain",
        size: 10,
      }),
    ).toBeNull();
  });
});

describe("auth redirect and CLI JWT lifetime invariants", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("blocks open redirects including encoded slashes, backslashes, and control characters", () => {
    expect(safeAuthNext("/feed")).toBe("/feed");
    expect(safeAuthNext("/cli/verify?code=ABCD-1234")).toBe("/cli/verify?code=ABCD-1234");

    for (const bad of [
      null,
      "",
      "https://evil.com",
      "//evil.com",
      "/%2f/evil.com",
      "/\\evil.com",
      "/%5cevil.com",
      "/feed\r\nSet-Cookie: a=1",
      "/%0d%0aSet-Cookie:a=1",
      "/%E0%A4%A",
    ]) {
      expect(safeAuthNext(bad), String(bad)).toBeNull();
    }
  });

  it("rejects tampered tokens and enforces the 30-day absolute oiat ceiling across refreshes", () => {
    vi.stubEnv("CLI_JWT_SECRET", "test-cli-jwt-secret-0123456789");
    vi.useFakeTimers();

    const dayMs = 24 * 60 * 60 * 1000;
    const start = new Date("2026-07-01T00:00:00Z");
    vi.setSystemTime(start);

    const token = createCliToken("user-123", "alice");
    expect(verifyCliToken(`Bearer ${token}`)).toBe("user-123");

    // Tampering payload or signature must fail verification
    const [h, p, s] = token.split(".");
    expect(verifyCliToken(`Bearer ${h}.${p}.${s}x`)).toBeNull();
    expect(verifyCliToken(`Bearer ${h}.${p?.slice(0, -1)}A.${s}`)).toBeNull();

    // Before refresh window: no refresh issued
    vi.setSystemTime(new Date(start.getTime() + (TOKEN_REFRESH_AFTER_DAYS - 1) * dayMs));
    expect(verifyCliTokenWithRefresh(`Bearer ${token}`)?.refreshedToken).toBeNull();

    // Inside refresh window: refreshed token preserves original 30-day ceiling
    vi.setSystemTime(new Date(start.getTime() + (TOKEN_REFRESH_AFTER_DAYS + 1) * dayMs));
    const refreshed = verifyCliTokenWithRefresh(`Bearer ${token}`)?.refreshedToken;
    expect(refreshed).toBeTruthy();

    // Past 30 days from original issuance: even the refreshed token is expired
    vi.setSystemTime(new Date(start.getTime() + 30 * dayMs + 60_000));
    expect(verifyCliToken(`Bearer ${refreshed}`)).toBeNull();
    expect(verifyCliTokenWithRefresh(`Bearer ${refreshed}`)).toBeNull();
  });
});

describe("cookie consent, content negotiation, model color, and CSV safety invariants", () => {
  it("fails closed on missing, unknown, or malformed percent-encoded consent cookies", () => {
    expect(parseCookieConsent(serializeCookieConsent("all"))).toEqual({
      preference: "all",
      analytics: true,
    });
    expect(parseCookieConsent(serializeCookieConsent("essential"))).toEqual({
      preference: "essential",
      analytics: false,
    });
    expect(parseCookieConsent("%E0%A4%A")).toBeNull();
    expect(getCookieConsentFromCookieString("straude_cookie_consent=%ZZinvalid")).toBeNull();
    expect(getCookieConsentFromCookieString("")).toBeNull();
  });

  it("honors q-values, explicit rejections, specificity, and Vary deduplication", () => {
    expect(preferredRepresentation("text/markdown, text/html;q=0.9")).toBe("text/markdown");
    expect(preferredRepresentation("text/markdown;q=0, */*;q=0.8")).toBe("text/html");
    expect(preferredRepresentation("application/json")).toBeNull();
    expect(preferredRepresentation(null)).toBe("text/html");

    const headers = new Headers({ Vary: "accept-encoding" });
    appendVary(headers, "Accept", "Accept-Encoding", "accept");
    expect(headers.get("Vary")).toBe("accept-encoding, Accept");
  });

  it("always resolves a non-empty hex color for arbitrary model strings", () => {
    for (const name of ["", "x", "kimi-fast-latest", "grok-3-mini", "🔥", "a".repeat(200), "z9999999"]) {
      expect(modelColor(name)).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
  });

  it("escapes spreadsheet formula prefixes in exported workspace CSV cells", () => {
    const report = buildWorkspaceReport(
      {
        workspace: { id: "ws-1", name: "Team" },
        members: [{ user_id: "u1", removed_at: null }],
        sources: [
          {
            id: "s1",
            user_id: "u1",
            start_date: "2026-07-06",
            first_sync_at: "2026-07-06T01:00:00Z",
            last_received_at: "2026-07-06T01:00:00Z",
            revoked_at: null,
            latest_usage_date: "2026-07-06",
          },
        ],
        days: [
          {
            source_id: "s1",
            user_id: "u1",
            date: "2026-07-06",
            agents: [
              {
                agent: "=cmd|'/C calc'!A0",
                models: ["+SUM(A1:A2)"],
                input_tokens: 10,
                output_tokens: 10,
                reasoning_output_tokens: 0,
                cache_creation_tokens: 0,
                cache_read_tokens: 0,
                total_tokens: 20,
                cost_usd: 0.1,
                model_breakdown: [
                  {
                    model: "+SUM(A1:A2)",
                    input_tokens: 10,
                    output_tokens: 10,
                    reasoning_output_tokens: 0,
                    cache_creation_tokens: 0,
                    cache_read_tokens: 0,
                    total_tokens: 20,
                    cost_usd: 0.1,
                  },
                ],
              },
            ],
          },
        ],
      },
      "2026-07-06",
      new Date("2026-07-06T12:00:00Z"),
    );

    const csv = workspaceReportCsv(report);
    expect(csv).toContain("\"'=cmd|'/C calc'!A0\"");
    expect(csv).toContain("\"'+SUM(A1:A2)\"");
    expect(csv).not.toContain('"=cmd');
    expect(csv).not.toContain('"+SUM');
  });
});

function walkFiles(dir: string, predicate: (name: string) => boolean, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, predicate, out);
    else if (predicate(entry.name)) out.push(full);
  }
  return out;
}

describe("structural repository invariants", () => {
  it("uses existing workspace scripts and runs Supabase with Bun even under Node", () => {
    const rootPackage = JSON.parse(readFileSync(path.join(REPO_ROOT, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(rootPackage.scripts["dev:local"]).toBe("bun run local:env && bun --cwd apps/web dev");
    for (const [rootScript, command] of Object.entries(rootPackage.scripts)) {
      for (const match of command.matchAll(/\bbun(?:\s+run)?\s+--cwd\s+([^\s&]+)\s+([^\s&]+)/g)) {
        const [, workspace, target] = match;
        if (target!.startsWith(".")) continue;
        const workspacePackage = JSON.parse(
          readFileSync(path.join(REPO_ROOT, workspace!, "package.json"), "utf8"),
        ) as { scripts?: Record<string, string> };
        expect(workspacePackage.scripts?.[target!], `${rootScript} -> ${workspace}:${target}`).toBeTypeOf("string");
      }
    }

    const stackScript = readFileSync(path.join(REPO_ROOT, "scripts", "local-supabase-stack.mjs"), "utf8");
    const statusScript = readFileSync(path.join(WEB_ROOT, "scripts", "local-supabase-status.mjs"), "utf8");
    expect(stackScript).toContain('[process.execPath, "x", "supabase@3.4.0"');
    expect(statusScript).toContain('const bunBinary = process.versions.bun ? process.execPath : "bun"');
    expect(statusScript).toContain('execFileSync(bunBinary, ["x", "supabase@2.75.0"');
    expect(`${stackScript}\n${statusScript}`).not.toMatch(/bunx[\s\S]{0,30}--package/);
  });

  it("labels the admin cost concentration surface as usage value, never revenue", () => {
    const component = readFileSync(
      path.join(WEB_ROOT, "app", "admin", "components", "UsageValueConcentration.tsx"),
      "utf8",
    );
    expect(component).toContain("Usage Value Concentration");
    expect(component).not.toMatch(/revenue/i);
  });

  it("uses Next.js 16 proxy.ts rather than middleware.ts", () => {
    for (const filename of ["middleware.ts", "middleware.js", "middleware.mjs"]) {
      expect(existsSync(path.join(WEB_ROOT, filename)), `${filename} must not exist`).toBe(false);
    }
    expect(existsSync(path.join(WEB_ROOT, "proxy.ts"))).toBe(true);
  });

  it("keeps proxy.ts route registry in bidirectional sync with App Router page.tsx files", () => {
    const proxySource = readFileSync(path.join(WEB_ROOT, "proxy.ts"), "utf8");
    const staticMatch = proxySource.match(/STATIC_PAGE_PATHS = new Set\(\[([\s\S]*?)\]\)/);
    const dynamicMatch = proxySource.match(/DYNAMIC_PAGE_PATTERNS = \[([\s\S]*?)\];/);
    expect(staticMatch).not.toBeNull();
    expect(dynamicMatch).not.toBeNull();

    const staticPaths = new Set(
      Array.from(staticMatch![1]!.matchAll(/['"]([^'"]+)['"]/g), (m) => m[1]!),
    );
    const dynamicPatterns = Array.from(
      dynamicMatch![1]!.matchAll(/\/(.*?)\/,/g),
      (m) => new RegExp(m[1]!),
    );

    const appDir = path.join(WEB_ROOT, "app");
    const realStaticRoutes = new Set<string>();
    const unregistered: string[] = [];
    for (const pageFile of walkFiles(appDir, (name) => name === "page.tsx")) {
      const relDir = path.relative(appDir, path.dirname(pageFile));
      const segments = relDir
        .split(path.sep)
        .filter((s) => s.length > 0 && !(s.startsWith("(") && s.endsWith(")")));
      const route = `/${segments.join("/")}`;
      if (!route.includes("[")) realStaticRoutes.add(route);
      const sample = route.replace(/\[[^\]]+\]/g, "sample-id");
      const matched =
        staticPaths.has(sample) || dynamicPatterns.some((pattern) => pattern.test(sample));
      if (!matched) unregistered.push(route);
    }

    const staleStaticPaths = [...staticPaths].filter((p) => !realStaticRoutes.has(p));

    expect(unregistered).toEqual([]);
    expect(staleStaticPaths).toEqual([]);
  });

  it("forbids 'use client' modules anywhere under app/ or components/ from importing server-only modules", () => {
    const serverOnlyPattern =
      /from\s+['"](?:@\/|\.\.?\/[^'"]*?)lib\/(?:supabase\/(?:service|server|auth)|api\/cli-auth|admin|email\/)/;
    const violations: string[] = [];

    for (const root of ["app", "components"]) {
      const files = walkFiles(
        path.join(WEB_ROOT, root),
        (name) => name.endsWith(".ts") || name.endsWith(".tsx"),
      );
      for (const file of files) {
        const src = readFileSync(file, "utf8");
        if (/^\s*['"]use client['"]/.test(src) && serverOnlyPattern.test(src)) {
          violations.push(path.relative(WEB_ROOT, file));
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("requires explicit SET search_path on every post-baseline SECURITY DEFINER function independently", () => {
    const migrationsDir = path.join(REPO_ROOT, "supabase", "migrations");
    const violations: string[] = [];

    for (const filename of readdirSync(migrationsDir).sort()) {
      if (!filename.endsWith(".sql") || filename < "20260301") continue;
      const sql = readFileSync(path.join(migrationsDir, filename), "utf8");
      const fnStarts = [...sql.matchAll(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+([^\s(]+)/gi)];
      for (let i = 0; i < fnStarts.length; i += 1) {
        const start = fnStarts[i]!.index;
        const end = i + 1 < fnStarts.length ? fnStarts[i + 1]!.index : sql.length;
        const fnDefinition = sql.slice(start, end);
        // Strip the dollar-quoted function body so we only inspect this function's own header/tail clauses.
        const fnClauses = fnDefinition.replace(/(\$[A-Za-z0-9_]*\$)[\s\S]*?\1/g, " ");
        if (/SECURITY\s+DEFINER/i.test(fnClauses) && !/SET\s+search_path/i.test(fnClauses)) {
          violations.push(`${filename}: ${fnStarts[i]![1]}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
