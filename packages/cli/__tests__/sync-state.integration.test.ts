import { syncAccountKey } from "../src/lib/sync-account.js";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  acquireSyncLease,
  getStateFileMode,
  loadPendingBatches,
  removePendingBatch,
  syncStatePathsForDirectory,
  SyncStateCorruptError,
  upsertPendingBatch,
  type PendingUsageBatch,
} from "../src/lib/sync-state.js";

const directories: string[] = [];

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "straude-sync-state-"));
  directories.push(directory);
  return directory;
}

function batch(): PendingUsageBatch {
  const date = "2026-07-23";
  return {
    account_key: "a".repeat(64),
    request: {
      protocol_version: 2,
      request_id: randomUUID(),
      source: "cli",
      timezone: "UTC",
      installation: { id: randomUUID() },
      collector: {
        name: "ccusage",
        version: "20.0.26",
        pricing_mode: "online",
      },
      entries: [{
        date,
        content_hash: "a".repeat(64),
        agents: [{
          agent: "codex",
          models: ["gpt-5"],
          input_tokens: 1,
          output_tokens: 1,
          reasoning_output_tokens: 0,
          cache_creation_tokens: 0,
          cache_read_tokens: 0,
          total_tokens: 2,
          cost_usd: 0.01,
          model_breakdown: [{
            model: "gpt-5",
            input_tokens: 1,
            output_tokens: 1,
            reasoning_output_tokens: 0,
            cache_creation_tokens: 0,
            cache_read_tokens: 0,
            total_tokens: 2,
            cost_usd: 0.01,
          }],
        }],
      }],
    },
    requested_dates: [date],
    range_mode: "incremental",
    migration_pending: false,
    created_at: "2026-07-23T12:00:00.000Z",
  };
}

afterEach(async () => {
  vi.doUnmock("../src/lib/posthog.js");
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
  const { rm } = await import("node:fs/promises");
  await Promise.all(directories.splice(0).map((directory) => (
    rm(directory, { recursive: true, force: true })
  )));
});

describe("durable sync state", () => {
  it("atomically round-trips validated outbox batches with owner-only permissions", () => {
    const paths = syncStatePathsForDirectory(temporaryDirectory());
    const pending = batch();
    upsertPendingBatch(pending, paths);

    expect(loadPendingBatches(paths)).toEqual([pending]);
    expect(getStateFileMode(paths.outbox)).toBe(0o600);

    removePendingBatch(pending.request.request_id, { paths });
    expect(loadPendingBatches(paths)).toEqual([]);
  });

  it("preserves a corrupt outbox and fails clearly", () => {
    const directory = temporaryDirectory();
    const paths = syncStatePathsForDirectory(directory);
    writeFileSync(paths.outbox, "{bad json", "utf8");

    expect(() => loadPendingBatches(paths)).toThrow(SyncStateCorruptError);
    expect(existsSync(paths.outbox)).toBe(false);
    const preserved = readdirSync(directory).find((name) => name.startsWith("pending-sync.json.corrupt-"));
    expect(preserved).toBeDefined();
    expect(readFileSync(join(directory, preserved!), "utf8")).toBe("{bad json");
  });

  it("leaves an incomplete fresh lock alone and reclaims a dead owner once", async () => {
    const paths = syncStatePathsForDirectory(temporaryDirectory());
    const options = { accountKey: "a".repeat(64), paths, dates: [], interactive: false };
    writeFileSync(paths.lock, "{");
    expect(await acquireSyncLease(options)).toBeNull();
    writeFileSync(paths.lock, JSON.stringify({ token: "old", pid: -1, started_at: "", dates: [] }));
    const owner = await acquireSyncLease(options);
    expect(owner).not.toBeNull();
    expect(await acquireSyncLease(options)).toBeNull();
    owner?.release();

    writeFileSync(paths.lock, JSON.stringify({
      token: "abandoned", pid: process.pid, started_at: new Date(0).toISOString(), dates: [],
    }));
    const recovered = await acquireSyncLease(options);
    expect(recovered).not.toBeNull();
    expect(await acquireSyncLease(options)).toBeNull();
    recovered?.release();
  });

  it("recovers abandoned queue and outbox locks after PID reuse", async () => {
    const paths = syncStatePathsForDirectory(temporaryDirectory());
    const pending = batch();
    const stale = JSON.stringify({ pid: process.pid, started_at: new Date(0).toISOString(), token: "old", dates: [] });
    writeFileSync(paths.queue + "." + pending.account_key + ".lock", stale);
    writeFileSync(paths.outbox + ".lock", stale);
    const lease = await acquireSyncLease({ paths, accountKey: pending.account_key, interactive: false, dates: [] });
    expect(lease).not.toBeNull();
    upsertPendingBatch(pending, paths);
    expect(loadPendingBatches(paths)).toEqual([pending]);
    lease!.release();
  });

  it("coalesces a background duplicate into the queue", async () => {
    const paths = syncStatePathsForDirectory(temporaryDirectory());
    const first = await acquireSyncLease({
      accountKey: "a".repeat(64),
      dates: ["2026-07-22"],
      interactive: false,
      paths,
    });
    expect(first).not.toBeNull();

    const duplicate = await acquireSyncLease({
      accountKey: "a".repeat(64),
      dates: ["2026-07-23"],
      interactive: false,
      paths,
    });
    expect(duplicate).toBeNull();
    first!.release();

    const other = await acquireSyncLease({ accountKey: "b".repeat(64), paths, dates: [], interactive: false });
    expect(other?.queuedDates).toEqual([]);
    other?.release();

    const next = await acquireSyncLease({
      accountKey: "a".repeat(64),
      dates: ["2026-07-24"],
      interactive: false,
      paths,
    });
    expect(next?.queuedDates).toEqual(["2026-07-23"]);
    const again = { accountKey: "a".repeat(64), paths, dates: ["2026-07-23"], interactive: false };
    expect(await acquireSyncLease(again)).toBeNull();
    next?.acknowledgeQueuedDates(["2026-07-23"]);
    next?.release();

    const late = await acquireSyncLease(again);
    expect(late?.queuedDates).toEqual(again.dates);
    late?.acknowledgeQueuedDates(again.dates);
    late?.release();

    const final = await acquireSyncLease({
      accountKey: "a".repeat(64),
      dates: ["2026-07-24"],
      interactive: false,
      paths,
    });
    expect(final?.queuedDates).toEqual([]);
    final?.release();
  });
});

