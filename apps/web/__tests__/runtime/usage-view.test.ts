import { describe, expect, it, vi } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  LEGACY_TOOL,
  buildUsageViewRows,
  enumerateDates,
  rankTools,
  shiftDate,
  summarizeUsage,
  todayInTimezone,
  totalTokens,
  windowStart,
  type AgentDailyRecord,
} from "@/lib/usage-view";
import { loadUsageView } from "@/lib/data/usage-view";
import { modelTableRows, toolColors, toolLabel, toolLabels } from "@/components/app/usage/usage-tools";
import { formatCurrency, formatPercent } from "@/lib/utils/format";

function makeRecord(overrides: Partial<AgentDailyRecord> = {}): AgentDailyRecord {
  return {
    date: "2026-11-20",
    agent: "claude",
    input_tokens: 0,
    output_tokens: 0,
    reasoning_output_tokens: 0,
    cache_creation_tokens: 0,
    cache_read_tokens: 0,
    cost_usd: 0,
    model_breakdown: null,
    ...overrides,
  };
}

describe("usage-view date helpers", () => {
  it("shifts dates across month and leap-year boundaries in UTC", () => {
    expect(shiftDate("2026-11-01", -1)).toBe("2026-10-31");
    expect(shiftDate("2024-02-28", 1)).toBe("2024-02-29");
    expect(shiftDate("2024-02-29", 1)).toBe("2024-03-01");
    expect(windowStart("2026-11-25", 7)).toBe("2026-11-19");
    expect(enumerateDates("2026-11-23", "2026-11-25")).toEqual([
      "2026-11-23",
      "2026-11-24",
      "2026-11-25",
    ]);
  });

  it("formats today in an IANA timezone and falls back to UTC on invalid zones", () => {
    const instant = new Date("2026-11-26T02:30:00Z");
    expect(todayInTimezone("America/Los_Angeles", instant)).toBe("2026-11-25");
    expect(todayInTimezone("Asia/Tokyo", instant)).toBe("2026-11-26");
    expect(todayInTimezone("Not/A_Timezone", instant)).toBe("2026-11-26");
    expect(todayInTimezone(null, instant)).toBe("2026-11-26");
  });
});

describe("buildUsageViewRows", () => {
  it("omits named model cells with no cost or tokens", () => {
    expect(buildUsageViewRows([
      makeRecord({ model_breakdown: [{ model: "opus" }] }),
    ])).toEqual([]);
  });

  it("sums multiple devices for the same date, tool, and model", () => {
    const rows = buildUsageViewRows([
      makeRecord({
        date: "2026-11-25",
        agent: "claude",
        input_tokens: 100,
        output_tokens: 50,
        cost_usd: 1.25,
        model_breakdown: [
          { model: "claude-opus-5-5", input_tokens: 100, output_tokens: 50, cost_usd: 1.25 },
        ],
      }),
      makeRecord({
        date: "2026-11-25",
        agent: "claude",
        input_tokens: "200",
        output_tokens: "150",
        cost_usd: "2.75",
        model_breakdown: [
          { model: "claude-opus-5-5", input_tokens: 200, output_tokens: 150, cost_usd: 2.75 },
        ],
      }),
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      date: "2026-11-25",
      tool: "claude",
      model: "claude-opus-5-5",
      cost: 4,
      tokens: {
        input: 300,
        cacheRead: 0,
        cacheWrite: 0,
        output: 200,
        reasoning: 0,
        other: 0,
      },
    });
  });

  it("keeps row totals authoritative by clamping breakdown entries and putting remainders in model ''", () => {
    const rows = buildUsageViewRows([
      makeRecord({
        date: "2026-11-25",
        agent: "codex",
        input_tokens: 100,
        output_tokens: 50,
        cost_usd: 5,
        model_breakdown: [
          // Exceeds row's input_tokens (100) and leaves cost remainder (2) and output remainder (50)
          { model: "gpt-6.2-sol", input_tokens: 999, output_tokens: 0, cost_usd: 3 },
          // Ignored: empty model name
          { model: "", input_tokens: 10, cost_usd: 1 },
        ],
      }),
    ]);

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      tool: "codex",
      model: "",
      cost: 2,
      tokens: { input: 0, output: 50, cacheRead: 0, cacheWrite: 0, reasoning: 0, other: 0 },
    });
    expect(rows[1]).toMatchObject({
      tool: "codex",
      model: "gpt-6.2-sol",
      cost: 3,
      tokens: { input: 100, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, other: 0 },
    });
  });

  it("maps legacy-unpartitioned reasoning_output_tokens into tokens.other instead of tokens.reasoning", () => {
    const rows = buildUsageViewRows([
      makeRecord({
        date: "2026-11-01",
        agent: LEGACY_TOOL,
        input_tokens: 100,
        output_tokens: 200,
        reasoning_output_tokens: 300,
        cost_usd: 5,
        model_breakdown: [{ model: "claude-sonnet-5", cost_usd: 4 }],
      }),
    ]);

    const unattributed = rows.find((r) => r.model === "");
    const attributed = rows.find((r) => r.model === "claude-sonnet-5");
    expect(attributed).toMatchObject({ cost: 4 });
    expect(totalTokens(attributed!.tokens)).toBe(0);
    expect(unattributed).toMatchObject({
      tool: LEGACY_TOOL,
      cost: 1,
      tokens: { input: 100, output: 200, reasoning: 0, other: 300, cacheRead: 0, cacheWrite: 0 },
    });
  });

  it("ignores negative, NaN, and malformed breakdown entries safely", () => {
    const rows = buildUsageViewRows([
      makeRecord({
        date: "2026-11-25",
        agent: "claude",
        input_tokens: -50,
        output_tokens: "not-a-number",
        cost_usd: 1,
        model_breakdown: [
          null as unknown as Record<string, unknown>,
          { model: "claude-opus-5-5", cost_usd: 1 },
        ],
      }),
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      model: "claude-opus-5-5",
      cost: 1,
      tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, other: 0 },
    });
  });
});

