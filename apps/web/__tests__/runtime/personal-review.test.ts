import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LEGACY_TOOL, toMicrodollars } from "@/lib/usage-view";
import { loadPersonalWeeklyReview } from "@/lib/utils/personal-review";
import { fillContributionDays } from "@/lib/utils/recap";

const monday = "2026-11-23";
const tuesday = "2026-11-24";
const wednesday = "2026-11-25";
const previousMonday = "2026-11-16";
const previousWednesday = "2026-11-18";
const fullSnapshot = "date,cost_usd,output_tokens,model_breakdown,updated_at";
const versionSnapshot = "date,updated_at";

function day(date: string, cost_usd: number, model_breakdown: unknown = [], output_tokens: number | string = 0) {
  return { date, cost_usd, output_tokens, model_breakdown, updated_at: "2026-11-25T12:00:00Z" };
}

function agent(date: string, agent: string, cost_usd: number, device_id = "device-1") {
  return { date, device_id, agent, cost_usd };
}

function names(count: number) {
  return Array.from({ length: count }, (_, index) => `tool-${String(index).padStart(3, "0")}`);
}

function microTotal(rows: Array<{ estimated_value_usd: number }>, unattributed: number) {
  return rows.reduce((sum, row) => sum + toMicrodollars(row.estimated_value_usd), toMicrodollars(unattributed));
}

function makeDb(
  days: ReturnType<typeof day>[] = [],
  agents: ReturnType<typeof agent>[] = [],
  onRequest?: (url: URL) => Promise<Response | void> | Response | void,
) {
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    const params = url.searchParams;
    expect(params.getAll("user_id")).toEqual(["eq.user-1"]);
    const dates = params.getAll("date");
    const previous = dates.includes(`gte.${previousMonday}`);
    expect(dates).toContain(`gte.${previous ? previousMonday : monday}`);
    expect(dates).toContain(`lte.${previous ? previousWednesday : wednesday}`);

    const isDaily = url.pathname === "/rest/v1/daily_usage";
    if (isDaily) {
      expect([fullSnapshot, versionSnapshot]).toContain(params.get("select"));
    } else {
      expect(url.pathname).toBe("/rest/v1/usage_agent_daily");
      expect(previous).toBe(false);
      expect(params.get("select")).toBe("date,device_id,agent,cost_usd");
      expect(params.get("order")).toBe("date.asc,device_id.asc,agent.asc");
      expect(params.get("limit")).toBe("500");
      expect(params.has("offset")).toBe(false);
    }
    const override = await onRequest?.(url);
    if (override) return override;

    const matches = (field: string, filters: string[]) => filters.every((filter) => {
      const [operator, value] = [filter.slice(0, filter.indexOf(".")), filter.slice(filter.indexOf(".") + 1)];
      if (operator === "eq") return field === value;
      if (operator === "gte") return field >= value;
      if (operator === "lte") return field <= value;
      expect(operator).toBe("gt");
      return field > value;
    });
    if (isDaily) {
      const rows = days.filter((row) => matches(row.date, dates));
      return Response.json(params.get("select") === versionSnapshot
        ? rows.map(({ date, updated_at }) => ({ date, updated_at }))
        : rows);
    }

    const rows = agents.filter((row) => matches(row.date, dates)
      && matches(row.device_id, params.getAll("device_id"))
      && matches(row.agent, params.getAll("agent")));
    rows.sort((a, b) => {
      for (const key of ["date", "device_id", "agent"] as const) {
        if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1;
      }
      return 0;
    });
    return Response.json(rows.slice(0, 500));
  });
  const db = createClient("http://localhost:54321", "sb_publishable_placeholder", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch },
  });
  return { load: () => loadPersonalWeeklyReview(db, "user-1"), fetch };
}