async function isolatedSync() {
  const home = temporaryDirectory();
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  vi.resetModules();
  const directory = join(home, ".straude");
  mkdirSync(directory);
  const config = { token: "test", username: "", api_url: "https://example.invalid" };
  const configFile = join(directory, "config.json");
  writeFileSync(configFile, JSON.stringify(config));
  const { _setCcusageCommandForTests } = await import("../src/lib/ccusage.js");
  _setCcusageCommandForTests({ cmd: process.execPath, args: ["-e", 'console.log("[]")', "--"] });
  const { pushCommand } = await import("../src/commands/push.js");
  return { config, configFile, directory, account_key: syncAccountKey(config), pushCommand };
}

it("refuses to send stored credentials to an API override before sync, enrollment, status or device requests", async () => {
  const { pushCommand, directory } = await isolatedSync();
  const { workspaceConnect } = await import("../src/commands/workspace.js");
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const override = "https://other.invalid";
  await expect(pushCommand({ nonInteractive: true }, override)).rejects.toThrow("login --api-url");
  await expect(workspaceConnect(randomUUID(), true, override)).rejects.toThrow("login --api-url");
  const { statusCommand } = await import("../src/commands/status.js");
  const { devicesCommand } = await import("../src/commands/devices.js");
  const { workspaceStatus } = await import("../src/commands/workspace.js");
  await expect(statusCommand(override)).rejects.toThrow("login --api-url");
  await expect(devicesCommand(null, null, override)).rejects.toThrow("login --api-url");
  expect(existsSync(join(directory, "workspace.json"))).toBe(false);
  writeFileSync(join(directory, "workspace.json"), JSON.stringify({
    version: 1, account_key: "a".repeat(64), api_url: "https://example.invalid",
    installation_id: randomUUID(), workspace_id: randomUUID(),
  }));
  await expect(workspaceStatus(override)).rejects.toThrow("login --api-url");
  await expect(statusCommand(override)).rejects.toThrow("login --api-url");
  expect(fetch).not.toHaveBeenCalled();
});

it.each(["browser login", "server refresh"])("honors the submit budget after %s", async mode => {
  const { config, directory, account_key, pushCommand } = await isolatedSync();
  const { setAuthRefreshStrategy, REFRESHED_TOKEN_HEADER } = await import("../src/lib/api.js");
  const { setInteractiveOverride } = await import("../src/lib/prompt.js");
  const saved = batch();
  saved.account_key = account_key;
  upsertPendingBatch(saved, syncStatePathsForDirectory(directory));
  setInteractiveOverride(true);
  const start = Date.now();
  vi.setSystemTime(start);
  setAuthRefreshStrategy(async () => {
    vi.setSystemTime(start + 60_000);
    return config;
  });
  let calls = 0;
  const browser = mode === "browser login";
  vi.stubGlobal("fetch", async () => {
    calls++;
    if (browser && calls === 1) return Response.json({}, { status: 401 });
    if (calls === (browser ? 2 : 1)) {
      if (!browser) vi.setSystemTime(start + 14_900);
      return Response.json({
        request_id: saved.request.request_id,
        outcomes: [{
          date: saved.requested_dates[0], status: "retryable_error",
          error: { code: "busy", message: "Try again", retry_after_ms: browser ? 1 : 500 },
        }],
      }, { headers: browser ? {} : { [REFRESHED_TOKEN_HEADER]: "rotated" } });
    }
    return Response.json({ error: "Invalid usage data" }, { status: 400 });
  });
  const error = vi.spyOn(console, "error");
  expect(await pushCommand({ days: 1 })).toBe(browser ? 1 : 75);
  expect(calls).toBe(browser ? 3 : 1);
  if (browser) expect(error).toHaveBeenCalledWith("Sync error: Invalid usage data");
  expect(error).toHaveBeenCalledWith(expect.stringContaining("No usage was synced"));
});

it("keeps credentials and HTML out of sync errors when replaying saved dates", async () => {
  const { config, directory, account_key, pushCommand } = await isolatedSync();
  const saved = batch();
  saved.account_key = account_key;
  upsertPendingBatch(saved, syncStatePathsForDirectory(directory));
  const error = vi.spyOn(console, "error");
  for (const response of [
    Response.json({ error: "Rejected credential " + config.token }, { status: 403 }),
    new Response("<html>Gateway error</html>", { status: 200 }),
  ]) {
    vi.stubGlobal("fetch", async () => response);
    expect(await pushCommand({ nonInteractive: true })).toBe(1);
    expect(error).toHaveBeenCalledWith(expect.stringContaining("Sync error:"));
    expect(error.mock.calls.flat().join(" ")).not.toContain(config.token);
    expect(error.mock.calls.flat().join(" ")).not.toContain("<html>");
    error.mockClear();
  }
});

