import { syncAccountKey } from "../src/lib/sync-account.js";
import { POLL_INTERVAL_MS } from "../src/config.js";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UsageSubmitRequestV2 } from "@straude/shared/usage-protocol";
import {
  acquireSyncLease,
  loadQueuedDates,
  loadSavedUploads,
  removeSavedDates,
  syncStatePathsForDirectory,
  type SavedUpload,
  type SyncStatePaths,
} from "../src/lib/sync-state.js";

const directories: string[] = [];

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "straude-sync-state-"));
  directories.push(directory);
  return directory;
}

function batch(): SavedUpload {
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
  };
}

function writeSaved(paths: SyncStatePaths, ...batches: SavedUpload[]) {
  writeFileSync(paths.outbox, JSON.stringify({ version: 1, batches }));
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

describe("sync state", () => {
  it("drains one saved date at a time and leaves other accounts alone", () => {
    const paths = syncStatePathsForDirectory(temporaryDirectory());
    const saved = batch();
    saved.request.entries.push({ ...saved.request.entries[0]!, date: "2026-07-24" });
    const other = { ...batch(), account_key: "b".repeat(64) };
    writeSaved(paths, saved, other);

    removeSavedDates(saved, new Set(["2026-07-23"]), paths);
    expect(loadSavedUploads(paths)[0]!.request.entries.map(entry => entry.date)).toEqual(["2026-07-24"]);
    expect(statSync(paths.outbox).mode & 0o777).toBe(0o600);
    removeSavedDates(saved, new Set(["2026-07-24"]), paths);
    expect(loadSavedUploads(paths)).toEqual([other]);
    removeSavedDates(other, new Set(["2026-07-23"]), paths);
    expect(existsSync(paths.outbox)).toBe(false);
  });

  it("sets an unreadable saved file aside and keeps syncing", () => {
    const directory = temporaryDirectory();
    const paths = syncStatePathsForDirectory(directory);
    writeFileSync(paths.outbox, "{bad json", "utf8");

    expect(loadSavedUploads(paths)).toEqual([]);
    expect(existsSync(paths.outbox)).toBe(false);
    const preserved = readdirSync(directory).find((name) => name.startsWith("pending-sync.json.corrupt-"));
    expect(readFileSync(join(directory, preserved!), "utf8")).toBe("{bad json");
  });

  it("leaves an incomplete fresh lock alone and reclaims a dead owner once", async () => {
    const paths = syncStatePathsForDirectory(temporaryDirectory());
    const options = { paths, interactive: false };
    writeFileSync(paths.lock, "{");
    expect(await acquireSyncLease(options)).toBeNull();
    writeFileSync(paths.lock, JSON.stringify({ token: "old", pid: -1, started_at: "", dates: [] }));
    const release = await acquireSyncLease(options);
    expect(release).not.toBeNull();
    expect(await acquireSyncLease(options)).toBeNull();
    release!();

    writeFileSync(paths.lock, JSON.stringify({
      token: "abandoned", pid: process.pid, started_at: new Date(0).toISOString(), dates: [],
    }));
    const recovered = await acquireSyncLease(options);
    expect(recovered).not.toBeNull();
    expect(await acquireSyncLease(options)).toBeNull();
    recovered!();
  });
});

// These stand-ins still run out of process and receive the collector's real arguments.
function fixtureCollector(script: string, data: string) {
  return { cmd: "bun", args: ["--no-env-file", "-e", script, "--", data] };
}

function staticCollector(value: unknown) {
  return fixtureCollector("console.log(process.argv[1])", JSON.stringify(value));
}

function fileCollector(path: string) {
  return fixtureCollector("process.stdout.write(require('fs').readFileSync(process.argv[1]))", path);
}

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
  _setCcusageCommandForTests(staticCollector([]));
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

it("keeps credentials and HTML out of sync errors when replaying saved dates", async () => {
  const { config, directory, account_key, pushCommand } = await isolatedSync();
  const saved = batch();
  saved.account_key = account_key;
  writeSaved(syncStatePathsForDirectory(directory), saved);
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
  const requests: UsageSubmitRequestV2[] = [];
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
    _setCcusageCommandForTests(staticCollector({ daily: [day(date, 1, "codex", tokens)] }));
    const { pushCommand } = await import("../src/commands/push.js");
    expect(await pushCommand({ date, nonInteractive: true })).toBe(0);
  }
  const ids = requests.map(request => request.installation.id);
  expect(new Set(ids).size).toBe(2);
  expect(ids).toEqual([ids[0], ids[1], ids[0], ids[1]]);
  expect(requests.map(request => request.entries[0]!.agents[0]!.total_tokens)).toEqual([900, 100, 950, 200]);
});

