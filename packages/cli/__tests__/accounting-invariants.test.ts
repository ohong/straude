import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { parseAgentUsageComponent } from "@straude/shared/usage-protocol";
import { toWireAgent } from "../src/lib/usage-agent.js";
import { resolvePushDateRange } from "../src/commands/push.js";
import { assertSupportedNodeRuntime, CliArgumentError, parseCliArgs } from "../src/lib/args.js";
import {
  CCUSAGE_MIN_VERSION,
  PricingUnavailableError,
  mergeLocalUsage,
  parseCcusageOutput,
} from "../src/lib/ccusage.js";
import {
  collectAntigravityUsage,
  collectGeminiCliUsage,
  collectLocalUsageAsync,
  collectOpenCodeUsage,
  detectLocalSources,
  estimateLocalModelCostUsd,
  formatDetectedSources,
} from "../src/lib/local-collectors.js";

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

describe("local Antigravity, Gemini CLI, and OpenCode collectors", () => {
  it("collects synthetic fixtures conservatively without leaking prompt content or corrupting Claude/Codex", async () => {
    const home = mkdtempSync(join(tmpdir(), "straude-local-collectors-"));
    try {
      const secretPrompt = "TOP_SECRET_PROMPT_DO_NOT_UPLOAD_987654";

      // 1. Antigravity transcript fixture (both standard brain and T3 ACP brain, with duplicate step)
      const agLogsDir = join(home, ".gemini", "antigravity", "brain", "conv-1", ".system_generated", "logs");
      const t3LogsDir = join(home, ".t3", "userdata", "providers", "antigravity", "acct1", "antigravity-acp", "brain", "conv-2", ".system_generated", "logs");
      mkdirSync(agLogsDir, { recursive: true });
      mkdirSync(t3LogsDir, { recursive: true });
      writeFileSync(join(agLogsDir, "transcript.jsonl"), [
        JSON.stringify({ type: "USER_INPUT", step_index: 0, created_at: "2026-07-09T10:00:00Z", content: secretPrompt }),
        JSON.stringify({ type: "PLANNER_RESPONSE", step_index: 1, created_at: "2026-07-09T10:01:00Z", model: "gemini-4-neon-high", input_tokens: 1000, cache_read_tokens: 500, output_tokens: 200, content: secretPrompt, thinking: secretPrompt }),
        // Duplicate step_index must be deduplicated
        JSON.stringify({ type: "PLANNER_RESPONSE", step_index: 1, created_at: "2026-07-09T10:01:00Z", model: "gemini-4-neon-high", input_tokens: 1000, cache_read_tokens: 500, output_tokens: 200 }),
      ].join("\n"));
      writeFileSync(join(t3LogsDir, "transcript.jsonl"), JSON.stringify({
        type: "PLANNER_RESPONSE",
        step_index: 2,
        created_at: "2026-07-09T11:00:00Z",
        model: "claude-sonnet-4-6-high",
        input_tokens: 100_000,
        cache_read_tokens: 50_000,
        output_tokens: 10_000,
        content: secretPrompt,
      }) + "\n");

      // 2. Gemini CLI fixture (cached input subset of input + thoughts)
      const geminiChats = join(home, ".gemini", "tmp", "proj-a", "chats");
      mkdirSync(geminiChats, { recursive: true });
      writeFileSync(join(geminiChats, "session-1.json"), JSON.stringify({
        sessionId: "gem-1",
        messages: [
          { id: "u1", type: "user", timestamp: "2026-07-09T12:00:00Z", content: secretPrompt },
          { id: "m1", type: "gemini", model: "gemini-2.5-pro", timestamp: "2026-07-09T12:00:05Z", content: secretPrompt, tokens: { input: 1000, output: 100, cached: 200, thoughts: 50, total: 1150 } },
        ],
      }));

      // 3. OpenCode legacy JSON fixture (recorded cost + uncatalogued free model)
      const ocMessages = join(home, ".local", "share", "opencode", "storage", "message", "sess-1");
      mkdirSync(ocMessages, { recursive: true });
      writeFileSync(join(ocMessages, "msg-1.json"), JSON.stringify({
        id: "msg-1",
        role: "assistant",
        content: secretPrompt,
        model: { id: "mistral-5-flash" },
        cost: 0.25,
        tokens: { input: 2000, output: 500, reasoning: 0, cache: { read: 1000, write: 0 } },
        time: { created: Date.parse("2026-07-09T13:00:00Z") },
      }));
      writeFileSync(join(ocMessages, "msg-2.json"), JSON.stringify({
        id: "msg-2",
        role: "assistant",
        content: secretPrompt,
        modelID: "deepseek-v4.1-flash-free",
        cost: 0,
        tokens: { input: 4000, output: 1000, reasoning: 0, cache: { read: 0, write: 0 } },
        time: { created: Date.parse("2026-07-09T13:05:00Z") },
      }));

      const env: NodeJS.ProcessEnv = { HOME: home };
      const opts = { sinceDate: "2026-07-09", untilDate: "2026-07-09", timezone: "UTC", env, homeDir: home };

      // Source detection
      const detected = detectLocalSources({ env, homeDir: home });
      expect(formatDetectedSources(detected)).toBe("Antigravity, Gemini CLI, OpenCode");

      // Conservative pricing checks
      expect(estimateLocalModelCostUsd("gemini-4-neon-high", { inputTokens: 1_000_000, outputTokens: 100_000, reasoningOutputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0 })).toBe(4.5);
      expect(estimateLocalModelCostUsd("deepseek-v4.1-flash-free", { inputTokens: 1_000_000, outputTokens: 100_000, reasoningOutputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0 })).toBe(0);
      expect(estimateLocalModelCostUsd("gemini-2.5-pro", { inputTokens: 800, outputTokens: 100, reasoningOutputTokens: 50, cacheCreationTokens: 0, cacheReadTokens: 200 })).toBeGreaterThan(0);

      // Individual collectors
      const ag = collectAntigravityUsage(opts).get("2026-07-09")!;
      expect(ag.totalTokens).toBe(161_700);
      expect(ag.models).toEqual(["claude-sonnet-4-6-high", "gemini-4-neon-high"]);
      expect(ag.modelBreakdown.find((m) => m.model === "gemini-4-neon-high")!.cost_usd).toBeCloseTo(0.006075, 9);
      expect(ag.modelBreakdown.find((m) => m.model === "claude-sonnet-4-6-high")!.cost_usd).toBeCloseTo(0.465, 6);

      const gem = collectGeminiCliUsage(opts).get("2026-07-09")!;
      expect(gem).toMatchObject({ inputTokens: 800, outputTokens: 100, cacheReadTokens: 200, reasoningOutputTokens: 50, totalTokens: 1150 });

      const oc = (await collectOpenCodeUsage(opts)).get("2026-07-09")!;
      expect(oc.totalTokens).toBe(8500);
      expect(oc.costUSD).toBeCloseTo(0.25, 10);

      // Merge into Claude/Codex ccusage output: preserves Claude/Codex exactly,
      // passes protocol v2 validation, and never leaks prompt text.
      const baseCcusage = parseCcusageOutput(
        makeRawCcusage([
          { agent: "claude", model: "claude-opus-4-6", inputTokens: 1000, outputTokens: 500, costUSD: 1.5 },
        ]),
        { version: CCUSAGE_MIN_VERSION, pricingMode: "online" },
      );
      const local = await collectLocalUsageAsync(opts);
      const merged = mergeLocalUsage(baseCcusage, local);
      expect(merged.agents).toEqual(["antigravity", "claude", "gemini", "opencode"]);
      expect(merged.collector.local_collectors).toEqual(["antigravity", "gemini", "opencode"]);

      const day = merged.data[0]!;
      expect(day.agentBreakdown.find((a) => a.agent === "claude")!.costUSD).toBeCloseTo(1.5, 10);
      const wireAgents = day.agentBreakdown.map(toWireAgent);
      for (const wire of wireAgents) {
        expect(parseAgentUsageComponent(wire).ok).toBe(true);
      }
      expect(JSON.stringify(wireAgents)).not.toContain(secretPrompt);

      // PushSummary renders detected sources when passed
      const { renderToString } = await import("ink");
      const { createElement } = await import("react");
      const { PushSummary } = await import("../src/components/PushSummary.js");
      const rendered = renderToString(createElement(PushSummary, {
        dashboard: { username: "dev", streak: 1, level: 1, week_cost: 1.5, prev_week_cost: 0, daily: [], leaderboard: null },
        detectedSources: ["Claude Code", "Antigravity", "OpenCode"],
      }));
      expect(rendered).toContain("SOURCES");
      expect(rendered).toContain("Antigravity");
      expect(rendered).toContain("OpenCode");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