it("skips only historical automatic regressions when replaying saved requests", async () => {
  vi.stubEnv("TZ", "UTC");
  vi.setSystemTime(new Date("2026-07-23T05:00:00Z"));
  const { config, configFile, directory, account_key, pushCommand } = await isolatedSync();
  const { addCalendarDays, localDateToCalendarDate } = await import("../src/lib/calendar.js");
  const { readSyncHealth } = await import("../src/lib/sync-health.js");
  const today = localDateToCalendarDate(new Date());
  const yesterday = addCalendarDays(today, -1);
  const paths = syncStatePathsForDirectory(directory);
  const other = batch();
  upsertPendingBatch(other, paths);
  vi.stubGlobal("fetch", async (_url: string, options: RequestInit) => {
    const request: PendingUsageBatch["request"] = JSON.parse(String(options.body));
    const outcomes = request.entries.map(({ date }) => ({
      date, status: "permanent_error", error: { code: "usage_regression_rejected", message: "smaller" },
    }));
    return Response.json({ request_id: request.request_id, outcomes }, { status: 400 });
  });
  async function replay(range_mode: PendingUsageBatch["range_mode"], date: string, timezone = "UTC") {
    const saved = batch();
    saved.request.timezone = timezone;
    saved.request.entries[0]!.date = date;
    upsertPendingBatch({ ...saved, range_mode, account_key, requested_dates: [date], watermark_date: date }, paths);
    return pushCommand({ nonInteractive: true, days: 1 });
  }
  expect(await replay("explicit_date", yesterday)).toBe(1);
  expect(await replay("incremental", today)).toBe(1);
  expect(await replay("incremental", yesterday, "America/Los_Angeles")).toBe(1);
  expect(await replay("collector_upgrade", yesterday)).toBe(0);
  expect(JSON.parse(readFileSync(configFile, "utf8")).last_push_date).toBe(yesterday);
  expect(readSyncHealth(config)?.last_success_at).toBeUndefined();
  expect(loadPendingBatches(paths)).toEqual([other]);
});

function day(date: string, count: number, agent = "source", perModel = 1) {
  const totalTokens = count * perModel;
  const tokens = { inputTokens: totalTokens, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, totalTokens };
  const modelsUsed = Array.from({ length: count }, (_, i) => String(i));
  const row = { ...tokens, totalCost: count, modelsUsed,
    modelBreakdowns: modelsUsed.map(modelName => ({
      ...tokens, modelName, inputTokens: perModel, totalTokens: perModel, cost: 1,
    })),
  };
  return { date, ...row, metadata: { agents: [agent] }, agents: [{ agent, ...row }] };
}

it("keeps distinct, stable installation IDs for two machines syncing the same account", async () => {
  const { localDateToCalendarDate } = await import("../src/lib/calendar.js");
  const date = localDateToCalendarDate(new Date());
  const requests: PendingUsageBatch["request"][] = [];
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    if (!url.endsWith("/submit")) return Response.json({}, { status: 404 });
    const request = JSON.parse(String(options.body));
    requests.push(request);
    return Response.json({ request_id: request.request_id, outcomes: [{ date, status: "committed" }] });
  });
  const desktop = await isolatedSync();
  const laptop = await isolatedSync();
  for (const [machine, tokens] of [[desktop, 900], [laptop, 100], [desktop, 950], [laptop, 200]] as const) {
    const home = join(machine.directory, "..");
    vi.stubEnv("HOME", home);
    vi.stubEnv("USERPROFILE", home);
    vi.resetModules();
    const { _setCcusageCommandForTests } = await import("../src/lib/ccusage.js");
    _setCcusageCommandForTests({ cmd: process.execPath, args: ["-e", "console.log(process.argv[1])",
      JSON.stringify({ daily: [day(date, 1, "codex", tokens)] }), "--"] });
    const { pushCommand } = await import("../src/commands/push.js");
    expect(await pushCommand({ date, nonInteractive: true })).toBe(0);
  }
  const ids = requests.map(request => request.installation.id);
  expect(new Set(ids).size).toBe(2);
  expect(ids).toEqual([ids[0], ids[1], ids[0], ids[1]]);
  expect(requests.map(request => request.entries[0]!.agents[0]!.total_tokens)).toEqual([900, 100, 950, 200]);
});

it.each(["", "/straude"])("replays uploads and queued dates saved before upgrade at %s", async suffix => {
  const { config, configFile, directory, pushCommand } = await isolatedSync();
  const paths = syncStatePathsForDirectory(directory);
  config.api_url += suffix;
  const account = syncAccountKey({ ...config, api_url: new URL(config.api_url).origin });
  const saved = { ...batch(), account_key: account };
  upsertPendingBatch(saved, paths);
  const queue = paths.queue + "." + account;
  const { localDateToCalendarDate } = await import("../src/lib/calendar.js");
  const legacy = JSON.stringify({ version: 1, dates: [localDateToCalendarDate(new Date())] });
  writeFileSync(paths.queue, legacy);
  writeFileSync(configFile, JSON.stringify({ ...config, auto_push: { enabled: true } }));
  const sent: string[] = [];
  vi.stubGlobal("fetch", async (_url: string, options: RequestInit) => {
    const request = JSON.parse(String(options.body));
    sent.push(request.request_id);
    return Response.json({ request_id: request.request_id, outcomes: [{ date: request.entries[0].date, status: "committed" }] });
  });
  expect(await pushCommand({ days: 1, dryRun: true, nonInteractive: true })).toBe(0);
  expect(readFileSync(paths.queue, "utf8")).toBe(legacy);
  expect(existsSync(queue)).toBe(false);
  expect(await pushCommand({ days: 1, syncAccount: account, nonInteractive: true })).toBe(0);
  expect(sent).toEqual([saved.request.request_id]);
  expect(loadPendingBatches(paths)).toEqual([]);
  expect(JSON.parse(readFileSync(paths.queue, "utf8"))).toEqual({ version: 1, dates: [] });
  expect(JSON.parse(readFileSync(queue, "utf8")).dates).toEqual({});
  writeFileSync(paths.queue, legacy);
  const next = await acquireSyncLease({ paths, accountKey: account, dates: [], interactive: false });
  expect(next?.queuedDates).toEqual(JSON.parse(legacy).dates);
  next!.release();
  writeFileSync(paths.queue, "{bad json");
  const retry = await acquireSyncLease({ paths, accountKey: account, dates: [], interactive: false });
  expect(retry?.queuedDates).toEqual(JSON.parse(legacy).dates);
  retry!.release();
});