describe("summarizeUsage and rankTools", () => {
  const sampleRows = buildUsageViewRows([
    makeRecord({
      date: "2026-11-25",
      agent: "claude",
      input_tokens: 1000,
      output_tokens: 500,
      cache_creation_tokens: 200,
      cache_read_tokens: 8300,
      cost_usd: 12.5,
      model_breakdown: [
        {
          model: "claude-opus-5-5",
          input_tokens: 1000,
          output_tokens: 500,
          cache_creation_tokens: 200,
          cache_read_tokens: 8300,
          cost_usd: 12.5,
        },
      ],
    }),
    makeRecord({
      date: "2026-11-24",
      agent: "codex",
      input_tokens: 2000,
      output_tokens: 1000,
      reasoning_output_tokens: 500,
      cache_read_tokens: 16500,
      cost_usd: 30,
      model_breakdown: [
        {
          model: "gpt-6.2-sol",
          input_tokens: 2000,
          output_tokens: 1000,
          reasoning_output_tokens: 500,
          cache_read_tokens: 16500,
          cost_usd: 29.997,
        },
      ],
    }),
  ]);

  it("computes totals, cache hit rate, tool/model shares, and retains sub-half-cent unattributed costs", () => {
    const summary = summarizeUsage(sampleRows, {
      start: "2026-11-23",
      end: "2026-11-25",
      metric: "cost",
    });

    expect(summary.cost).toBeCloseTo(42.5, 6);
    expect(summary.totalTokens).toBe(30_000);
    expect(summary.activeDays).toBe(2);
    // cacheRead = 8300 + 16500 = 24800; allInput = 3000 + 24800 + 200 = 28000
    expect(summary.cacheHitRate).toBeCloseTo(24_800 / 28_000, 6);
    expect(summary.days.map((d) => d.date)).toEqual(["2026-11-23", "2026-11-24", "2026-11-25"]);
    expect(summary.days[0]).toEqual({ date: "2026-11-23", cost: 0, totalTokens: 0, byTool: new Map() });

    expect(summary.models.map((m) => m.model)).toEqual(["gpt-6.2-sol", "claude-opus-5-5", ""]);
    expect(summary.models[2]?.cost).toBeCloseTo(0.003, 6);
    expect(modelTableRows(summary, "cost").map((m) => m.model)).toEqual(["gpt-6.2-sol", "claude-opus-5-5"]);
    expect(summary.tools.map((t) => t.tool)).toEqual(["codex", "claude"]);
    expect(summary.tools[0]?.costShare).toBeCloseTo(30 / 42.5, 6);
  });

  it("conserves stored costs and tokens across tools, days, and models", () => {
    const records = [
      makeRecord({ cost_usd: "0.000001" }),
      makeRecord({
        input_tokens: 14,
        cost_usd: 1.25,
        model_breakdown: [{ model: "opus", input_tokens: 10, cost_usd: 1 }],
      }),
      makeRecord({ agent: "codex", output_tokens: 5, cost_usd: 2 }),
      makeRecord({
        date: "2026-11-21", agent: LEGACY_TOOL, reasoning_output_tokens: 7, cost_usd: 4,
      }),
    ];
    const rows = buildUsageViewRows(records);
    expect(buildUsageViewRows(records.slice(0, 1))).toEqual([
      expect.objectContaining({ model: "", cost: 0.000001 }),
    ]);
    const summary = summarizeUsage(rows, { start: "2026-11-20", end: "2026-11-21", metric: "cost" });
    const storedCost = records.reduce((sum, row) => sum + Number(row.cost_usd), 0);
    const storedTokens = records.reduce((sum, row) =>
      sum + Number(row.input_tokens) + Number(row.output_tokens) + Number(row.reasoning_output_tokens), 0);

    for (const group of [[summary], summary.tools, summary.days, summary.models]) {
      expect(group.reduce((sum, row) => sum + row.cost, 0)).toBeCloseTo(storedCost, 9);
      expect(group.reduce((sum, row) => sum + row.totalTokens, 0)).toBe(storedTokens);
    }
  });

  it("combines cost-only remainders across tools when they reach half a cent", () => {
    const rows = buildUsageViewRows([
      makeRecord({ cost_usd: 0.998, model_breakdown: [{ model: "opus", cost_usd: 0.994 }] }),
      makeRecord({ agent: "codex", cost_usd: 1.002, model_breakdown: [{ model: "gpt", cost_usd: 0.998 }] }),
    ]);
    const summary = summarizeUsage(rows, { start: "2026-11-20", end: "2026-11-20", metric: "cost" });
    const visible = modelTableRows(summary, "cost");
    expect(visible.map((row) => row.model)).toEqual(["gpt", "opus", ""]);
    expect(visible[2]).toMatchObject({ tool: null, totalTokens: 0 });
    expect(visible[2]?.cost).toBeCloseTo(0.008, 9);
    expect(visible[2]?.costShare).toBeCloseTo(0.004, 9);
    expect(visible.reduce((sum, row) => sum + Number(formatCurrency(row.cost)), 0)).toBe(2);
  });

  it.each([
    {
      records: [makeRecord({ cost_usd: 0.015, model_breakdown: [{ model: "opus", cost_usd: 0.010 }] })],
      tool: "claude",
    },
    {
      records: [makeRecord({ cost_usd: 0.0025 }), makeRecord({ agent: "codex", cost_usd: 0.0025 })],
      tool: null,
    },
  ])("keeps unattributed cost at the half-cent boundary (tool $tool)", ({ records, tool }) => {
    const summary = summarizeUsage(buildUsageViewRows(records), {
      start: "2026-11-20", end: "2026-11-20", metric: "cost",
    });
    const remainder = modelTableRows(summary, "cost").find((row) => row.model === "");
    expect(remainder).toMatchObject({ tool });
    expect(remainder?.cost).toBe(0.005);
    expect(formatCurrency(remainder!.cost)).toBe("0.01");
  });

  it("allocates every microdollar of sub-half-cent spend to its five models", () => {
    const rows = buildUsageViewRows([makeRecord({
      cost_usd: "0.004999",
      model_breakdown: [0.001, 0.001, 0.001, 0.001, 0.000999].map((cost_usd, index) => ({
        model: `model-${index}`, cost_usd,
      })),
    })]);
    expect(rows).toHaveLength(5);
    expect(rows.some((row) => row.model === "")).toBe(false);

    const summary = summarizeUsage(rows, { start: "2026-11-20", end: "2026-11-20", metric: "cost" });
    expect(summary.cost).toBe(0.004999);
    expect(formatCurrency(summary.cost)).toBe("0.00");
  });

  it("rounds a half cent identically in the headline and model table across devices", () => {
    const options = { start: "2026-11-20", end: "2026-11-20", metric: "cost" } as const;
    const devices = [0.000004, 0.004996].map((cost_usd) => makeRecord({
      cost_usd,
      model_breakdown: [{ model: "shared-model", cost_usd }],
    }));
    const summary = summarizeUsage(buildUsageViewRows(devices), options);
    const [row] = modelTableRows(summary, "cost");
    expect(row?.cost).toBe(0.005);
    expect(formatCurrency(row!.cost)).toBe("0.01");

    const separateRows = devices.map((device, index) => ({
      ...device,
      agent: index === 0 ? "claude" : "codex",
      model_breakdown: null,
    }));
    const combined = summarizeUsage(buildUsageViewRows(separateRows), options);
    expect(modelTableRows(combined, "cost")).toEqual([
      { tool: null, model: "", cost: 0.005, totalTokens: 0, costShare: 1, tokenShare: 0 },
    ]);
    for (const result of [summary, combined]) {
      expect(result.cost).toBe(0.005);
      expect(result.days[0]?.cost).toBe(0.005);
      expect(formatCurrency(result.cost)).toBe("0.01");
    }
  });

  it("sorts tied tools and models by code unit", () => {
    const rows = buildUsageViewRows(["Ångström", "Zeta"].map((name) =>
      makeRecord({ agent: name, cost_usd: 1, model_breakdown: [{ model: name, cost_usd: 1 }] }),
    ));
    const summary = summarizeUsage(rows, { start: "2026-11-20", end: "2026-11-20", metric: "cost" });
    expect(rows.map((row) => row.model)).toEqual(["Zeta", "Ångström"]);
    expect(rankTools(rows)).toEqual(["Zeta", "Ångström"]);
    expect(summary.tools.map((row) => row.tool)).toEqual(["Zeta", "Ångström"]);
    expect(summary.models.map((row) => row.model)).toEqual(["Zeta", "Ångström"]);
  });

  it("treats inherited property names as custom tools", () => {
    const tools = ["toString", "constructor", "__proto__", "valueOf"];
    const rows = buildUsageViewRows(tools.map((agent) => makeRecord({ agent, cost_usd: 1, input_tokens: 2 })));
    const summary = summarizeUsage(rows, { start: "2026-11-20", end: "2026-11-20", metric: "cost" });
    const colors = toolColors(tools);
    for (const tool of tools) {
      expect(toolLabel(tool)).toBe(tool);
      expect(colors.get(tool)).toEqual(expect.any(String));
      expect(rows).toContainEqual(expect.objectContaining({ tool, cost: 1 }));
      expect(summary.days[0]?.byTool.get(tool)).toEqual({ cost: 1, totalTokens: 2 });
    }
    expect(summary.tools).toHaveLength(4);
    expect(summary.models).toHaveLength(4);
    expect(summary.cost).toBe(4);
    expect(summary.totalTokens).toBe(8);
  });

  it("filters by tool and returns null cacheHitRate when there is no input", () => {
    const filtered = summarizeUsage(sampleRows, {
      start: "2026-11-23",
      end: "2026-11-25",
      metric: "tokens",
      tool: "claude",
    });
    expect(filtered.cost).toBeCloseTo(12.5, 6);
    expect(filtered.tools).toHaveLength(1);
    expect(filtered.tools[0]?.tool).toBe("claude");

    const empty = summarizeUsage(sampleRows, {
      start: "2026-11-01",
      end: "2026-11-03",
      metric: "cost",
    });
    expect(empty.cost).toBe(0);
    expect(empty.totalTokens).toBe(0);
    expect(empty.activeDays).toBe(0);
    expect(empty.cacheHitRate).toBeNull();
  });

  it("ranks tools by total cost descending with alphabetical tie-breaking", () => {
    expect(rankTools(sampleRows)).toEqual(["codex", "claude"]);
    const tied = buildUsageViewRows([
      makeRecord({ agent: "pi", cost_usd: 5 }),
      makeRecord({ agent: "droid", cost_usd: 5 }),
    ]);
    expect(rankTools(tied)).toEqual(["droid", "pi"]);
  });
});