type Outcome = { status: string; error?: { code: string; message: string; retry_after_ms?: number } };
const committed: Outcome = { status: "committed" };
const smaller: Outcome = { status: "permanent_error", error: { code: "usage_regression_rejected", message: "smaller" } };

/** A signed-in machine whose logs and server responses the test controls. */
async function syncMachine(options: { lastPush?: number; migrated?: boolean } = {}) {
  const sync = await isolatedSync();
  const { addCalendarDays, localDateToCalendarDate } = await import("../src/lib/calendar.js");
  const { _setCcusageCommandForTests, getInstalledCcusageVersion } = await import("../src/lib/ccusage.js");
  const ago = (days: number) => addCalendarDays(localDateToCalendarDate(new Date()), -days);
  writeFileSync(sync.configFile, JSON.stringify({
    ...sync.config,
    ...(options.lastPush === undefined ? {} : { last_push_date: ago(options.lastPush) }),
    ...(options.migrated === false ? {} : {
      usage_protocol_v2_migration_completed_at: new Date().toISOString(),
      ccusage_version_pushed: getInstalledCcusageVersion(),
    }),
  }));
  const fixture = join(sync.directory, "daily.json");
  const logs = (...daily: ReturnType<typeof day>[]) => writeFileSync(fixture, JSON.stringify(daily));
  logs();
  _setCcusageCommandForTests(fixtureCollector(
    `const rows = JSON.parse(require('fs').readFileSync(process.argv[1]));
     const at = flag => process.argv[process.argv.indexOf(flag) + 1];
     const compact = row => row.date.replaceAll('-', '');
     console.log(JSON.stringify({ daily: rows.filter(row => compact(row) >= at('--since') && compact(row) <= at('--until')) }));`,
    fixture));
  const sent: UsageSubmitRequestV2[] = [];
  const server = { respond: (_date: string): Outcome => committed, intercept: (_attempt: number): Response | undefined => undefined };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (!url.endsWith("/submit")) return Response.json({}, { status: 404 });
    const request: UsageSubmitRequestV2 = JSON.parse(String(init.body));
    sent.push(request);
    return server.intercept(sent.length) ?? Response.json({
      request_id: request.request_id,
      outcomes: request.entries.map(({ date }) => ({ date, ...server.respond(date) })),
    });
  });
  return {
    ...sync, ago, logs, sent, server,
    paths: syncStatePathsForDirectory(sync.directory),
    sentDates: () => sent.map(request => request.entries.map(entry => entry.date)),
    state: () => JSON.parse(readFileSync(sync.configFile, "utf8")),
    push: (args = {}) => sync.pushCommand({ nonInteractive: true, ...args }),
  };
}

const unavailable = () => Response.json({ error: "Unavailable" }, { status: 503, headers: { "Retry-After": "60" } });

it("resumes an interrupted sync from the last confirmed date without saving uploads", async () => {
  const machine = await syncMachine({ lastPush: 3 });
  const { ago, logs, sentDates, server, state, push, paths } = machine;
  // Days this large each need their own request.
  logs(day(ago(3), 900), day(ago(2), 900), day(ago(1), 900), day(ago(0), 1));
  server.intercept = attempt => attempt === 3 ? unavailable() : undefined;
  const error = vi.spyOn(console, "error");
  expect(await push()).toBe(75);
  expect(error).toHaveBeenCalledWith(expect.stringContaining("partially synced"));
  expect(state().last_push_date).toBe(ago(2));
  expect(existsSync(paths.outbox)).toBe(false);

  machine.sent.length = 0;
  server.intercept = () => undefined;
  logs(day(ago(2), 901), day(ago(1), 900), day(ago(0), 2));
  expect(await push()).toBe(0);
  expect(sentDates().flat()).toEqual([ago(2), ago(1), ago(0)]);
  expect(machine.sent[0]!.entries[0]!.agents[0]!.total_tokens).toBe(901);
  expect(state().last_push_date).toBe(ago(0));
});

it("catches up on a long absence in one run", async () => {
  const { ago, logs, sentDates, state, push } = await syncMachine({ lastPush: 12 });
  logs(day(ago(12), 1), day(ago(0), 1));
  expect(await push()).toBe(0);
  expect(sentDates()).toEqual([[ago(12), ago(0)]]);
  expect(state().last_push_date).toBe(ago(0));
});

it("keeps syncing later days around a rejected or oversized day without confirming it", async () => {
  const { ago, logs, server, sentDates, state, push } = await syncMachine({ lastPush: 3 });
  const error = vi.spyOn(console, "error");
  logs(day(ago(3), 1), day(ago(2), 1), day(ago(1), 1800), day(ago(0), 1));
  server.respond = date => date === ago(2) ? { status: "permanent_error", error: { code: "invalid", message: "no" } } : committed;
  expect(await push()).toBe(1);
  expect(sentDates().flat()).toEqual([ago(3), ago(2), ago(0)]);
  expect(error).toHaveBeenCalledWith(`${ago(2)}: invalid: no`);
  expect(error).toHaveBeenCalledWith(expect.stringContaining(`${ago(1)} alone exceeds 256 KiB`));
  expect(state().last_push_date).toBe(ago(3));
});