it("keeps queued explicit retries strict through coalescing and outbox replay", async () => {
  const { config, configFile, directory, account_key, pushCommand } = await isolatedSync();
  const { localDateToCalendarDate, addCalendarDays } = await import("../src/lib/calendar.js");
  const { _setCcusageCommandForTests, getInstalledCcusageVersion } = await import("../src/lib/ccusage.js");
  const today = localDateToCalendarDate(new Date());
  const automatic = addCalendarDays(today, -2);
  const explicit = addCalendarDays(today, -1);
  writeFileSync(configFile, JSON.stringify({ ...config, last_push_date: automatic,
    usage_protocol_v2_migration_completed_at: new Date().toISOString(), ccusage_version_pushed: getInstalledCcusageVersion() }));
  const paths = syncStatePathsForDirectory(directory);
  const owner = await acquireSyncLease({ paths, accountKey: account_key, dates: [], interactive: false });
  const options = { nonInteractive: true };
  expect(await pushCommand({ ...options, date: explicit })).toBe(0);
  expect(await pushCommand(options)).toBe(0);
  owner!.release();
  const daily = [day(automatic, 1), day(explicit, 1)];
  _setCcusageCommandForTests({ cmd: process.execPath, args: ["-e", "console.log(process.argv[1])", JSON.stringify({ daily }), "--"] });
  let offline = true;
  const warn = vi.spyOn(console, "warn");
  vi.stubGlobal("fetch", async (_url: string, options: RequestInit) => {
    if (offline) return Response.json({}, { status: 503, headers: { "retry-after": "60" } });
    const request: PendingUsageBatch["request"] = JSON.parse(String(options.body));
    return Response.json({ request_id: request.request_id, outcomes: request.entries.map(({ date }) => ({
      date, status: "permanent_error", error: { code: "usage_regression_rejected", message: "smaller" },
    })) });
  });
  expect(await pushCommand(options)).not.toBe(0);
  expect(loadPendingBatches(paths)).toHaveLength(1);
  offline = false;
  expect(await pushCommand(options)).toBe(1);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining(automatic));
  expect(warn).not.toHaveBeenCalledWith(expect.stringContaining(explicit));
  const next = await acquireSyncLease({ paths, accountKey: account_key, dates: [], interactive: false });
  expect(next?.explicitDates).toEqual([]);
  expect(next?.queuedDates).toEqual([today]);
  next!.release();
});

it.each(["rate limit", "collector upgrade"])("recovers split queued usage after a %s", async scenario => {
  const { config, configFile, directory, account_key, pushCommand } = await isolatedSync();
  const { localDateToCalendarDate, addCalendarDays } = await import("../src/lib/calendar.js");
  const { _setCcusageCommandForTests, getInstalledCcusageVersion } = await import("../src/lib/ccusage.js");
  const today = localDateToCalendarDate(new Date());
  const dates = [-2, -1].map(offset => addCalendarDays(today, offset));
  const paths = syncStatePathsForDirectory(directory);
  writeFileSync(configFile, JSON.stringify({ ...config, last_push_date: today,
    usage_protocol_v2_migration_completed_at: new Date().toISOString(), ccusage_version_pushed: getInstalledCcusageVersion() }));
  const owner = await acquireSyncLease({ paths, accountKey: account_key, dates: [], interactive: false });
  await acquireSyncLease({ paths, accountKey: account_key, dates, interactive: false, explicit: true });
  owner!.release();
  const fixture = join(directory, "daily.json");
  writeFileSync(fixture, JSON.stringify(dates.map(date => day(date, 900))));
  _setCcusageCommandForTests({ cmd: process.execPath, args: ["-e",
    `const rows = JSON.parse(require('fs').readFileSync(process.argv[1]));
     const since = process.argv[process.argv.indexOf('--since') + 1];
     const until = process.argv[process.argv.indexOf('--until') + 1];
     const daily = rows.filter(row => {
       const date = row.date.replaceAll('-', '');
       return date >= since && date <= until;
     });
     console.log(JSON.stringify({ daily }));`,
    fixture, "--"] });
  const sent: string[] = [];
  const upgrade = scenario === "collector upgrade";
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    if (!url.endsWith("/submit")) return Response.json({}, { status: 404 });
    const request = JSON.parse(String(options.body));
    const date = request.entries[0].date;
    sent.push(date);
    if (sent.length === (upgrade ? 1 : 2)) return Response.json({}, { status: 429, headers: { "Retry-After": "60" } });
    return Response.json({ request_id: request.request_id, outcomes: [{ date, status: "committed" }] });
  });
  const options = { nonInteractive: true };
  expect(await pushCommand(options)).toBe(75);
  if (upgrade) {
    const parts = loadPendingBatches(paths);
    const saved = parts[0]!;
    saved.request.collector.version = "20.0.25";
    saved.request.entries = parts.flatMap(part => part.request.entries);
    saved.watermark_date = today;
    writeFileSync(paths.outbox, JSON.stringify({ version: 1, batches: [saved] }));
  }
  expect(await pushCommand(options)).toBe(0);
  expect(sent).toEqual(upgrade ? [dates[0], ...dates] : [...dates, dates[1]]);
  expect(loadPendingBatches(paths)).toEqual([]);
});