describe("weekly review", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-25T18:00:00Z"));
  });

  afterEach(() => vi.useRealTimers());

  it("scans current agents while the previous week's query is pending", async () => {
    const previousStarted = Promise.withResolvers<void>();
    const currentScanStarted = Promise.withResolvers<void>();
    const releasePrevious = Promise.withResolvers<void>();
    const releaseCurrentScan = Promise.withResolvers<void>();
    const { load } = makeDb([], [], async (url) => {
      if (url.searchParams.getAll("date").includes(`gte.${previousMonday}`)) {
        previousStarted.resolve();
        await releasePrevious.promise;
      }
      if (url.pathname.endsWith("/usage_agent_daily")) {
        currentScanStarted.resolve();
        await releaseCurrentScan.promise;
      }
    });

    const result = load();
    await Promise.all([previousStarted.promise, currentScanStarted.promise]);
    releasePrevious.resolve();
    releaseCurrentScan.resolve();
    expect(await result).not.toBeNull();
  });

  it.each([500, 501])("reads all %i rows from a single device and probes beyond the full page", async (count) => {
    const tools = names(count);
    const { load, fetch } = makeDb([day(monday, count)], tools.map((name) => agent(monday, name, 1)));
    const result = await load();
    expect(result?.tools).toEqual(tools.map((name) => ({ name, estimated_value_usd: 1 })));
    expect(result?.tool_unattributed_usd).toBe(0);
    expect(fetch.mock.calls.some(([url]) => new URL(String(url)).searchParams.get("agent") === "gt.tool-499")).toBe(true);
  });

  it("discards a paginated scan when an earlier date changes behind the cursor", async () => {
    const earlier = day(monday, 1);
    const days = [earlier, day(tuesday, 501), day(wednesday, 1)];
    const tools = names(501);
    const agents = [
      agent(monday, "before", 1),
      ...tools.map((name) => agent(tuesday, name, 1, name === "tool-000" ? "device-0" : "device-1")),
      agent(wednesday, "last", 1),
    ];
    let snapshots = 0;
    const { load } = makeDb(days, agents, (url) => {
      if (url.searchParams.get("select") === versionSnapshot) snapshots++;
      if (snapshots === 0 && url.searchParams.get("agent") === "gt.tool-500") {
        agents[0] = agent(monday, "after", 1);
        earlier.updated_at = "2026-11-25T18:00:00Z";
      }
    });

    const result = await load();
    expect(snapshots).toBe(2);
    expect(result?.tools.map(({ name }) => name)).toEqual(["after", "last", ...tools]);
    expect(result?.tool_unattributed_usd).toBe(0);
  });

  it("retries a same-total replacement on a short page", async () => {
    const current = day(monday, 5, [{ model: "old model", cost_usd: 5 }]);
    const agents = [agent(monday, "tool A", 5)];
    const { load } = makeDb([current], agents, (url) => {
      if (url.searchParams.get("select") === versionSnapshot) {
        current.updated_at = "2026-11-25T18:00:00Z";
        current.model_breakdown = [{ model: "new model", cost_usd: 5 }];
        agents[0] = agent(monday, "tool B", 5);
      }
    });
    const result = await load();
    expect(result?.tools).toEqual([{ name: "tool B", estimated_value_usd: 5 }]);
    expect(result?.models).toEqual([{ name: "new model", estimated_value_usd: 5 }]);
  });

  it("exhausts three attempts when a date is repeatedly inserted or deleted", async () => {
    const days = [day(monday, 1)];
    let snapshots = 0;
    const { load } = makeDb(days, [], (url) => {
      if (url.searchParams.get("select") === versionSnapshot) {
        snapshots++;
        if (days.length === 1) days.splice(0, 1, day(tuesday, 1), day(wednesday, 1));
        else days.splice(0, 2, day(monday, 1));
      }
    });
    expect(await load()).toBeNull();
    expect(snapshots).toBe(3);
  });

  it("compares date keys even when row count and timestamps match", async () => {
    const days = [day(monday, 1)];
    let snapshots = 0;
    const { load } = makeDb(days, [], (url) => {
      if (url.searchParams.get("select") === versionSnapshot && snapshots++ === 0) days[0] = day(tuesday, 2);
    });
    expect((await load())?.current.estimated_value_usd).toBe(2);
    expect(snapshots).toBe(2);
  });

  it("balances each day's model and tool budgets in integer microdollars", async () => {
    const { load } = makeDb([
      day(monday, 0.000003, [
        null, "malformed", { model: 7, cost_usd: 10 }, { model: "", cost_usd: 10 },
        { model: "malformed", cost_usd: {} }, { model: "negative", cost_usd: -1 },
        { model: "large claim", cost_usd: 20 },
      ], "12"),
      day(tuesday, 0.000007, [{ model: "legacy model", cost_usd: 0.000002 }], -5),
      day(wednesday, 0, [{ model: "recorded zero", cost_usd: 0 }], "Infinity"),
      day(previousMonday, 0.000001, [], 5),
      day(previousWednesday, 0.000002, [], 7),
      day("2026-11-19", 99, [], 999),
    ], [
      agent(monday, "large tool claim", 20),
      agent(tuesday, LEGACY_TOOL, 0.000005),
      agent(tuesday, "named tool", 0.000002),
      agent(wednesday, "recorded zero", 0),
      agent("2026-11-22", "outside", 20),
    ]);

    const result = (await load())!;
    expect(result.current).toEqual({ estimated_value_usd: 0.000010, output_tokens: 12, received_days: 3 });
    expect(result.previous).toEqual({ estimated_value_usd: 0.000003, output_tokens: 12, received_days: 2 });
    expect(result.models).toEqual([
      { name: "large claim", estimated_value_usd: 0.000003 },
      { name: "legacy model", estimated_value_usd: 0.000002 },
      { name: "recorded zero", estimated_value_usd: 0 },
    ]);
    expect(result.tools).toEqual([
      { name: "large tool claim", estimated_value_usd: 0.000003 },
      { name: "named tool", estimated_value_usd: 0.000002 },
      { name: "recorded zero", estimated_value_usd: 0 },
    ]);
    expect(result.model_unattributed_usd).toBe(0.000005);
    expect(result.tool_unattributed_usd).toBe(0.000005);
    const total = toMicrodollars(result.current.estimated_value_usd);
    expect(microTotal(result.models, result.model_unattributed_usd)).toBe(total);
    expect(microTotal(result.tools, result.tool_unattributed_usd)).toBe(total);
  });

  it("ignores agent rows on an unsubmitted date inside the current week", async () => {
    const { load } = makeDb([day(tuesday, 2)], [agent(monday, "phantom", 10)]);
    expect(await load()).toMatchObject({ tools: [], tool_unattributed_usd: 2 });
  });

  it("uses code-unit order for tied models and tools", async () => {
    const tied = ["Ångström", "Zeta", "a", "Z"];
    const { load } = makeDb(
      [day(monday, 4, tied.map((model) => ({ model, cost_usd: 1 })))],
      tied.map((name) => agent(monday, name, 1)),
    );
    const result = (await load())!;
    expect(result.models.map(({ name }) => name)).toEqual(["Z", "Zeta", "a", "Ångström"]);
    expect(result.tools.map(({ name }) => name)).toEqual(["Z", "Zeta", "a", "Ångström"]);
  });

  it.each(["previous", "current", "agents", "verification"])("returns null on a %s query error", async (failedQuery) => {
    const { load } = makeDb([], [], (url) => {
      const select = url.searchParams.get("select");
      const query = select === versionSnapshot ? "verification"
        : url.pathname.endsWith("/usage_agent_daily") ? "agents"
        : url.searchParams.getAll("date").includes(`gte.${previousMonday}`) ? "previous" : "current";
      if (query === failedQuery) return Response.json({ message: "query failed" }, { status: 500 });
    });
    expect(await load()).toBeNull();
  });
});

