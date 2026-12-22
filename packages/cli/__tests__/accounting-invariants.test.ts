import { describe, expect, it, vi } from "vitest";
import { parseAgentUsageComponent } from "@straude/shared/usage-protocol";
import { toWireAgent } from "../src/lib/usage-agent.js";
import { resolvePushDateRange } from "../src/commands/push.js";
import { assertSupportedNodeRuntime, CliArgumentError, parseCliArgs } from "../src/lib/args.js";
import {
  CCUSAGE_MIN_VERSION,
  PricingUnavailableError,
  parseCcusageOutput,
} from "../src/lib/ccusage.js";

function makeRawCcusage(models: Array<{
  agent: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  reasoningOutputTokens?: number;
  cacheCreationTokens?: number;
  cacheReadTokens?: number;
  costUSD: number;
}>) {
  const byAgent = new Map<string, typeof models>();
  for (const m of models) {
    const list = byAgent.get(m.agent) ?? [];
    list.push(m);
    byAgent.set(m.agent, list);
  }
  const agents = [...byAgent.entries()].map(([agent, rows]) => {
    const inputTokens = rows.reduce((s, r) => s + r.inputTokens, 0);
    const outputTokens = rows.reduce((s, r) => s + r.outputTokens, 0);
    const reasoningOutputTokens = rows.reduce((s, r) => s + (r.reasoningOutputTokens ?? 0), 0);
    const cacheCreationTokens = rows.reduce((s, r) => s + (r.cacheCreationTokens ?? 0), 0);
    const cacheReadTokens = rows.reduce((s, r) => s + (r.cacheReadTokens ?? 0), 0);
    const totalTokens = inputTokens + outputTokens + reasoningOutputTokens + cacheCreationTokens + cacheReadTokens;
    const costUSD = rows.reduce((s, r) => s + r.costUSD, 0);
    return {
      agent,
      modelsUsed: rows.map((r) => r.model),
      inputTokens,
      outputTokens,
      cacheCreationTokens,
      cacheReadTokens,
      totalTokens,
      totalCost: costUSD,
      modelBreakdowns: rows.map((r) => {
        const reasoning = r.reasoningOutputTokens ?? 0;
        const cc = r.cacheCreationTokens ?? 0;
        const cr = r.cacheReadTokens ?? 0;
        return {
          modelName: r.model,
          inputTokens: r.inputTokens,
          outputTokens: r.outputTokens,
          reasoningOutputTokens: reasoning,
          cacheCreationTokens: cc,
          cacheReadTokens: cr,
          totalTokens: r.inputTokens + r.outputTokens + reasoning + cc + cr,
          cost: r.costUSD,
        };
      }),
    };
  });
  return JSON.stringify({
    daily: [
      {
        date: "2026-07-09",
        metadata: { agents: agents.map((a) => a.agent) },
        modelsUsed: agents.flatMap((a) => a.modelsUsed),
        inputTokens: agents.reduce((s, a) => s + a.inputTokens, 0),
        outputTokens: agents.reduce((s, a) => s + a.outputTokens, 0),
        cacheCreationTokens: agents.reduce((s, a) => s + a.cacheCreationTokens, 0),
        cacheReadTokens: agents.reduce((s, a) => s + a.cacheReadTokens, 0),
        totalTokens: agents.reduce((s, a) => s + a.totalTokens, 0),
        totalCost: agents.reduce((s, a) => s + a.totalCost, 0),
        modelBreakdowns: agents.flatMap((a) => a.modelBreakdowns),
        agents,
      },
    ],
  });
}