describe("loadUsageView", () => {
  const earlierDate = "2026-11-24";
  const boundaryDate = "2026-11-25";
  const nextDate = "2026-11-26";

  function deviceRow(date: string, device_id: string, agent = "claude") {
    return {
      ...makeRecord({
        date, agent, cost_usd: 1, input_tokens: 10,
        model_breakdown: [{ model: device_id, cost_usd: 1, input_tokens: 10 }],
      }),
      device_id,
    };
  }

  function devices(date: string, count: number) {
    return Array.from({ length: count }, (_, index) =>
      deviceRow(date, String(index).padStart(3, "0")));
  }

  async function loadAcrossWrite(
    initial: ReturnType<typeof deviceRow>[],
    updated: ReturnType<typeof deviceRow>[],
    expected: ReturnType<typeof deviceRow>[],
    queryCount: number,
    { writeAtRequest = 2, repeatWrite = false } = {},
  ) {
    const db = mockUsageDb(initial, updated, writeAtRequest, repeatWrite);
    const result = await readUsage(db.client);
    expect(db.fetch).toHaveBeenCalledTimes(queryCount);
    expect(result.rows).toEqual(buildUsageViewRows(expected));
    return result;
  }

  function mockUsageDb(
    initial: ReturnType<typeof deviceRow>[],
    updated: ReturnType<typeof deviceRow>[],
    writeAtRequest: number,
    repeatWrite: boolean,
  ) {
    let request = 0;
    let version = 0;
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      request += 1;
      if (request === writeAtRequest || (repeatWrite && url.searchParams.has("device_id"))) version += 1;
      expect(url.searchParams.getAll("user_id")).toEqual(["eq.user-1"]);
      if (url.pathname === "/rest/v1/daily_usage") {
        expect([`eq.${earlierDate}`, `eq.${boundaryDate}`]).toContain(url.searchParams.get("date"));
        expect(url.searchParams.get("select")).toBe("updated_at");
        return Response.json([{ updated_at: new Date(Date.UTC(2026, 10, 25, 12, 0, version)).toISOString() }]);
      }
      expect(url.pathname).toBe("/rest/v1/usage_agent_daily");
      expect(url.searchParams.has("offset")).toBe(false);
      expect(url.searchParams.get("limit")).toBe("500");
      expect(url.searchParams.get("select")?.split(",")).toContain("device_id");

      const snapshot = version === 0 ? initial : updated;
      const filters = [...url.searchParams.entries()].filter(([key]) =>
        key === "date" || key === "device_id" || key === "agent");
      const order = url.searchParams.get("order")!.split(",").map((clause) =>
        clause.split(".")[0] as "date" | "device_id" | "agent");
      const rows = snapshot.filter((row) => filters.every(([key, filter]) => {
        const dot = filter.indexOf(".");
        const operator = filter.slice(0, dot);
        const value = filter.slice(dot + 1);
        const field = row[key as "date" | "device_id" | "agent"];
        if (operator === "eq") return field === value;
        if (operator === "gte") return field >= value;
        expect(operator).toBe("gt");
        return field > value;
      })).sort((a, b) => {
        for (const key of order) {
          if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1;
        }
        return 0;
      });
      return Response.json(rows.slice(0, 500));
    });
    const client = createClient("http://localhost:54321", "test-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch },
    });
    return { client, fetch };
  }

  async function readUsage(db: SupabaseClient) {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-11-25T12:00:00Z"));
      return await loadUsageView(db, "user-1", "UTC");
    } finally {
      vi.useRealTimers();
    }
  }

  it("reads a trusted sync replacement from one snapshot on the boundary date", async () => {
    const earlier = devices(earlierDate, 499);
    const tomorrow = deviceRow(nextDate, "500");
    const legacy = deviceRow(boundaryDate, "499", LEGACY_TOOL);
    const replacement = deviceRow(boundaryDate, "499");
    const updated = [...earlier, replacement, tomorrow];
    const result = await loadAcrossWrite([...earlier, legacy, tomorrow], updated, updated, 2);

    const boundary = result.rows.filter((row) => row.date === boundaryDate);
    expect(boundary.map((row) => row.tool)).toEqual(["claude"]);
    expect(boundary.reduce((sum, row) => sum + row.cost, 0)).toBe(1);
    expect(boundary.reduce((sum, row) => sum + totalTokens(row.tokens), 0)).toBe(10);
    expect(result.end).toBe(nextDate);
  });

  it("preserves the complete earlier snapshot when a backfill lands behind the date cursor", async () => {
    const initial = [...devices(earlierDate, 499), ...devices(boundaryDate, 2)];
    const updated = [...initial, deviceRow(earlierDate, "backfill")];
    await loadAcrossWrite(initial, updated, initial, 2);
    await loadAcrossWrite(updated, updated, updated, 6, { writeAtRequest: Infinity });
  });

  it("re-reads page one after a device is deleted before the day version check", async () => {
    const initial = devices(boundaryDate, 501);
    const updated = initial.slice(1);
    await loadAcrossWrite(initial, updated, updated, 6);
  });

  it("re-reads page one after an earlier insert and a boundary device replacement", async () => {
    const initial = devices(boundaryDate, 501);
    initial[499] = deviceRow(boundaryDate, "499", LEGACY_TOOL);
    const updated = [...devices(boundaryDate, 501), deviceRow(boundaryDate, "000-extra")];
    await loadAcrossWrite(initial, updated, updated, 6);
  });

  it("retries when reconciliation moves an already-read row ahead of the device cursor", async () => {
    const initial = devices(boundaryDate, 501);
    const updated = [...initial.slice(1), deviceRow(boundaryDate, "501")];
    const result = await loadAcrossWrite(initial, updated, updated, 10, { writeAtRequest: 4 });
    expect(result.rows).toHaveLength(501);
  });

  it("retries when an authoritative correction replaces 501 agents with two", async () => {
    const initial = Array.from({ length: 501 }, (_, index) =>
      deviceRow(boundaryDate, "000", String(index).padStart(3, "0")));
    const updated = [deviceRow(boundaryDate, "000", "claude"), deviceRow(boundaryDate, "000", "codex")];
    const result = await loadAcrossWrite(initial, updated, updated, 10, { writeAtRequest: 4 });
    expect(result.rows).toHaveLength(2);
  });

  it("rejects the read after three attempts with persistent writes", async () => {
    const rows = devices(boundaryDate, 501);
    const { client, fetch } = mockUsageDb(rows, rows, Infinity, true);
    await expect(readUsage(client)).rejects.toThrow("Unable to load usage view (concurrent usage update)");
    expect(fetch).toHaveBeenCalledTimes(13);
  });

  it("drains a dotted Unicode agent boundary before the next device and date", async () => {
    const rows = [
      ...Array.from({ length: 499 }, (_, index) =>
        deviceRow(boundaryDate, "000", String(index).padStart(3, "0"))),
      deviceRow(boundaryDate, "000", "499.foo,bar (Å)"),
      deviceRow(boundaryDate, "000", "500"),
      deviceRow(boundaryDate, "001"),
      deviceRow(nextDate, "000"),
    ];
    await loadAcrossWrite(rows, rows, rows, 7, { writeAtRequest: Infinity });
  });

  it("throws when Supabase returns an error", async () => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      gte: () => chain,
      order: () => chain,
      limit: async () => ({ data: null, error: { message: "boom" } }),
    };
    const db = { from: () => chain } as unknown as SupabaseClient;

    await expect(loadUsageView(db, "user-1", "UTC")).rejects.toThrow(
      "Unable to load usage view (boom)",
    );
  });
});