it("settles skipped split parts and counts only accepted usage across the sync", async () => {
  const capture = vi.fn();
  vi.doMock("../src/lib/posthog.js", () => ({ posthog: { capture } }));
  const { config, configFile, directory, pushCommand } = await isolatedSync();
  const { addCalendarDays, localDateToCalendarDate } = await import("../src/lib/calendar.js");
  const { _setCcusageCommandForTests } = await import("../src/lib/ccusage.js");
  const { readSyncHealth } = await import("../src/lib/sync-health.js");
  const today = localDateToCalendarDate(new Date());
  const first = addCalendarDays(today, -2);
  const second = addCalendarDays(today, -1);
  const paths = syncStatePathsForDirectory(directory);
  const fixture = join(directory, "daily.json");
  _setCcusageCommandForTests({ cmd: process.execPath, args: ["-e",
    "process.stdout.write(require('fs').readFileSync(process.argv[1]))", fixture, "--"] });
  const log = vi.spyOn(console, "log");
  const warn = vi.spyOn(console, "warn");
  const sent: string[][] = [];
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    if (!url.endsWith("/submit")) return Response.json({}, { status: 404 });
    const request: PendingUsageBatch["request"] = JSON.parse(String(options.body));
    sent.push(request.entries.map(entry => entry.date));
    const outcomes = request.entries.map(({ date }) => date === today
      ? { date, status: "committed" }
      : { date, status: "permanent_error", error: { code: "usage_regression_rejected", message: "smaller" } });
    return Response.json({ request_id: request.request_id, outcomes });
  });
  const push = async (...daily: ReturnType<typeof day>[]) => {
    writeFileSync(fixture, JSON.stringify({ daily }));
    return pushCommand({ nonInteractive: true });
  };
  const initial = { ...config, last_push_date: first, usage_protocol_v2_migration_completed_at: new Date().toISOString() };
  writeFileSync(configFile, JSON.stringify(initial));
  expect(await push(day(first, 900), day(second, 900))).toBe(0);
  expect(sent).toEqual([[first], [second]]);
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenCalledWith(`Kept higher saved totals for ${first} and ${second}.`);
  expect(JSON.parse(readFileSync(configFile, "utf8")).last_push_date).toBe(today);
  expect(loadPendingBatches(paths)).toEqual([]);
  expect(readSyncHealth(config)?.last_success_at).toBeUndefined();
  expect(capture).not.toHaveBeenCalledWith(expect.objectContaining({ event: "usage_pushed" }));

  writeFileSync(configFile, JSON.stringify(initial));
  expect(await push(day(first, 1800))).toBe(1);
  expect(await push(day(first, 1, "other"))).toBe(1);
  expect(loadPendingBatches(paths)).toHaveLength(1);
  expect(await push(day(first, 1))).toBe(1);
  expect(loadPendingBatches(paths)).toHaveLength(1);
  expect(await push(day(first, 1, "source", 1800))).toBe(0);
  expect(loadPendingBatches(paths)).toEqual([]);
  expect(readSyncHealth(config)?.last_success_at).toBeUndefined();
  expect(JSON.parse(readFileSync(configFile, "utf8")).last_push_date).toBe(today);

  const earlier = addCalendarDays(today, -3);
  writeFileSync(configFile, JSON.stringify({ ...initial, last_push_date: earlier }));
  warn.mockClear();
  expect(await push(day(earlier, 1), day(first, 900), day(second, 900), day(today, 2))).toBe(0);
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenCalledWith("Kept higher saved totals for 3 days.");
  expect(log).toHaveBeenCalledWith("Synced 1 day ($2.00, 2 tokens).");
  expect(capture).toHaveBeenCalledWith(expect.objectContaining({
    event: "usage_pushed", properties: expect.objectContaining({ days_pushed: 1, total_cost_usd: 2, total_tokens: 2 }),
  }));
  expect(readSyncHealth(config)?.last_success_at).toBeTruthy();
  expect(JSON.parse(readFileSync(configFile, "utf8")).last_push_date).toBe(today);
  expect(loadPendingBatches(paths)).toEqual([]);
});