describe("CLI pricing and token conservation invariants", () => {
  it("keeps a priced model when another agent reports it without a price", () => {
    const raw = JSON.parse(makeRawCcusage([
      { agent: "first", model: "x", inputTokens: 1, outputTokens: 0, costUSD: 0 },
      { agent: "second", model: "x", inputTokens: 2, outputTokens: 0, costUSD: 1 },
      { agent: "second", model: "y", inputTokens: 3, outputTokens: 0, costUSD: 0 },
    ]));
    const daily = raw.daily[0];
    daily.modelsUsed = ["x", "y"];
    daily.modelBreakdowns.shift();
    daily.modelBreakdowns[0].inputTokens = daily.modelBreakdowns[0].totalTokens = 3;
    const day = parseCcusageOutput(JSON.stringify(raw), { version: CCUSAGE_MIN_VERSION }).data[0]!;
    expect(day.totalTokens).toBe(2);
    expect(day.models).toEqual(["x"]);
    expect(day.modelBreakdown).toMatchObject([{ model: "x", totalTokens: 2, cost_usd: 1 }]);
    expect(parseAgentUsageComponent(toWireAgent(day.agentBreakdown[0]!)).ok).toBe(true);
  });

  it("fails closed when a first-party Claude or Codex model has tokens and zero cost", () => {
    const unpricedClaude = makeRawCcusage([
      { agent: "claude", model: "claude-opus-4-7", inputTokens: 1000, outputTokens: 500, costUSD: 0 },
    ]);
    expect(() =>
      parseCcusageOutput(unpricedClaude, { version: CCUSAGE_MIN_VERSION, pricingMode: "online" }),
    ).toThrow(PricingUnavailableError);

    const unpricedCodex = makeRawCcusage([
      { agent: "codex", model: "gpt-5.7", inputTokens: 1000, outputTokens: 500, costUSD: 0 },
    ]);
    expect(() =>
      parseCcusageOutput(unpricedCodex, { version: CCUSAGE_MIN_VERSION, pricingMode: "online" }),
    ).toThrow(PricingUnavailableError);
  });

  it("skips unpriced third-party models on Claude/Codex while conserving priced totals and reasoning tokens", () => {
    const mixed = makeRawCcusage([
      {
        agent: "codex",
        model: "gpt-5.4",
        inputTokens: 1000,
        outputTokens: 400,
        reasoningOutputTokens: 200,
        costUSD: 2.5,
      },
      {
        agent: "codex",
        model: "kimi-fast-latest",
        inputTokens: 9000,
        outputTokens: 3000,
        costUSD: 0,
      },
    ]);

    const parsed = parseCcusageOutput(mixed, {
      version: CCUSAGE_MIN_VERSION,
      pricingMode: "online",
    });

    expect(parsed.data).toHaveLength(1);
    const day = parsed.data[0]!;
    expect(day.models).toEqual(["gpt-5.4"]);
    expect(day.inputTokens).toBe(1000);
    expect(day.outputTokens).toBe(400);
    expect(day.reasoningOutputTokens).toBe(200);
    expect(day.totalTokens).toBe(1600);
    expect(day.costUSD).toBeCloseTo(2.5, 10);

    const agent = day.agentBreakdown[0]!;
    expect(agent.totalTokens).toBe(day.totalTokens);
    expect(agent.modelBreakdown).toHaveLength(1);
    expect(agent.modelBreakdown[0]!.reasoningOutputTokens).toBe(200);
    expect(agent.modelBreakdown[0]!.totalTokens).toBe(1600);
  });
});