it("reports permanent rejections when a retry fails", async () => {
  const { ago, logs, server, push } = await syncMachine({ lastPush: 1 });
  logs(day(ago(1), 1), day(ago(0), 1));
  server.respond = date => date === ago(1) ? smaller
    : { status: "retryable_error", error: { code: "busy", message: "retry", retry_after_ms: 1 } };
  server.intercept = attempt => attempt === 2 ? unavailable() : undefined;
  const error = vi.spyOn(console, "error");
  expect(await push({ days: 2 })).toBe(75);
  expect(error).toHaveBeenCalledWith("Sync error: Unavailable");
  expect(error).toHaveBeenCalledWith(`${ago(1)}: usage_regression_rejected: smaller`);
});

it("keeps higher saved totals only for past dates in an automatic sync", async () => {
  const capture = vi.fn();
  vi.doMock("../src/lib/posthog.js", () => ({ posthog: { capture } }));
  const { ago, logs, server, state, push, config } = await syncMachine({ lastPush: 2 });
  const { readSyncHealth } = await import("../src/lib/sync-health.js");
  const warn = vi.spyOn(console, "warn");
  const log = vi.spyOn(console, "log");
  logs(day(ago(2), 1), day(ago(1), 1));
  server.respond = () => smaller;
  expect(await push({ date: ago(1) })).toBe(1);
  expect(state().last_push_date).toBe(ago(2));
  expect(await push()).toBe(0);
  expect(warn).toHaveBeenCalledExactlyOnceWith(`Kept higher saved totals for ${ago(2)} and ${ago(1)}.`);
  expect(state().last_push_date).toBe(ago(0));
  expect(readSyncHealth(config)?.last_success_at).toBeUndefined();
  expect(capture).not.toHaveBeenCalledWith(expect.objectContaining({ event: "usage_pushed" }));

  logs(day(ago(0), 2));
  expect(await push()).toBe(1);
  server.respond = () => committed;
  expect(await push()).toBe(0);
  expect(log).toHaveBeenCalledWith("Synced 1 day ($2.00, 2 tokens).");
  expect(readSyncHealth(config)?.last_success_at).toBeTruthy();
});

it("waits out a rate limit only for an interactive range", async () => {
  const { ago, logs, server, sentDates, pushCommand } = await syncMachine({ lastPush: 1 });
  const { setInteractiveOverride } = await import("../src/lib/prompt.js");
  setInteractiveOverride(true);
  logs(day(ago(1), 900), day(ago(0), 900));
  const timer = setTimeout;
  const waits: number[] = [];
  vi.stubGlobal("setTimeout", (callback: () => void, delay: number) => {
    if (delay === 60000) waits.push(delay);
    return timer(callback, delay === 60000 ? 0 : delay);
  });
  server.intercept = attempt => attempt === 2 ? Response.json({}, { status: 429, headers: { "Retry-After": "60" } }) : undefined;
  expect(await pushCommand({ days: 2 })).toBe(0);
  expect(waits).toEqual([60000]);
  expect(sentDates()).toEqual([[ago(1)], [ago(0)], [ago(0)]]);
});

it("limits migration corrections to the first range and finishes once that range settles", async () => {
  const { ago, logs, server, sent, state, push } = await syncMachine({ lastPush: 1, migrated: false });
  const corrected = () => sent.flatMap(request => request.entries.filter(entry => entry.authoritative_correction).map(entry => entry.date));
  const first = ago(1);
  const today = ago(0);
  logs(day(first, 1), day(today, 1));
  server.respond = date => date === first ? smaller : committed;
  expect(await push()).toBe(1);
  expect(corrected()).toEqual([first, today]);
  expect(state()).toMatchObject({ last_push_date: first, usage_protocol_v2_migration_through: today });
  expect(state().usage_protocol_v2_migration_completed_at).toBeUndefined();

  vi.setSystemTime(new Date(Date.now() + 24 * 60 * 60_000));
  sent.length = 0;
  logs(day(first, 1), day(today, 1), day(ago(0), 1));
  server.respond = () => committed;
  expect(await push()).toBe(0);
  expect(corrected()).toEqual([first, today]);
  expect(state().last_push_date).toBe(ago(0));
  expect(state().usage_protocol_v2_migration_completed_at).toBeTruthy();
});

