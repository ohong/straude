import { describe, expect, it } from "vitest";
import {
  CCUSAGE_MIN_VERSION,
  USAGE_PROTOCOL_VERSION,
  canonicalizeUsageEntryV2,
  compareStableSemver,
  isSupportedCcusageVersion,
  parseStableSemver,
  parseUsageSubmitResponseV2,
  parseUsageSubmitV2,
  type UsageEntryV2,
} from "../src/usage-protocol";
import { parseWorkspaceSync } from "../src/workspaces";
import { getShareModelLabel, prettifyModel } from "../src/models";

const UUID_A = "11111111-1111-4111-8111-111111111111";
const UUID_B = "22222222-2222-4222-8222-222222222222";
const HASH_64 = "a".repeat(64);

function makeValidRequest() {
  return {
    protocol_version: USAGE_PROTOCOL_VERSION,
    request_id: "req-1",
    source: "cli" as const,
    timezone: "America/Los_Angeles",
    installation: { id: UUID_A, name: "macbook" },
    collector: {
      name: "ccusage",
      version: CCUSAGE_MIN_VERSION,
      pricing_mode: "online" as const,
    },
    entries: [
      {
        date: "2026-07-09",
        content_hash: HASH_64,
        agents: [
          {
            agent: "claude",
            models: ["claude-sonnet-4-6", "claude-opus-4-6"],
            input_tokens: 300,
            output_tokens: 150,
            reasoning_output_tokens: 0,
            cache_creation_tokens: 50,
            cache_read_tokens: 100,
            total_tokens: 600,
            cost_usd: 1.75,
            model_breakdown: [
              {
                model: "claude-sonnet-4-6",
                input_tokens: 100,
                output_tokens: 50,
                reasoning_output_tokens: 0,
                cache_creation_tokens: 20,
                cache_read_tokens: 30,
                total_tokens: 200,
                cost_usd: 0.5,
              },
              {
                model: "claude-opus-4-6",
                input_tokens: 200,
                output_tokens: 100,
                reasoning_output_tokens: 0,
                cache_creation_tokens: 30,
                cache_read_tokens: 70,
                total_tokens: 400,
                cost_usd: 1.25,
              },
            ],
          },
        ],
      },
    ],
  };
}