it("keeps oversized snapshots without extending migration authority to later dates", async () => {
  const { config, configFile, directory, pushCommand } = await isolatedSync();
  const { addCalendarDays, localDateToCalendarDate } = await import("../src/lib/calendar.js");
  const { _setCcusageCommandForTests } = await import("../src/lib/ccusage.js");
  const today = localDateToCalendarDate(new Date());
  const yesterday = addCalendarDays(today, -1);
  writeFileSync(configFile, JSON.stringify({ ...config, last_push_date: yesterday }));
  const paths = syncStatePathsForDirectory(directory);
  const fixture = join(directory, "daily.json");
  _setCcusageCommandForTests({ cmd: process.execPath, args: ["-e",
    "process.stdout.write(require('fs').readFileSync(process.argv[1]))", fixture, "--"] });
  const accepted: string[] = [];
  const corrections: string[] = [];
  let reject = false;
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    if (!url.endsWith("/submit")) return Response.json({}, { status: 404 });
    const request: PendingUsageBatch["request"] = JSON.parse(String(options.body));
    const outcomes = request.entries.map(({ date, authoritative_correction }) => {
      if (authoritative_correction) corrections.push(date);
      if (reject) return { date, status: "permanent_error", error: { code: "usage_regression_rejected", message: "rejected" } };
      accepted.push(date);
      return { date, status: "committed" };
    });
    return Response.json({ request_id: request.request_id, outcomes });
  });
  const push = async (...daily: ReturnType<typeof day>[]) => {
    writeFileSync(fixture, JSON.stringify({ daily }));
    return pushCommand({ nonInteractive: true });
  };
  const state = () => JSON.parse(readFileSync(configFile, "utf8"));
  expect(await push(day(yesterday, 1800), day(today, 1))).toBe(1);
  expect(accepted).toEqual([today]);
  expect(state().last_push_date).toBe(yesterday);
  expect(state().usage_protocol_v2_migration_completed_at).toBeUndefined();
  expect(loadPendingBatches(paths)[0]?.migration_pending).toBe(false);
  expect(await push(day(yesterday, 2100), day(today, 1))).toBe(1);
  for (const count of [1801, 1800, 1801]) {
    expect(await push(day(yesterday, count))).toBe(1);
    expect(loadPendingBatches(paths).map(part => part.request.entries[0]!.agents[0]!.total_tokens)).toEqual([2100]);
  }
  expect(loadPendingBatches(paths)).toHaveLength(1);
  expect(await push(day(yesterday, 1, "other"))).toBe(1);
  expect(loadPendingBatches(paths)).toHaveLength(1);
  reject = true;
  expect(await push(day(yesterday, 1))).toBe(1);
  expect(loadPendingBatches(paths)).toHaveLength(1);
  reject = false;

  const tomorrow = addCalendarDays(today, 1);
  vi.setSystemTime(new Date(tomorrow + "T12:00:00"));
  expect(await push(day(tomorrow, 1))).toBe(1);
  expect(corrections).not.toContain(tomorrow);

  const later = addCalendarDays(today, 2);
  vi.setSystemTime(new Date(later + "T12:00:00"));
  expect(await push(day(later, 1))).toBe(0);
  expect(corrections).not.toContain(later);
  expect(state().usage_protocol_v2_migration_completed_at).toBeTruthy();
  expect(loadPendingBatches(paths)).toHaveLength(1);
  writeFileSync(fixture, JSON.stringify({ daily: [day(yesterday, 1)] }));
  expect(await pushCommand({ date: yesterday, nonInteractive: true })).toBe(0);
  expect(accepted).toEqual([today, today, tomorrow, later, yesterday]);
  expect(loadPendingBatches(paths)).toEqual([]);
  expect(await push()).toBe(0);
  expect(state().last_push_date).toBe(later);
  expect(state().usage_protocol_v2_migration_completed_at).toBeTruthy();
});

it("does not complete a saved migration after its predecessor was permanently rejected", async () => {
  const { account_key, config, configFile, directory, pushCommand } = await isolatedSync();
  const paths = syncStatePathsForDirectory(directory);
  const saved = batch();
  const dates = ["2026-07-22", "2026-07-23"];
  writeFileSync(configFile, JSON.stringify({ ...config, last_push_date: dates[0] }));
  const agent = saved.request.entries[0]!.agents[0]!;
  const models = Array.from({ length: 900 }, (_, i) => String(i));
  saved.request.entries = dates.map(date => ({
    ...saved.request.entries[0]!, date,
    agents: [{ ...agent, models, input_tokens: 900, output_tokens: 900, total_tokens: 1800, cost_usd: 9,
      model_breakdown: models.map(model => ({ ...agent.model_breakdown[0]!, model })) }],
  }));
  expect(upsertPendingBatch({
    ...saved, account_key, range_mode: "migration", migration_pending: true,
    requested_dates: dates, watermark_date: dates[1],
  }, paths)).toHaveLength(2);
  const sent: PendingUsageBatch["request"]["entries"] = [];
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    if (!url.endsWith("/submit")) return Response.json({}, { status: 404 });
    const request: PendingUsageBatch["request"] = JSON.parse(String(options.body));
    const date = request.entries[0]!.date;
    sent.push(...request.entries);
    const outcome = date === dates[0]
      ? { date, status: "permanent_error", error: { code: "invalid", message: "rejected" } }
      : { date, status: "committed" };
    return Response.json({ request_id: request.request_id, outcomes: [outcome] });
  });
  const options = { nonInteractive: true, days: 1 };
  expect(await pushCommand(options)).toBe(1);
  // A pinned scheduler only understands the original version-1 fields.
  const [blocked] = JSON.parse(readFileSync(paths.outbox, "utf8")).batches;
  expect(blocked.watermark_date).toBeUndefined();
  expect(blocked.migration_pending).toBe(false);
  expect(await pushCommand(options)).toBe(0);
  expect(sent.map(entry => entry.date)).toEqual(dates);
  const state = JSON.parse(readFileSync(configFile, "utf8"));
  expect(state.last_push_date).toBe(dates[0]);
  expect(state.usage_protocol_v2_migration_completed_at).toBeUndefined();

  const { _setCcusageCommandForTests } = await import("../src/lib/ccusage.js");
  const next = "2026-07-24";
  vi.setSystemTime(new Date(next + "T12:00:00"));
  _setCcusageCommandForTests({ cmd: process.execPath, args: ["-e", "console.log(process.argv[1])",
    JSON.stringify({ daily: [day(next, 1)] }), "--"] });
  expect(await pushCommand({ nonInteractive: true })).toBe(0);
  expect(sent.at(-1)?.date).toBe(next);
  expect(sent.at(-1)?.authoritative_correction).toBeUndefined();
});