describe("CLI push date-range and argument invariants", () => {
  const today = new Date(2026, 6, 9); // local 2026-07-09

  it("rejects future dates and dates older than the 30-day backfill window", () => {
    expect(
      resolvePushDateRange({
        today,
        options: { date: "2026-07-10" },
        shouldRunMigrationBackfill: false,
      }),
    ).toMatchObject({ ok: false });

    expect(
      resolvePushDateRange({
        today,
        options: { date: "2026-06-08" }, // 31 days ago
        shouldRunMigrationBackfill: false,
      }),
    ).toMatchObject({ ok: false });

    expect(
      resolvePushDateRange({
        today,
        options: { date: "2026-06-09" }, // exactly 30 days ago
        shouldRunMigrationBackfill: false,
      }),
    ).toMatchObject({ ok: true, mode: "explicit_date" });

    expect(
      resolvePushDateRange({
        today,
        options: {},
        shouldRunMigrationBackfill: false,
      }),
    ).toMatchObject({ ok: true, mode: "first_sync" });
  });

  it("rejects mutually exclusive flags, --flag=value syntax, and misplaced subcommand flags", () => {
    expect(() => parseCliArgs(["push", "--date", "2026-07-09", "--days", "3"])).toThrow(
      CliArgumentError,
    );
    expect(() => parseCliArgs(["push", "--days=3"])).toThrow(CliArgumentError);
    expect(() => parseCliArgs(["--dry-run", "--auto"])).toThrow(CliArgumentError);
    expect(() => parseCliArgs(["push", "--auto", "--dry-run"])).toThrow(CliArgumentError);
    expect(() => parseCliArgs(["status", "--days", "3"])).toThrow(CliArgumentError);
    expect(() => parseCliArgs(["workspace", "connect", "11111111-1111-4111-8111-111111111111"])).not.toThrow();
    expect(() => parseCliArgs(["--auto", "hooks", "status"])).toThrow(CliArgumentError);
    expect(() => parseCliArgs(["--time", "10:30"])).toThrow(CliArgumentError);
    expect(() => parseCliArgs(["--auto", "hooks", "--time", "10:30"])).toThrow(CliArgumentError);
    expect(() => parseCliArgs(["push", "--work-only"])).toThrow(CliArgumentError);
  });
});

it.each(["20.0.0", "20.19.9", "21.7.3", "22.0.0", "22.21.9", "22.22.0-rc.1"])("rejects unsupported Node.js %s", version => {
  expect(() => assertSupportedNodeRuntime(version)).toThrow(CliArgumentError);
});

it.each(["20.20.0", "20.20.1", "22.22.0", "24.0.0"])("accepts supported Node.js %s", version => {
  expect(() => assertSupportedNodeRuntime(version)).not.toThrow();
});

it.each([undefined, "2026-07-08"])("displays seven calendar days including gaps ending on %s or UTC today", async window_end => {
  const { renderToString } = await import("ink");
  const { createElement } = await import("react");
  const { PushSummary } = await import("../src/components/PushSummary.js");
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2026-07-09T00:15:00Z"));
    const output = renderToString(createElement(PushSummary, { dashboard: {
      username: null, streak: 0, level: null, leaderboard: null, window_end, week_cost: window_end ? 24 : 5, prev_week_cost: 0,
      daily: [
        { date: "2026-07-02", cost_usd: 19 },
        { date: "2026-07-03", cost_usd: 2 },
        { date: "2026-07-07", cost_usd: 3 },
      ],
    } }));
    if (window_end) expect(output).toMatch(/Thu.*\$19\.00/);
    else expect(output).not.toContain("$19.00");
    expect(output.match(/\$0\.00/g)).toHaveLength(window_end ? 4 : 5);
    expect(output).toMatch(/Fri.*\$2\.00/);
    expect(output).toMatch(/Tue.*\$3\.00/);
  } finally {
    vi.useRealTimers();
  }
});

it("shows the ranked cost alongside the separate weekly chart total", async () => {
  const { renderToString } = await import("ink");
  const { createElement } = await import("react");
  const { PushSummary } = await import("../src/components/PushSummary.js");
  for (const cost of [0, 7, undefined]) {
    const output = renderToString(createElement(PushSummary, { dashboard: {
      username: "member", streak: 0, level: null, week_cost: 5, prev_week_cost: 0, daily: [],
      leaderboard: { rank: 1, total_users: 1, above: [], below: [], cost },
    } }));
    expect(output).toContain("$5.00 this week");
    expect(output.split("\n").find(line => line.includes("#1"))).toContain(`$${cost ?? 5}.00`);
  }
});