it("signs in between attempts and repeats the sync for the same account only", async () => {
  const { ago, logs, server, sent, state, pushCommand, config, configFile } = await syncMachine({ lastPush: 0 });
  const { setInteractiveOverride } = await import("../src/lib/prompt.js");
  setInteractiveOverride(true);
  logs(day(ago(0), 1));
  const submit = globalThis.fetch;
  let lockedDuringLogin = true;
  const token = (user: string) => `header.${Buffer.from(JSON.stringify({ sub: user })).toString("base64url")}.signature`;
  const expired = token("me");
  writeFileSync(configFile, JSON.stringify({ ...state(), token: expired }));
  let signedInAs = "me";
  const timer = setTimeout;
  vi.stubGlobal("setTimeout", (callback: () => void, delay: number) => timer(callback, delay === POLL_INTERVAL_MS ? 0 : delay));
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/cli/init")) {
      lockedDuringLogin = existsSync(join(configFile, "..", "sync.lock"));
      return Response.json({ code: "c", verify_url: "about:blank", poll_secret: "s" });
    }
    if (url.endsWith("/cli/poll")) return Response.json({ status: "completed", token: token(signedInAs) + "2", username: "me" });
    return submit(url, init);
  });
  server.intercept = attempt => attempt === 1 ? Response.json({}, { status: 401 }) : undefined;
  expect(await pushCommand({})).toBe(0);
  expect(lockedDuringLogin).toBe(false);
  expect(sent).toHaveLength(2);
  expect(state().api_url).toBe(config.api_url);

  sent.length = 0;
  signedInAs = "someone else";
  expect(await pushCommand({})).toBe(2);
  expect(sent).toHaveLength(1);
});

it("leaves a busy sync to the next run and fails an explicit one", async () => {
  const { paths, push, ago, sent } = await syncMachine({ lastPush: 0 });
  const release = await acquireSyncLease({ paths, interactive: false });
  expect(await push()).toBe(0);
  expect(await push({ date: ago(1) })).toBe(75);
  expect(sent).toEqual([]);
  release!();
});

it.each(["", "/straude"])("sends uploads and queued dates saved by an earlier version at %s", async suffix => {
  const { ago, logs, paths, push, sent, server, state, config, configFile } = await syncMachine({ lastPush: 0 });
  const account_key = syncAccountKey(config);
  writeFileSync(configFile, JSON.stringify({ ...state(), api_url: config.api_url + suffix, auto_push: { enabled: true } }));
  const saved = { ...batch(), account_key };
  saved.request.entries[0]!.date = ago(5);
  const other = batch();
  writeSaved(paths, saved, other);
  writeFileSync(paths.queue, JSON.stringify({ version: 1, dates: [ago(4)] }));
  writeFileSync(`${paths.queue}.${account_key}`, JSON.stringify({ version: 1, dates: { [ago(3)]: "generation" } }));
  logs(day(ago(4), 1), day(ago(3), 1));

  expect(await push({ dryRun: true })).toBe(0);
  expect(loadSavedUploads(paths)).toEqual([saved, other]);
  server.intercept = () => unavailable();
  expect(await push()).toBe(75);
  expect(loadSavedUploads(paths)).toEqual([saved, other]);
  expect(loadQueuedDates(account_key, paths)).toEqual([ago(3), ago(4)]);

  sent.length = 0;
  server.intercept = () => undefined;
  expect(await push({ syncAccount: account_key })).toBe(0);
  expect(sent[0]!.request_id).toBe(saved.request.request_id);
  expect(sent[1]!.entries.map(entry => entry.date)).toEqual([ago(4), ago(3)]);
  expect(loadSavedUploads(paths)).toEqual([other]);
  expect(loadQueuedDates(account_key, paths)).toEqual([]);
});

it("rescans saved dates the server would refuse and keeps them until they settle", async () => {
  const { ago, logs, paths, push, sent, config } = await syncMachine({ lastPush: 0 });
  const saved = { ...batch(), account_key: syncAccountKey(config) };
  saved.request.collector.version = "20.0.25";
  saved.request.entries = [40, 5].map(days => ({ ...saved.request.entries[0]!, date: ago(days) }));
  writeSaved(paths, saved);
  const error = vi.spyOn(console, "error");
  expect(await push()).toBe(0);
  expect(sent).toEqual([]);
  expect(error).toHaveBeenCalledWith(expect.stringContaining(`${ago(40)} is older`));
  expect(error).toHaveBeenCalledWith(expect.stringContaining(`straude push --date ${ago(5)}`));
  expect(loadSavedUploads(paths)[0]!.request.entries.map(entry => entry.date)).toEqual([ago(5)]);

  logs(day(ago(5), 1));
  expect(await push()).toBe(0);
  expect(sent[0]!.entries.map(entry => entry.date)).toEqual([ago(5)]);
  expect(existsSync(paths.outbox)).toBe(false);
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