it("reports permanent rejections when a retry fails", async () => {
  const { account_key, directory, pushCommand } = await isolatedSync();
  const saved = batch();
  const dates = ["2026-07-22", "2026-07-23"];
  saved.request.entries = dates.map(date => ({ ...saved.request.entries[0]!, date }));
  upsertPendingBatch({ ...saved, account_key, requested_dates: dates, range_mode: "explicit_days" },
    syncStatePathsForDirectory(directory));
  const error = vi.spyOn(console, "error");
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({
    request_id: saved.request.request_id,
    outcomes: [
      { date: dates[0], status: "permanent_error", error: { code: "usage_regression_rejected", message: "smaller" } },
      { date: dates[1], status: "retryable_error", error: { code: "busy", message: "retry", retry_after_ms: 1 } },
    ],
  })).mockResolvedValueOnce(Response.json({ error: "Unavailable" }, { status: 503, headers: { "Retry-After": "60" } })));
  expect(await pushCommand({ days: 2, nonInteractive: true })).toBe(75);
  expect(error).toHaveBeenCalledWith("Sync error: Unavailable");
  expect(error).toHaveBeenCalledWith("2026-07-22: usage_regression_rejected: smaller");
});

it.each(["interactive", "unchanged", "changed first day", "changed retry day"])("resumes a rate-limited split range (%s)", async scenario => {
  const { directory, pushCommand } = await isolatedSync();
  const { addCalendarDays, localDateToCalendarDate } = await import("../src/lib/calendar.js");
  const { _setCcusageCommandForTests } = await import("../src/lib/ccusage.js");
  const { setInteractiveOverride } = await import("../src/lib/prompt.js");
  const interactive = scenario === "interactive";
  setInteractiveOverride(interactive);
  const today = localDateToCalendarDate(new Date());
  const yesterday = addCalendarDays(today, -1);
  const fixture = join(directory, "daily.json");
  writeFileSync(fixture, JSON.stringify({ daily: [day(yesterday, 900), day(today, 900)] }));
  _setCcusageCommandForTests({ cmd: process.execPath, args: ["-e",
    "process.stdout.write(require('fs').readFileSync(process.argv[1]))", fixture, "--"] });
  const sent: string[] = [];
  const dates: string[] = [];
  const timer = setTimeout;
  const waits: number[] = [];
  vi.stubGlobal("setTimeout", (callback: () => void, delay: number) => {
    if (delay === 60000) waits.push(delay);
    return timer(callback, delay === 60000 ? 0 : delay);
  });
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    if (!url.endsWith("/submit")) return Response.json({}, { status: 404 });
    const request = JSON.parse(String(options.body));
    sent.push(request.request_id);
    dates.push(...request.entries.map((entry: { date: string }) => entry.date));
    if (sent.length === 2) return Response.json({}, { status: 429, headers: { "Retry-After": "60" } });
    return Response.json({ request_id: request.request_id, outcomes: [{ date: request.entries[0].date, status: "committed" }] });
  });
  const options = { days: 30, nonInteractive: !interactive };
  if (!interactive) expect(await pushCommand(options)).toBe(75);
  const changed = scenario === "changed first day" ? yesterday : scenario === "changed retry day" ? today : undefined;
  if (changed) {
    writeFileSync(fixture, JSON.stringify({ daily: [yesterday, today].map(date => day(date, date === changed ? 901 : 900)) }));
  }
  expect(await pushCommand(options)).toBe(0);
  expect(waits).toEqual(interactive ? [60000] : []);
  expect(dates).toEqual([yesterday, today, today, ...(changed ? [changed] : [])]);
  if (changed) expect(sent.slice(0, 3)).not.toContain(sent[3]);
  expect(sent[0]).not.toBe(sent[1]);
  expect(sent[1]).toBe(sent[2]);
  expect(loadPendingBatches(syncStatePathsForDirectory(directory))).toEqual([]);
});

it("preserves a larger obsolete day while syncing today's usage", async () => {
  const { directory, pushCommand } = await isolatedSync();
  const { addCalendarDays, localDateToCalendarDate } = await import("../src/lib/calendar.js");
  const { _setCcusageCommandForTests } = await import("../src/lib/ccusage.js");
  const today = localDateToCalendarDate(new Date());
  const yesterday = addCalendarDays(today, -1);
  const paths = syncStatePathsForDirectory(directory);
  const fixture = join(directory, "daily.json");
  writeFileSync(fixture, JSON.stringify({ daily: [day(yesterday, 1800)] }));
  _setCcusageCommandForTests({ cmd: process.execPath, args: ["-e",
    "process.stdout.write(require('fs').readFileSync(process.argv[1]))", fixture, "--"] });
  expect(await pushCommand({ date: yesterday, nonInteractive: true })).toBe(1);
  const saved = loadPendingBatches(paths)[0]!;
  saved.request.collector.version = "20.0.25";
  upsertPendingBatch(saved, paths);
  const daily = [day(yesterday, 1), day(today, 1)];
  _setCcusageCommandForTests({ cmd: process.execPath, args: ["-e",
    "console.log(JSON.stringify({daily: JSON.parse(process.argv[1]).filter(d => process.argv.includes(d.date.replaceAll('-', '')))}))",
    JSON.stringify(daily), "--"] });
  const sent: string[] = [];
  const error = vi.spyOn(console, "error");
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    if (!url.endsWith("/submit")) return Response.json({}, { status: 404 });
    const request = JSON.parse(String(options.body));
    const date = request.entries[0].date;
    sent.push(date);
    return Response.json({ request_id: request.request_id, outcomes: [{ date, status: "committed" }] });
  });
  expect(await pushCommand({ date: today, nonInteractive: true })).toBe(0);
  expect(sent).toEqual([today]);
  expect(error).toHaveBeenCalledWith(expect.stringContaining(yesterday + " exceeds the recollected totals"));
  expect(loadPendingBatches(paths)).toEqual([saved]);
});

