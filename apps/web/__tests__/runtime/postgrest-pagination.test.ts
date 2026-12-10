import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadUsageTotals } from "@/lib/data/usage-totals";
import { sendWeeklyDigest } from "@/lib/email/send-weekly-digest";
import { getGithubCardData } from "@/lib/share-assets/github-card-data";
import { getProfileShareCardData } from "@/lib/share-assets/profile-card-data";
import { getServiceClient } from "@/lib/supabase/service";

vi.mock("@/lib/supabase/service", () => ({ getServiceClient: vi.fn() }));
const send = vi.hoisted(() => vi.fn());
const getResend = vi.hoisted(() => vi.fn());
vi.mock("@/lib/email/resend", () => ({ getResend }));
vi.mock("@/lib/email/weekly-digest-email", () => ({ default: () => null }));

type Row = Record<string, unknown>;
type Query = { table: string; params: URLSearchParams; returned: number };
type TransportOptions = {
  cap?: number;
  fail?: (query: Query) => boolean;
  beforeResponse?: (query: Query, signal: AbortSignal | null | undefined) => void | Promise<void>;
  usageRpc?: Row;
  callerOnly?: boolean;
};

const uuid = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const rows = <T>(count: number, makeRow: (index: number) => T) =>
  Array.from({ length: count }, (_, index) => makeRow(index));
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const errorResponse = (message: string) => Response.json({ message }, { status: 400 });

function transport(tables: Record<string, Row[]>, options: TransportOptions = {}) {
  const queries: Query[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (queries.length >= 200) throw new Error("Pagination did not terminate");
    const url = new URL(String(input));
    const table = url.pathname.split("/").at(-1)!;
    const params = url.searchParams;
    const query = { table, params, returned: 0 };
    queries.push(query);

    await options.beforeResponse?.(query, init?.signal);
    if (options.fail?.(query)) return errorResponse("injected second-page error");

    if (url.pathname.startsWith("/auth/v1/admin/users/")) {
      return Response.json({ user: { id: table, email: `${table}@example.test` } });
    }
    if (table === "calculate_user_streak") return Response.json(0);
    if (table === "get_user_usage_totals") {
      return options.usageRpc ? Response.json(options.usageRpc) : errorResponse("RPC unavailable");
    }
    if (!(table in tables)) return errorResponse(`Unexpected table or RPC: ${table}`);

    let result = [...tables[table]!];
    for (const [column, filter] of params) {
      if (["select", "order", "limit"].includes(column)) continue;
      const dot = filter.indexOf(".");
      const operator = filter.slice(0, dot);
      const value = filter.slice(dot + 1);
      switch (operator) {
        case "eq":
          result = result.filter((row) => String(row[column]) === value);
          break;
        case "gt":
          result = result.filter((row) => compare(String(row[column]), value) > 0);
          break;
        case "gte":
          result = result.filter((row) => compare(String(row[column]), value) >= 0);
          break;
        case "in": {
          const values = value.slice(1, -1).split(",");
          expect(values.length).toBeLessThanOrEqual(100);
          result = result.filter((row) => values.includes(String(row[column])));
          break;
        }
        default:
          throw new Error(`Unexpected filter: ${filter}`);
      }
    }

    const order = params.get("order");
    if (order) {
      const [column, direction] = order.split(".");
      result.sort((a, b) => compare(String(a[column!]), String(b[column!])) * (direction === "desc" ? -1 : 1));
    }
    result = result.slice(0, Math.min(options.cap ?? 1_000, Number(params.get("limit") ?? Infinity)));
    query.returned = result.length;

    const select = params.get("select");
    return Response.json(select && select !== "*"
      ? result.map((row) => Object.fromEntries(select.split(",").map((column) => [column, row[column]])))
      : result);
  };

  const client = createClient("http://localhost:54321", "sb_publishable_placeholder", {
    global: { fetch },
    auth: { autoRefreshToken: false, persistSession: false },
  });
  vi.mocked(getServiceClient).mockImplementation(() => {
    if (options.callerOnly) throw new Error("Lifetime reads must use the caller's Supabase client");
    return client;
  });
  return { client, queries };
}

function expectScan(queries: Query[], key: string, pageLengths: number[]) {
  expect(queries.map(({ returned }) => returned)).toEqual(pageLengths);
  for (const [index, { params }] of queries.entries()) {
    expect(params.get("order")).toBe(`${key}.asc`);
    expect(params.get("limit")).toBe("1000");
    if (index === 0) expect(params.has(key)).toBe(false);
    else expect(params.get(key)).toMatch(/^gt\..+/);
  }
}