describe("weekly review comparison", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-25T18:00:00Z"));
  });

  afterEach(() => vi.useRealTimers());

  function compare(tables: Record<string, Record<string, unknown>[]>, failedTable?: string) {
    const fetch = async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const table = url.pathname.split("/").at(-1)!;
      expect(url.searchParams.get("user_id")).toBe("eq.user-1");
      if (table === failedTable) return Response.json({ message: "query failed" }, { status: 500 });
      if (table === "usage_submission_outcomes") {
        expect(url.searchParams.get("outcome->>status")).toBe("eq.committed");
      }
      const rows = (tables[table] ?? []).filter((row) => url.searchParams.getAll("date").every((filter) => (
        filter.startsWith("gte.") ? String(row.date) >= filter.slice(4) : String(row.date) <= filter.slice(4)
      )));
      const order = url.searchParams.get("order");
      if (order?.endsWith(".desc")) {
        const key = order.slice(0, -5);
        rows.sort((a, b) => String(b[key]).localeCompare(String(a[key])));
      }
      return Response.json(url.searchParams.get("limit") === "1" ? rows.slice(0, 1) : rows);
    };
    const db = createClient("http://localhost:54321", "sb_publishable_placeholder", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch },
    });
    return loadPersonalWeeklyReview(db, "user-1", { compare: true });
  }

  it("keeps recorded zero apart from unrecorded and never credits legacy remainders to a model", async () => {
    const result = (await compare({
      daily_usage: [
        { ...day(monday, 0, [{ model: "shared", cost_usd: 0 }]), total_tokens: 0 },
        { ...day(tuesday, 5, [{ model: "shared", cost_usd: 5 }]), total_tokens: 100 },
        { ...day(previousMonday, 9, [
          { model: "listed without cost", cost_usd: 0 },
          { model: "legacy-unattributed", cost_usd: 9 },
        ]), total_tokens: 200 },
        { ...day(previousWednesday, 2, [{ model: "shared", cost_usd: 2 }]), total_tokens: 50 },
        { ...day("2026-11-19", 99), total_tokens: 99 },
      ],
      usage_agent_daily: [
        agent(tuesday, "codex", 5),
        agent(previousMonday, LEGACY_TOOL, 9),
        agent(previousWednesday, "claude", 2),
      ],
      usage_submission_outcomes: [
        { created_at: "2026-11-24T09:00:00Z" },
        { created_at: "2026-11-25T09:00:00Z" },
      ],
    }))!;

    expect(result.previous).toMatchObject({ estimated_value_usd: 11, received_days: 2 });
    expect(result.comparison).toEqual({
      last_received_at: "2026-11-25T09:00:00Z",
      latest_usage_date: tuesday,
      expected_days: 3,
      current_active_days: 1,
      previous_active_days: 2,
      models: [{ name: "shared", current_estimated_value_usd: 5, previous_estimated_value_usd: 2 }],
      tools: [
        { name: "codex", current_estimated_value_usd: 5, previous_estimated_value_usd: null },
        { name: "claude", current_estimated_value_usd: null, previous_estimated_value_usd: 2 },
      ],
      previous_model_unattributed_usd: 9,
      previous_tool_unattributed_usd: 9,
    });
  });

  it("still returns the review when the receipt lookup fails", async () => {
    const result = await compare({
      daily_usage: [{ ...day(monday, 1), total_tokens: 1 }],
    }, "usage_submission_outcomes");
    expect(result?.comparison).toMatchObject({ last_received_at: null, latest_usage_date: monday });
  });
});

describe("contribution strip across DST", () => {
  beforeEach(() => {
    vi.stubEnv("TZ", "America/New_York");
    vi.useFakeTimers({ toFake: ["Date"] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("includes Sunday after spring forward", () => {
    vi.setSystemTime(new Date("2026-03-08T12:00:00-04:00"));
    expect(new Date().getHours()).toBe(12);
    expect(new Date(2026, 2, 2).getTimezoneOffset()).toBe(300);
    const sunday = { date: "2026-03-08", cost_usd: 1 };
    const days = fillContributionDays([sunday], 7, "week");
    expect(days).toHaveLength(7);
    expect(days.at(-1)).toEqual(sunday);
  });

  it("ends on November 2 late at night after fall back", () => {
    vi.setSystemTime(new Date("2026-11-02T23:30:00-05:00"));
    expect(new Date().getHours()).toBe(23);
    expect(new Date(2026, 10, 1).getTimezoneOffset()).toBe(240);
    expect(fillContributionDays([], 30, "month").map(({ date }) => date)).toEqual(["2026-11-01", "2026-11-02"]);
  });
});