it("resumes oversized saved usage after an outage without resending settled dates", async () => {
  const { account_key, directory, configFile, pushCommand } = await isolatedSync();
  const paths = syncStatePathsForDirectory(directory);
  const saved = batch();
  saved.account_key = account_key;
  const template = saved.request.entries[0]!;
  const agent = template.agents[0]!;
  const names = Array.from({ length: 8 }, (_, i) => String(i));
  const agents = Array.from({ length: 6 }, (_, i) => ({
    ...agent, agent: "source-" + i, models: names, total_tokens: 16, input_tokens: 8,
    output_tokens: 8, cost_usd: 0.08,
    model_breakdown: names.map(model => ({ ...agent.model_breakdown[0]!, model })),
  }));
  saved.requested_dates = Array.from({ length: 30 }, (_, i) => "2026-07-" + String(i + 1).padStart(2, "0"));
  saved.watermark_date = saved.requested_dates.at(-1)!;
  saved.request.entries = saved.requested_dates.map(date => ({ ...template, date, agents }));
  expect(Buffer.byteLength(JSON.stringify(saved.request))).toBeGreaterThan(256 * 1024);
  writeFileSync(paths.outbox, JSON.stringify({ version: 1, batches: [saved] }));
  const accepted: string[] = [];
  const error = vi.spyOn(console, "error");
  let outage = true;
  let attempts = 0;
  vi.stubGlobal("fetch", async (_url: string, options: RequestInit) => {
    const body = String(options.body);
    if (Buffer.byteLength(body) > 256 * 1024) return Response.json({}, { status: 413 });
    const request: PendingUsageBatch["request"] = JSON.parse(body);
    attempts++;
    if (outage && accepted.length) return Response.json({ error: "unavailable" }, { status: 503, headers: { "retry-after": "60" } });
    if (attempts === 1) return Response.json({ error: "unavailable" }, { status: 503, headers: { "retry-after": "0.001" } });
    const outcomes = request.entries.map(({ date }, i) => {
      if (attempts === 2 && i === 0) return { date, status: "retryable_error", error: { code: "temporary", message: "retry", retry_after_ms: 1 } };
      accepted.push(date);
      return { date, status: "committed" };
    });
    if (attempts === 2) outage = false;
    else if (attempts === 3) outage = true;
    return Response.json({ request_id: request.request_id, outcomes }, { status: attempts === 2 ? 503 : 200 });
  });
  const options = { nonInteractive: true, days: 1 };
  expect(await pushCommand(options)).toBe(75);
  expect(attempts).toBe(4);
  expect(error).toHaveBeenCalledWith("Sync error: unavailable");
  expect(error).toHaveBeenCalledWith(expect.stringContaining("partially synced"));
  expect(JSON.parse(readFileSync(configFile, "utf8")).last_push_date).toBe([...accepted].sort().at(-1));
  const remaining = loadPendingBatches(paths);
  expect(remaining.flatMap(part => part.request.entries.map(entry => entry.date))).toEqual(saved.requested_dates.slice(accepted.length));
  outage = false;
  expect(await pushCommand(options)).toBe(0);
  expect(accepted.sort()).toEqual(saved.requested_dates);
  expect(loadPendingBatches(paths)).toEqual([]);
  expect(JSON.parse(readFileSync(configFile, "utf8")).last_push_date).toBe(saved.watermark_date);
});

it("isolates a private decrease and replaces personal health only after a complete receipt", async () => {
  const { config, directory, pushCommand } = await isolatedSync();
  const { recordSyncHealth, readSyncHealth } = await import("../src/lib/sync-health.js");
  recordSyncHealth(config, "success");
  const today = new Date().toISOString().slice(0, 10);
  const { addCalendarDays } = await import("../src/lib/calendar.js");
  const yesterday = addCalendarDays(today, -1);
  const workspace_id = randomUUID();
  writeFileSync(join(directory, "workspace.json"), JSON.stringify({
    version: 1, account_key: syncAccountKey(config), api_url: config.api_url, workspace_id: workspace_id.toUpperCase(),
    installation_id: randomUUID(), source_id: randomUUID(), start_date: yesterday,
  }));
  expect(readSyncHealth(config)).toBeNull();
  let status = 401;
  const accepted: string[] = [];
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    expect(url).toBe(config.api_url + "/api/workspaces/" + workspace_id + "/sync");
    const dates = JSON.parse(String(options.body)).entries.map((row: { date: string }) => row.date);
    if (status === 401) return Response.json({}, { status });
    if (status === 400 && dates.includes(yesterday)) {
      return Response.json({ error: "Previously received usage decreased." }, { status });
    }
    accepted.push(...dates);
    return Response.json({ accepted_days: dates.length, last_received_at: new Date().toISOString() });
  });
  const options = { nonInteractive: true };
  expect(await pushCommand(options)).toBe(2);
  expect(readSyncHealth(config)?.auth_required_at).toBeTruthy();
  status = 400;
  expect(await pushCommand(options)).toBe(1);
  expect(accepted).toEqual([today]);
  expect(readSyncHealth(config)?.last_success_at).toBeUndefined();
  status = 200;
  expect(await pushCommand(options)).toBe(0);
  expect(readSyncHealth(config)?.auth_required_at).toBeUndefined();
  expect(readSyncHealth(config)?.last_success_at).toBeTruthy();
});