beforeEach(() => {
  vi.resetModules();
  send.mockReset().mockResolvedValue({ error: null });
  getResend.mockReset().mockReturnValue({ emails: { send } });
  vi.mocked(getServiceClient).mockReset();
  vi.stubEnv("UNSUBSCRIBE_SECRET", "digest-test-secret");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function digestTables() {
  const users = rows(1_005, (index) => ({
    id: uuid(index), username: `public-${index}`, email_notifications: true,
  }));
  const dailyUsage = [
    ...rows(1_001, (index) => ({ id: uuid(index), user_id: uuid(0), cost_usd: "0.1" })),
    { id: uuid(1_001), user_id: uuid(1), cost_usd: "0.1" },
    ...rows(1_000, (index) => ({ id: uuid(1_002 + index), user_id: uuid(2 + index), cost_usd: "0.1" }))
      .filter(({ user_id }) => user_id !== uuid(199)),
    ...rows(901, (index) => ({ id: uuid(3_000 + index), user_id: uuid(100), cost_usd: "0.1" })),
    { id: uuid(4_000), user_id: uuid(199), cost_usd: "0.1" },
    { id: uuid(2_002), user_id: uuid(2_000), cost_usd: "9999999" },
  ];
  return {
    users: [...users, { id: uuid(2_000), username: "private", email_notifications: false }],
    daily_usage: dailyUsage,
    leaderboard_weekly: users.map((user, index) => ({
      user_id: user.id, username: user.username,
      total_cost: index >= 1_002 ? "20" : index >= 998 ? "10" : "0.000502",
    })),
  };
}

describe("weekly digest", () => {
  it.each([true, false])("reads the full public leaderboard and identifies eligible recipients (dryRun=%s)", async (dryRun) => {
    const { queries } = transport(digestTables(), {
      beforeResponse: ({ table }) => {
        if (table === "daily_usage") expect(getResend).not.toHaveBeenCalled();
      },
    });
    const result = await sendWeeklyDigest(dryRun);
    expect(result).toMatchObject({ dryRun, weeklySpend: "$101", eligible: 3, skipped: 1_002, sent: dryRun ? 0 : 3 });
    expect(result.leaderboard).toEqual([1_002, 1_003, 1_004, 998, 999].map((index, rank) => ({
      username: `public-${index}`, rank: rank + 1, spend: rank < 3 ? "$20" : "$10",
    })));
    expectScan(queries.filter((query) => query.table === "leaderboard_weekly"), "user_id", [1_000, 5, 0]);
    expectScan(queries.filter((query) => query.table === "users"), "id", [1_000, 5, 0]);
    expect(queries.some(({ params }) => params.has("usage_date"))).toBe(false);

    const usage = queries.filter((query) => query.table === "daily_usage");
    const chunks = [...new Set(usage.map(({ params }) => params.get("user_id")))];
    expect(chunks).toHaveLength(11);
    expectScan(usage.filter(({ params }) => params.get("user_id") === chunks[0]), "id", [1_000, 100, 0]);
    expectScan(usage.filter(({ params }) => params.get("user_id") === chunks[1]), "id", [1_000, 1, 0]);

    if (dryRun) {
      expect(result.preview).toEqual(["public-1002", "public-1003", "public-1004"]);
      expect(getResend).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    } else {
      expect(getResend).toHaveBeenCalledOnce();
      expect(send.mock.calls.map(([email]) => [email.to, email.subject])).toEqual(
        [1_002, 1_003, 1_004].map((index) => [`${uuid(index)}@example.test`, "This week on Straude: $101 logged"]),
      );
    }
  });

  it.each(["leaderboard_weekly", "users", "daily_usage"])("fails before sending when the second %s page fails", async (table) => {
    transport(digestTables(), { fail: (query) => query.table === table && [...query.params.values()].some((value) => value.startsWith("gt.")) });
    await expect(sendWeeklyDigest(false)).rejects.toThrow("injected second-page error");
    expect(getResend).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("fails before initializing Resend when chunk two's second page fails", async () => {
    const { queries } = transport(digestTables(), {
      fail: ({ table, params }) =>
        table === "daily_usage" &&
        params.get("user_id")?.startsWith(`in.(${uuid(100)},`) === true &&
        params.has("id"),
    });
    await expect(sendWeeklyDigest(false)).rejects.toThrow("Unable to load digest eligibility: injected second-page error");
    expect(queries.filter(({ table }) => table === "daily_usage").map(({ returned }) => returned))
      .toEqual([1_000, 100, 0, 1_000, 0]);
    expect(getResend).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
});

const target = uuid(5_000);
const rival = uuid(5_001);
const unrelated = uuid(5_002);
const radarTables = ["daily_usage", "users", "follows", "posts", "kudos"];

function radarFixtures() {
  const created_at = new Date(Date.now() - 10 * 86_400_000).toISOString();
  return {
    daily_usage: rows(1_002, (index) => ({
      id: uuid(index), user_id: index === 1_001 ? target : rival,
      output_tokens: index === 1_001 ? 2_000 : 1, cost_usd: index === 1_001 ? "0.002" : "0.000001",
      model_breakdown: index === 1_001 ? [{ model: "alpha" }, { model: "beta" }] : [{ model: "alpha" }],
    })).map((row, index) => index === 0 ? { ...row, user_id: target } : row),
    users: [
      ...rows(1_000, (index) => ({ id: uuid(index), created_at, referred_by: null })),
      { id: target, created_at, referred_by: null },
      { id: rival, created_at: "1970-01-01T00:00:00Z", referred_by: target },
    ],
    follows: rows(1_002, (index) => ({
      id: uuid(index), following_id: index === 1_001 ? target : index < 2 ? rival : unrelated,
    })),
    posts: rows(1_002, (index) => ({ id: uuid(index), user_id: index === 1_001 ? target : unrelated })),
    kudos: rows(1_002, (index) => ({ id: uuid(index), post_id: uuid(index) })),
  };
}

const radarScores = { output: 50, intensity: 50, consistency: 50, toolkit: 50, community: 50 };

describe("live radar", () => {
  it("uses last-page records from all five tables and deduplicates a concurrent cold scan", async () => {
    const { queries } = transport(radarFixtures(), { cap: 501 });
    const { computeLiveRadarScores } = await import("@/lib/radar-live");
    expect(await Promise.all([computeLiveRadarScores(target), computeLiveRadarScores(target)])).toEqual([radarScores, radarScores]);
    for (const table of radarTables) {
      expectScan(queries.filter((query) => query.table === table), "id", [501, 501, 0]);
    }
  });

  it("handles empty tables", async () => {
    const { queries } = transport(Object.fromEntries(radarTables.map((table) => [table, []])));
    const { computeLiveRadarScores } = await import("@/lib/radar-live");
    expect(await computeLiveRadarScores(target)).toEqual({ output: 0, intensity: 0, consistency: 0, toolkit: 0, community: 0 });
    for (const table of radarTables) expectScan(queries.filter((query) => query.table === table), "id", [0]);
  });

  it("waits for an aborted sibling page before allowing a clean retry", async () => {
    const page = Promise.withResolvers<void>();
    let usageSignal: AbortSignal | null | undefined;
    let fail = true;
    const { queries } = transport(radarFixtures(), {
      fail: ({ table }) => fail && table === "users",
      beforeResponse: ({ table, params }, signal) => {
        if (fail && table === "daily_usage" && !params.has("id")) {
          usageSignal = signal;
          return page.promise;
        }
      },
    });
    const { computeLiveRadarScores } = await import("@/lib/radar-live");
    const rejected = vi.fn();
    const first = computeLiveRadarScores(target).catch(rejected);
    try {
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(usageSignal?.aborted).toBe(true);
      expect(rejected).not.toHaveBeenCalled();
      const pending = queries.length;
      const second = computeLiveRadarScores(target).catch(rejected);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(queries).toHaveLength(pending);
      page.resolve();
      await Promise.all([first, second]);
      expect(rejected).toHaveBeenCalledTimes(2);
      expect(rejected.mock.calls[0]![0]).toEqual(new Error("Unable to scan users for radar: injected second-page error"));
      expect(rejected.mock.calls[1]![0]).toBe(rejected.mock.calls[0]![0]);
      expectScan(queries.filter(({ table }) => table === "daily_usage"), "id", [1_000]);
      fail = false;
      const retry = queries.length;
      expect(await computeLiveRadarScores(target)).toEqual(radarScores);
      for (const table of radarTables) {
        expectScan(queries.slice(retry).filter((query) => query.table === table), "id", [1_000, 2, 0]);
      }
    } finally {
      page.resolve();
      await first;
    }
  });

  it("rebuilds and caches a complete distribution after an expired refresh fails", async () => {
    let fail = false;
    const now = Date.now();
    const { queries } = transport(radarFixtures(), {
      fail: ({ table, params }) => fail && table === "kudos" && params.has("id"),
    });
    const { computeLiveRadarScores } = await import("@/lib/radar-live");
    expect(await computeLiveRadarScores(target)).toEqual(radarScores);
    vi.spyOn(Date, "now").mockReturnValue(now + 6 * 60_000);
    fail = true;
    await expect(computeLiveRadarScores(target)).rejects.toThrow("injected second-page error");

    fail = false;
    const start = queries.length;
    expect(await computeLiveRadarScores(target)).toEqual(radarScores);
    for (const table of radarTables) expectScan(queries.slice(start).filter((query) => query.table === table), "id", [1_000, 2, 0]);
    const rebuilt = queries.length;
    await computeLiveRadarScores(target);
    expect(queries).toHaveLength(rebuilt);
  });

  it("ignores null model_breakdown entries on later pages", async () => {
    const fixtures = radarFixtures();
    const lastUsage = fixtures.daily_usage[fixtures.daily_usage.length - 1] as Record<string, unknown>;
    lastUsage.model_breakdown = [null, ...(lastUsage.model_breakdown as unknown[])];
    transport(fixtures);
    const { computeLiveRadarScores } = await import("@/lib/radar-live");
    expect(await computeLiveRadarScores(target)).toEqual(radarScores);
  });
});

const profile = { id: target, username: "target", display_name: null, is_public: true };
const lifetimeQueries = (queries: Query[]) => queries.filter(({ table, params }) =>
  table === "daily_usage" && !params.getAll("date").some((value) => value.startsWith("gte.")));

function lifetimeFixtures(size: number) {
  const dailyUsage = rows(size, (index) => ({
    date: new Date(Date.UTC(2010, 0, index + 1)).toISOString().slice(0, 10),
    user_id: target, output_tokens: "3", cost_usd: "0.100001", models: ["model"],
  }));
  return {
    daily_usage: [...dailyUsage.reverse(), { user_id: rival, date: "2020-01-01", output_tokens: "5000", cost_usd: "1000" }],
    leaderboard_weekly: [],
    user_levels: [],
  };
}

describe.each([
  { name: "GitHub card", read: async (client: SupabaseClient) => (await getGithubCardData(client, profile)).total_cost, expected: (size: number) => size * 100_001 / 1_000_000 },
  { name: "profile card", read: async (client: SupabaseClient) => (await getProfileShareCardData(client, profile)).total_output_tokens, expected: (size: number) => size * 3 },
  { name: "totals with RPC error", read: (client: SupabaseClient) => loadUsageTotals(client, target), expected: (size: number) => ({ totalTokens: size * 3, totalCost: size * 100_001 / 1_000_000 }) },
  { name: "totals with missing total_tokens", read: (client: SupabaseClient) => loadUsageTotals(client, target), expected: (size: number) => ({ totalTokens: size * 3, totalCost: size * 100_001 / 1_000_000 }), usageRpc: { total_cost: "1000" } },
])("$name", ({ read, expected, usageRpc }) => {
  it.each([0, 1_002])("uses the full lifetime total across %i rows", async (size) => {
    const { client, queries } = transport(lifetimeFixtures(size), { cap: 501, usageRpc, callerOnly: true });
    expect(await read(client)).toEqual(expected(size));
    const pages = lifetimeQueries(queries);
    expectScan(pages, "date", size === 0 ? [0] : [501, 501, 0]);
    for (const { params } of pages) expect(params.getAll("user_id")).toEqual([`eq.${target}`]);
  });

  it("propagates an error on page two", async () => {
    const { client, queries } = transport(lifetimeFixtures(1_002), {
      usageRpc,
      callerOnly: true,
      fail: ({ table, params }) => table === "daily_usage" && params.get("date")?.startsWith("gt.") === true,
    });
    await expect(read(client)).rejects.toThrow("injected second-page error");
    for (const { params } of lifetimeQueries(queries)) expect(params.getAll("user_id")).toEqual([`eq.${target}`]);
  });
});

it("keeps the usage totals RPC fast path", async () => {
  const { client, queries } = transport(lifetimeFixtures(1_002), {
    usageRpc: { total_tokens: "123", total_cost: "4.56" },
    callerOnly: true,
  });
  expect(await loadUsageTotals(client, target)).toEqual({ totalTokens: 123, totalCost: 4.56 });
  expect(queries.map(({ table }) => table)).toEqual(["get_user_usage_totals"]);
});