describe("usage-tools and formatPercent", () => {
  it("disambiguates distinct tool IDs with a shared display label", () => {
    expect(toolLabels(["codex", "Codex", "claude"])).toEqual(new Map([
      ["codex", "Codex (codex)"],
      ["Codex", "Codex (Codex)"],
      ["claude", "Claude Code"],
    ]));
  });

  it("reserves the All tools control and literal labels before disambiguating", () => {
    const labels = toolLabels(["codex", "Codex", "Codex (codex)", "All tools"]);
    expect(new Set(labels.values()).size).toBe(4);
    expect([...labels.values()]).not.toContain("All tools");
    expect(labels.get("Codex (codex)")).toBe("Codex (codex)");
    expect(labels.get("codex")).toBe("Codex (codex) #2");
  });

  it("maps known tool labels and assigns stable colors", () => {
    expect(toolLabel("claude")).toBe("Claude Code");
    expect(toolLabel(LEGACY_TOOL)).toBe("Earlier syncs");
    expect(toolLabel("custom-tool")).toBe("custom-tool");

    const colors = toolColors(["claude", "codex", LEGACY_TOOL, "pi"]);
    expect(colors.get("claude")).toBe("var(--color-accent)");
    expect(colors.get("codex")).toBe("var(--color-foreground)");
    expect(colors.get(LEGACY_TOOL)).toContain("color-mix");
    expect(colors.get("pi")).toBe("var(--color-secondary-blue)");
  });

  it("formats percentages cleanly", () => {
    expect(formatPercent(0)).toBe("0%");
    expect(formatPercent(1)).toBe("100%");
    expect(formatPercent(0.752)).toBe("75.2%");
    expect(formatPercent(0.5)).toBe("50%");
  });
});