describe("usage protocol accounting & schema invariants", () => {
  it("accepts a conserved request and rejects token/cost conservation violations", () => {
    const valid = makeValidRequest();
    expect(parseUsageSubmitV2(valid).ok).toBe(true);

    // Token sum mismatch inside model_breakdown
    const badModelTotal = makeValidRequest();
    badModelTotal.entries[0]!.agents[0]!.model_breakdown[0]!.total_tokens += 1;
    expect(parseUsageSubmitV2(badModelTotal)).toMatchObject({
      ok: false,
      error: { code: "invalid_token_total" },
    });

    // Agent aggregate disagrees with sum of model_breakdown
    const badAgentSum = makeValidRequest();
    badAgentSum.entries[0]!.agents[0]!.input_tokens += 10;
    badAgentSum.entries[0]!.agents[0]!.total_tokens += 10;
    expect(parseUsageSubmitV2(badAgentSum)).toMatchObject({
      ok: false,
      error: { code: "invalid_agent_aggregate" },
    });

    // Cost drift beyond epsilon ($0.005)
    const badCost = makeValidRequest();
    badCost.entries[0]!.agents[0]!.cost_usd += 0.01;
    expect(parseUsageSubmitV2(badCost)).toMatchObject({
      ok: false,
      error: { code: "invalid_agent_aggregate" },
    });
  });

  it("rejects impossible calendar dates, invalid timezones, duplicates, and self-referential previous_device_id", () => {
    const badDate = makeValidRequest();
    badDate.entries[0]!.date = "2026-02-30";
    expect(parseUsageSubmitV2(badDate)).toMatchObject({ ok: false, error: { code: "invalid_date" } });

    const badTz = makeValidRequest();
    badTz.timezone = "Mars/Olympus";
    expect(parseUsageSubmitV2(badTz)).toMatchObject({ ok: false, error: { code: "invalid_timezone" } });

    const selfDevice = {
      ...makeValidRequest(),
      installation: { id: UUID_A, previous_device_id: UUID_A },
    };
    expect(parseUsageSubmitV2(selfDevice)).toMatchObject({ ok: false, error: { code: "invalid_installation" } });

    const dupDate = makeValidRequest();
    dupDate.entries.push(structuredClone(dupDate.entries[0]!));
    expect(parseUsageSubmitV2(dupDate)).toMatchObject({ ok: false, error: { code: "duplicate_date" } });

    const dupAgent = makeValidRequest();
    dupAgent.entries[0]!.agents.push(structuredClone(dupAgent.entries[0]!.agents[0]!));
    expect(parseUsageSubmitV2(dupAgent)).toMatchObject({ ok: false, error: { code: "duplicate_agent" } });
  });

  it("canonicalizes usage entries identically under agent, model, and object-key permutations", () => {
    const baseEntry: UsageEntryV2 = {
      date: "2026-07-09",
      content_hash: HASH_64,
      agents: [
        makeValidRequest().entries[0]!.agents[0]!,
        {
          agent: "codex",
          models: ["gpt-5.4"],
          input_tokens: 100,
          output_tokens: 50,
          reasoning_output_tokens: 25,
          cache_creation_tokens: 0,
          cache_read_tokens: 0,
          total_tokens: 175,
          cost_usd: 0.42,
          model_breakdown: [
            {
              model: "gpt-5.4",
              input_tokens: 100,
              output_tokens: 50,
              reasoning_output_tokens: 25,
              cache_creation_tokens: 0,
              cache_read_tokens: 0,
              total_tokens: 175,
              cost_usd: 0.42,
            },
          ],
        },
      ],
    };

    const permutedEntry: UsageEntryV2 = {
      content_hash: "b".repeat(64), // content_hash is excluded from canonical payload
      date: "2026-07-09",
      agents: [
        structuredClone(baseEntry.agents[1]!),
        {
          ...structuredClone(baseEntry.agents[0]!),
          models: [...baseEntry.agents[0]!.models].reverse(),
          // Permute both array order and nested object key insertion order
          model_breakdown: [...baseEntry.agents[0]!.model_breakdown].reverse().map((m) => ({
            cost_usd: m.cost_usd,
            total_tokens: m.total_tokens,
            cache_read_tokens: m.cache_read_tokens,
            cache_creation_tokens: m.cache_creation_tokens,
            reasoning_output_tokens: m.reasoning_output_tokens,
            output_tokens: m.output_tokens,
            input_tokens: m.input_tokens,
            model: m.model,
          })),
        },
      ],
    };

    const canonical = canonicalizeUsageEntryV2(baseEntry);
    expect(canonical).toBe(canonicalizeUsageEntryV2(permutedEntry));

    // Mutating a single token count must change the canonical payload
    const mutatedEntry = structuredClone(baseEntry);
    mutatedEntry.agents[0]!.model_breakdown[0]!.input_tokens += 1;
    expect(canonicalizeUsageEntryV2(mutatedEntry)).not.toBe(canonical);
  });

  it("validates v2 response outcomes and rejects malformed error/duplicate entries", () => {
    expect(
      parseUsageSubmitResponseV2({
        request_id: "req-1",
        outcomes: [
          {
            date: "2026-07-09",
            status: "committed",
            result: { usage_id: "u1", post_id: "p1", post_url: "/post/p1", action: "created" },
          },
          {
            date: "2026-07-08",
            status: "retryable_error",
            error: { code: "transient", message: "try again", retry_after_ms: 500 },
          },
        ],
      }).ok,
    ).toBe(true);

    expect(
      parseUsageSubmitResponseV2({
        request_id: "req-1",
        outcomes: [{ date: "2026-07-09", status: "permanent_error" }],
      }).ok,
    ).toBe(false);
  });

  it("enforces private workspace UTC-only sync contract and allows explicit zero days", () => {
    const zeroDay = parseWorkspaceSync({
      source_id: UUID_A,
      installation_id: UUID_B,
      timezone: "UTC",
      entries: [{ date: "2026-07-09", agents: [] }],
    });
    expect(zeroDay.entries).toEqual([{ date: "2026-07-09", agents: [] }]);

    expect(() =>
      parseWorkspaceSync({
        source_id: UUID_A,
        installation_id: UUID_B,
        timezone: "America/Los_Angeles",
        entries: [{ date: "2026-07-09", agents: [] }],
      }),
    ).toThrow(/Invalid private sync/);
  });
});

describe("stable semver floor and model label invariants", () => {
  it("enforces strict total order and rejects prereleases and leading zeros", () => {
    const ordered = ["0.0.1", "1.0.0", "20.0.9", "20.0.25", "20.0.26", "20.1.0", "21.0.0"];
    for (let i = 0; i < ordered.length; i += 1) {
      const left = parseStableSemver(ordered[i]!);
      expect(left).toBeDefined();
      expect(compareStableSemver(left!, left!)).toBe(0);
      for (let j = i + 1; j < ordered.length; j += 1) {
        const right = parseStableSemver(ordered[j]!);
        expect(compareStableSemver(left!, right!)).toBeLessThan(0);
        expect(compareStableSemver(right!, left!)).toBeGreaterThan(0);
      }
    }

    for (const invalid of ["20.0.26-beta.1", "01.0.0", "20.0", "v20.0.26", ""]) {
      expect(parseStableSemver(invalid)).toBeUndefined();
      expect(isSupportedCcusageVersion(invalid)).toBe(false);
    }

    expect(isSupportedCcusageVersion("21.0.0")).toBe(true);
    expect(isSupportedCcusageVersion("20.0.25")).toBe(false);
    expect(isSupportedCcusageVersion(CCUSAGE_MIN_VERSION)).toBe(true);
    expect(isSupportedCcusageVersion(`${CCUSAGE_MIN_VERSION}+build.1`)).toBe(true);
  });

  it("preserves Claude tier precedence and OpenAI codex casing", () => {
    expect(prettifyModel("gpt-5.4-codex")).toBe("GPT-5.4-Codex");
    expect(getShareModelLabel(["claude-haiku-4-5", "claude-opus-4-6", "claude-sonnet-4-6"])).toBe("Claude Opus");
    expect(getShareModelLabel(["claude-opus-4-6", "claude-fable-1"])).toBe("Claude Fable");
    expect(getShareModelLabel([])).toBeNull();
  });
});
