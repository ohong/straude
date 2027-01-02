import { classifyError, CLI_EXIT } from "../lib/exit.js";
import { loadWorkspaceSource } from "../lib/workspace-source.js";
import { workspacePush } from "./workspace.js";
import { exceedsUsageLimit, partitionUsage } from "../lib/usage-batches.js";
import { sourceDisplayLabel } from "../lib/local-collectors.js";
import { toWireAgent } from "../lib/usage-agent.js";
import { createHash, randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { performance } from "node:perf_hooks";
import {
  canonicalizeUsageEntryV2,
  isSupportedCcusageVersion,
  parseUsageSubmitResponseV2,
  parseUsageSubmitV2,
  type UsageEntryV2,
  type UsageOutcomeV2,
  type UsageSubmitRequestV2,
  type UsageSubmitResultV2,
} from "@straude/shared/usage-protocol";
import { isNewerCollectorVersion } from "../lib/collector-version.js";
import { MAX_BACKFILL_DAYS, CLI_VERSION } from "../config.js";
import { apiErrorMessage, apiRequest, ApiHttpError, ApiTimeoutError } from "../lib/api.js";
import { loadConfig, updateConfig, type StraudeConfig } from "../lib/auth.js";
import {
  addCalendarDays,
  assertCalendarDate,
  calendarDateToLocalDate,
  calendarDaysBetween,
  compactCalendarDate,
  listCalendarDates,
  localDateToCalendarDate,
} from "../lib/calendar.js";
import {
  CCUSAGE_DEFAULT_PRICING_MODE,
  getInstalledCcusageVersion,
  PricingUnavailableError,
  collectCcusageUsageAsync,
  resolveLocalTimezone,
  type CcusageCollectorMeta,
  type CcusageDailyEntry,
} from "../lib/ccusage.js";
import { syncAccountKey } from "../lib/sync-account.js";
import { recordSyncHealth } from "../lib/sync-health.js";
import { getDistinctId, getInstallationId } from "../lib/machine-id.js";
import { isInteractive, promptBuildNote } from "../lib/prompt.js";
import { posthog } from "../lib/posthog.js";
import { Spinner } from "../lib/spinner.js";
import {
  acquireSyncLease,
  clearQueuedDates,
  loadQueuedDates,
  loadSavedUploads,
  removeSavedDates,
  type SavedUpload,
} from "../lib/sync-state.js";
import {
  TELEMETRY_SHUTDOWN_TIMEOUT_MS,
  errorMessage,
  reportUsagePushFailed,
} from "../lib/telemetry.js";
import { NonInteractiveLoginError, loginCommand } from "./login.js";
import type { DashboardData as DashboardResponse } from "../components/PushSummary.js";

const FIRST_OR_MIGRATION_SYNC_DAYS = 3;
const SUBMIT_DEADLINE_MS = 15_000;
const PROTOCOL_RETRY_ATTEMPTS = 3;
const MIGRATION_ID = "ccusage-by-agent-v2";

export interface PushOptions {
  syncAccount?: string;
  date?: string;
  days?: number;
  dryRun?: boolean;
  timeoutMs?: number;
  nonInteractive?: boolean;
}

type PushRangeMode =
  | "explicit_date"
  | "explicit_days"
  | "incremental"
  | "first_sync"
  | "migration"
  | "collector_upgrade";

interface PushTimings {
  auth_ms?: number;
  collection_ms?: number;
  submit_ms?: number;
  dashboard_ms?: number;
}

interface DateRangeResolutionSuccess {
  ok: true;
  since: Date;
  until: Date;
  mode: PushRangeMode;
}

type DateRangeResolution =
  | DateRangeResolutionSuccess
  | { ok: false; error: string };

interface SubmitResult {
  /** Dates the server stored, already had, or kept at a higher saved total. */
  settled: Set<string>;
  /** Settled dates where the server kept its higher saved total. */
  skipped: Set<string>;
  /** Dates the server will keep refusing until something changes. */
  rejected: Set<string>;
  results: DatedUsageResult[];
  exitCode: number;
  /** Later requests in this run would fail the same way. */
  stopped: boolean;
  failureMessage?: string;
  identityConflict: boolean;
  retryCount: number;
}

type DatedUsageResult = UsageSubmitResultV2 & { date: string };

function formatTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${Math.round(value / 1_000)}k`;
  return String(value);
}

function formatCost(value: number): string {
  return `$${value.toFixed(2)}`;
}

function elapsedMs(start: number): number {
  return Math.round(performance.now() - start);
}

function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return count === 1 ? singular : plural;
}

function dateFromInput(value: string): Date {
  return calendarDateToLocalDate(assertCalendarDate(value));
}

export function resolvePushDateRange(args: {
  today: Date;
  options: { date?: string; days?: number };
  lastPushDate?: string;
  shouldRunMigrationBackfill: boolean;
  shouldRunCollectorUpgrade?: boolean;
}): DateRangeResolution {
  const { options, shouldRunMigrationBackfill } = args;
  const today = localDateToCalendarDate(args.today);

  if (options.date !== undefined) {
    let target: string;
    try {
      target = assertCalendarDate(options.date);
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
    const age = calendarDaysBetween(target, today);
    if (age < 0) return { ok: false, error: "Cannot push usage for a future date." };
    if (age > MAX_BACKFILL_DAYS) {
      return { ok: false, error: `Date must be within the last ${MAX_BACKFILL_DAYS} days.` };
    }
    const date = dateFromInput(target);
    return { ok: true, since: date, until: date, mode: "explicit_date" };
  }

  if (options.days !== undefined) {
    if (
      !Number.isSafeInteger(options.days)
      || options.days < 1
      || options.days > MAX_BACKFILL_DAYS
    ) {
      return {
        ok: false,
        error: `Days must be an integer between 1 and ${MAX_BACKFILL_DAYS}.`,
      };
    }
    return {
      ok: true,
      since: dateFromInput(addCalendarDays(today, -options.days + 1)),
      until: dateFromInput(today),
      mode: "explicit_days",
    };
  }

  if (!args.lastPushDate) {
    return {
      ok: true,
      since: dateFromInput(addCalendarDays(today, -FIRST_OR_MIGRATION_SYNC_DAYS + 1)),
      until: dateFromInput(today),
      mode: "first_sync",
    };
  }

  if (shouldRunMigrationBackfill) {
    return {
      ok: true,
      since: dateFromInput(addCalendarDays(today, -FIRST_OR_MIGRATION_SYNC_DAYS + 1)),
      until: dateFromInput(today),
      mode: "migration",
    };
  }

  if (args.shouldRunCollectorUpgrade) {
    // Re-submit the whole backfill window; the server lets a newer collector
    // replace rows from an older one.
    return {
      ok: true,
      since: dateFromInput(addCalendarDays(today, -MAX_BACKFILL_DAYS + 1)),
      until: dateFromInput(today),
      mode: "collector_upgrade",
    };
  }

  try {
    assertCalendarDate(args.lastPushDate, "last push date");
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
  if (args.lastPushDate >= today) {
    const date = dateFromInput(today);
    return { ok: true, since: date, until: date, mode: "incremental" };
  }

  // Rescan from the last confirmed date, which may have gained usage since.
  const oldestAccepted = addCalendarDays(today, -MAX_BACKFILL_DAYS);
  return {
    ok: true,
    since: dateFromInput(args.lastPushDate < oldestAccepted ? oldestAccepted : args.lastPushDate),
    until: dateFromInput(today),
    mode: "incremental",
  };
}

function isWithinBackfillWindow(date: string, today = new Date()): boolean {
  try {
    assertCalendarDate(date);
    const age = calendarDaysBetween(date, localDateToCalendarDate(today));
    return age >= 0 && age <= MAX_BACKFILL_DAYS;
  } catch {
    return false;
  }
}

function usageHash(entry: UsageEntryV2): string {
  return createHash("sha256").update(canonicalizeUsageEntryV2(entry)).digest("hex");
}

function createUsageEntry(
  entry: CcusageDailyEntry,
  migration: boolean,
): UsageEntryV2 {
  const withoutHash: UsageEntryV2 = {
    date: entry.date,
    content_hash: "0".repeat(64),
    agents: entry.agentBreakdown.map(toWireAgent),
    ...(migration
      ? {
        authoritative_correction: true,
        migration_id: MIGRATION_ID,
      }
      : {}),
  };
  return {
    ...withoutHash,
    content_hash: usageHash(withoutHash),
  };
}

function createRequest(args: {
  config: StraudeConfig;
  timezone: string;
  collector: CcusageCollectorMeta;
  entries: CcusageDailyEntry[];
  correctableDates: ReadonlySet<string>;
}): UsageSubmitRequestV2 {
  const installationId = getInstallationId();
  const previousDeviceId = !args.config.previous_device_id_migrated_at
    && args.config.device_id !== installationId
    ? args.config.device_id
    : undefined;
  const request: UsageSubmitRequestV2 = {
    protocol_version: 2,
    request_id: randomUUID(),
    source: "cli",
    timezone: args.timezone,
    installation: {
      id: installationId,
      ...(previousDeviceId ? { previous_device_id: previousDeviceId } : {}),
      name: args.config.device_name ?? hostname(),
    },
    collector: {
      name: "ccusage",
      version: args.collector.ccusage_version,
      pricing_mode: args.collector.pricing_mode,
      metadata: {
        agents: args.collector.ccusage_agents,
        ...(args.collector.claude ? { claude: args.collector.claude } : {}),
        ...(args.collector.codex ? { codex: args.collector.codex } : {}),
        ...(args.collector.local_collectors?.length
          ? { local_collectors: args.collector.local_collectors }
          : {}),
      },
    },
    entries: args.entries.map((entry) => createUsageEntry(entry, args.correctableDates.has(entry.date))),
  };
  const parsed = parseUsageSubmitV2(request);
  if (!parsed.ok) {
    throw new Error(
      `Refusing to persist an invalid usage request (${parsed.error.code} at ${parsed.error.path ?? "request"}): ${parsed.error.message}`,
    );
  }
  return parsed.value;
}

function sleep(delayMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}

function safeSyncMessage(message: string, tokens: Set<string>): string {
  if (/<[!/?a-z]|\bbearer\s|\beyJ[\w-]+\.[\w-]+\./i.test(message)
    || [...tokens].some(token => message.includes(token))) {
    return "The server returned an invalid or sensitive error message.";
  }
  return message;
}

/** Send one request. Every run rescans local logs, so an unsettled date needs no saved copy. */
async function submitUsage(
  config: StraudeConfig,
  base: UsageSubmitRequestV2,
  { waitForRateLimit, keepHigherTotals }: {
    waitForRateLimit: boolean;
    /** Automatic syncs accept the server's higher total for a past date. */
    keepHigherTotals: boolean;
  },
): Promise<SubmitResult> {
  let submitDeadline = Date.now() + SUBMIT_DEADLINE_MS;
  const tokens = new Set([config.token]);
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: base.timezone });
  const submitted: SubmitResult = {
    settled: new Set(), skipped: new Set(), rejected: new Set(), results: [],
    exitCode: CLI_EXIT.OK, stopped: false, identityConflict: false, retryCount: 0,
  };
  let retryable = base.entries;

  function reportOutcome(outcome: UsageOutcomeV2) {
    if (!outcome.error) return;
    const detail = safeSyncMessage(`${outcome.error.code}: ${outcome.error.message}`, tokens);
    console.error(`${outcome.date}: ${detail}`);
    reportUsagePushFailed(config, new Error("Usage date was rejected"), {
      command: "push",
      stage: "submit",
      request_id: base.request_id,
      error_code: outcome.error.code,
      outcome: outcome.status,
      retry_count: submitted.retryCount,
    });
  }

  for (let attempt = 0; retryable.length > 0; attempt += 1) {
    submitted.retryCount = attempt;
    const lastAttempt = attempt + 1 >= PROTOCOL_RETRY_ATTEMPTS;
    let serviceError: ApiHttpError | undefined;
    try {
      const rawResponse = await apiRequest<unknown>(
        config,
        "/api/usage/submit",
        {
          method: "POST",
          body: JSON.stringify({ ...base, entries: retryable }),
          headers: {
            "X-Straude-CLI-Version": CLI_VERSION,
            "X-Straude-Retry-Attempt": String(attempt),
          },
          timeoutMs: SUBMIT_DEADLINE_MS,
          reauthenticate: false,
          deadlineAt: submitDeadline,
          maxRetries: 0,
          acceptedStatuses: [400, 409, 503],
          onAcceptedError: (error) => { serviceError = error; },
        },
      );
      tokens.add(config.token);
      const parsed = parseUsageSubmitResponseV2(rawResponse);
      if (!parsed.ok) {
        if (serviceError) {
          serviceError = new ApiHttpError(
            apiErrorMessage(rawResponse) ?? serviceError.message,
            serviceError.status,
            serviceError.retryAfterMs,
          );
          throw serviceError;
        }
        throw new Error(
          `Invalid v2 usage response (${parsed.error.code}): ${parsed.error.message}`,
        );
      }
      if (parsed.value.request_id !== base.request_id) {
        throw new Error("Usage response request_id did not match the submitted request.");
      }
      const outcomes = new Map(parsed.value.outcomes.map((outcome) => [outcome.date, outcome]));
      if (outcomes.size !== retryable.length || retryable.some((entry) => !outcomes.has(entry.date))) {
        throw new Error("Usage response did not include exactly one outcome per submitted date.");
      }

      serviceError = undefined;
      const waiting: UsageOutcomeV2[] = [];
      for (const outcome of outcomes.values()) {
        if (outcome.status === "committed" || outcome.status === "unchanged") {
          submitted.settled.add(outcome.date);
          if (outcome.result) submitted.results.push({ date: outcome.date, ...outcome.result });
        } else if (outcome.status === "retryable_error") {
          waiting.push(outcome);
        } else if (keepHigherTotals && outcome.date < today && outcome.error?.code === "usage_regression_rejected") {
          submitted.settled.add(outcome.date);
          submitted.skipped.add(outcome.date);
        } else {
          reportOutcome(outcome);
          submitted.exitCode = CLI_EXIT.PERMANENT;
          if (outcome.status === "identity_conflict") submitted.identityConflict = submitted.stopped = true;
          else submitted.rejected.add(outcome.date);
        }
      }
      retryable = retryable.filter((entry) => outcomes.get(entry.date)!.status === "retryable_error");
      if (retryable.length === 0) break;
      const retryAfter = Math.max(0, ...waiting.map((outcome) => outcome.error?.retry_after_ms ?? 0));
      const delay = retryAfter > 0 ? retryAfter : Math.random() * 500 * 2 ** attempt;
      if (lastAttempt || Date.now() + delay >= submitDeadline) {
        waiting.forEach(reportOutcome);
        submitted.stopped = true;
        if (submitted.exitCode === CLI_EXIT.OK) submitted.exitCode = CLI_EXIT.TEMPORARY;
        break;
      }
      await sleep(delay);
    } catch (cause) {
      const error = serviceError ?? cause;
      if (error instanceof ApiHttpError && error.status === 401) {
        recordSyncHealth(config, "auth_required");
      }
      const exitCode = classifyError(error);
      if (exitCode === CLI_EXIT.TEMPORARY && !lastAttempt) {
        const retryAfter = error instanceof ApiHttpError
          ? error.retryAfterMs ?? 0
          : 0;
        const delay = retryAfter > 0
          ? retryAfter
          : Math.random() * 500 * 2 ** attempt;
        if (waitForRateLimit && error instanceof ApiHttpError && error.status === 429 && retryAfter > 0) {
          console.log(`Rate limited. Retrying in ${Math.ceil(delay / 1000)} seconds...`);
          submitDeadline += delay;
        }
        if (Date.now() + delay < submitDeadline) {
          await sleep(delay);
          continue;
        }
      }
      reportUsagePushFailed(config, error, {
        command: "push",
        stage: "submit",
        request_id: base.request_id,
        retry_count: attempt,
        error_code: error instanceof ApiHttpError ? `HTTP_${error.status}` : "SUBMIT_FAILED",
      });
      submitted.stopped = true;
      submitted.exitCode = exitCode;
      submitted.failureMessage = error instanceof SyntaxError
        ? "The server returned invalid JSON."
        : safeSyncMessage(errorMessage(error), tokens);
      break;
    }
  }
  return submitted;
}

function updateAccountConfig(accountKey: string, update: (current: StraudeConfig) => Partial<StraudeConfig>): void {
  updateConfig((current) => {
    if (!current) throw new Error("Authentication disappeared while syncing.");
    return syncAccountKey(current) === accountKey ? { ...current, ...update(current) } : current;
  });
}

function printDryRun(entries: CcusageDailyEntry[]): void {
  const agents = [...new Set(entries.flatMap((entry) => entry.agents))].sort();
  if (agents.length > 0) {
    console.log(`  Sources: ${agents.map(sourceDisplayLabel).join(", ")}`);
  }
  for (const entry of entries) {
    console.log(`  ${entry.date}:`);
    console.log(`    Cost: ${formatCost(entry.costUSD)}`);
    console.log(
      `    Tokens: ${formatTokens(entry.totalTokens)} (input: ${formatTokens(entry.inputTokens)}, output: ${formatTokens(entry.outputTokens)})`,
    );
    for (const agent of entry.agentBreakdown) {
      console.log(
        `    ${agent.agent}: ${formatCost(agent.costUSD)}, ${formatTokens(agent.totalTokens)} tokens`,
      );
    }
  }
  console.log("\n(dry run, nothing submitted)");
}

function printSubmitSuccess(
  entries: CcusageDailyEntry[],
  results: DatedUsageResult[],
  primary: DatedUsageResult | undefined,
): void {
  const totalCost = entries.reduce((sum, entry) => sum + entry.costUSD, 0);
  const totalTokens = entries.reduce((sum, entry) => sum + entry.totalTokens, 0);
  const agents = [...new Set(entries.flatMap((entry) => entry.agents))].sort();
  const created = results.filter((result) => result.action === "created").length;
  const updated = results.filter((result) => result.action === "updated").length;
  console.log("");
  console.log(
    `Synced ${entries.length} ${pluralize(entries.length, "day")} (${formatCost(totalCost)}, ${formatTokens(totalTokens)} tokens).`,
  );
  if (agents.length > 0) {
    console.log(`Sources: ${agents.map(sourceDisplayLabel).join(", ")}.`);
  }
  if (created > 0 || updated > 0) console.log(`Posted ${created}, updated ${updated}.`);
  if (primary) {
    console.log(`View it: ${primary.post_url}${primary.post_url.includes("?") ? "&" : "?"}edit=1`);
  }
}

async function renderDashboard(
  config: StraudeConfig,
  postUrl: string | undefined,
): Promise<{ rendered: boolean; durationMs: number }> {
  const startedAt = performance.now();
  try {
    const dashboard = await apiRequest<DashboardResponse>(
      config,
      "/api/cli/dashboard",
    );
    const { render } = await import("ink");
    const { createElement } = await import("react");
    const { PushSummary } = await import("../components/PushSummary.js");
    const { waitUntilExit } = render(createElement(PushSummary, { dashboard, postUrl }));
    await waitUntilExit();
    return { rendered: true, durationMs: elapsedMs(startedAt) };
  } catch (error) {
    console.log("Usage synced; dashboard unavailable.");
    posthog.capture({
      distinctId: getDistinctId(config),
      event: "dashboard_degraded",
      properties: {
        error_code: error instanceof ApiTimeoutError ? "DASHBOARD_TIMEOUT" : "DASHBOARD_UNAVAILABLE",
        duration_ms: elapsedMs(startedAt),
      },
    });
    return { rendered: false, durationMs: elapsedMs(startedAt) };
  }
}

function telemetryProperties(args: {
  timings: PushTimings;
  totalStartedAt: number;
  rangeMode: PushRangeMode;
  requestId?: string;
  pricingMode?: string;
  ccusageVersion?: string;
  retryCount?: number;
  pricingRetryCount?: number;
}): Record<string, string | number | undefined> {
  return {
    range_mode: args.rangeMode,
    request_id: args.requestId,
    pricing_mode: args.pricingMode,
    ccusage_version: args.ccusageVersion,
    retry_count: args.retryCount,
    pricing_retry_count: args.pricingRetryCount,
    telemetry_shutdown_timeout_ms: TELEMETRY_SHUTDOWN_TIMEOUT_MS,
    total_ms: elapsedMs(args.totalStartedAt),
    ...args.timings,
  };
}

async function authenticate(
  apiUrlOverride: string | undefined,
  nonInteractive: boolean,
  timings: PushTimings,
): Promise<StraudeConfig | null> {
  let config = loadConfig(apiUrlOverride);
  if (config) return config;
  if (nonInteractive) {
    console.error("AUTH_REQUIRED: Run `straude login` in an interactive terminal.");
    return null;
  }

  const startedAt = performance.now();
  try {
    console.log("After authentication, Straude will continue into your first sync here.");
    await loginCommand(apiUrlOverride, { requireInteractive: true });
  } catch (error) {
    if (error instanceof NonInteractiveLoginError) {
      console.error(`AUTH_REQUIRED: ${error.message}`);
      return null;
    }
    throw error;
  } finally {
    timings.auth_ms = elapsedMs(startedAt);
  }
  config = loadConfig(apiUrlOverride);
  if (!config) {
    console.error("Authentication completed without a saved Straude config.");
    return null;
  }
  return config;
}

export async function pushCommand(
  options: PushOptions,
  apiUrlOverride?: string,
): Promise<number> {
  const exit = await runPush(options, apiUrlOverride);
  if (exit !== "session_expired") return exit;
  // Signing in is its own step. Syncing is repeatable, so start over with fresh deadlines.
  const before = loadConfig(apiUrlOverride);
  await loginCommand(before?.api_url ?? apiUrlOverride, { requireInteractive: true });
  const after = loadConfig(apiUrlOverride);
  if (!before || !after || syncAccountKey(before) !== syncAccountKey(after)) {
    console.error("You signed in to a different account. Run `straude` again to sync it.");
    return CLI_EXIT.AUTH_REQUIRED;
  }
  const retried = await runPush(options, apiUrlOverride);
  return retried === "session_expired" ? CLI_EXIT.AUTH_REQUIRED : retried;
}

async function runPush(
  options: PushOptions,
  apiUrlOverride?: string,
): Promise<number | "session_expired"> {
  const totalStartedAt = performance.now();
  const timings: PushTimings = {};
  const nonInteractive = options.nonInteractive === true || !isInteractive();
  const config = await authenticate(apiUrlOverride, nonInteractive, timings);
  if (!config) return CLI_EXIT.AUTH_REQUIRED;

  const accountKey = syncAccountKey(config);
  if (options.syncAccount && (!config.auto_push?.enabled || options.syncAccount !== accountKey)) {
    console.error("This automatic sync is no longer authorized for the active account. Run `straude --auto` to reinstall.");
    return CLI_EXIT.PERMANENT;
  }
  if (loadWorkspaceSource()) return workspacePush(config, options);

  const timezone = resolveLocalTimezone();
  const today = new Date();
  const migrationPending = !config.usage_protocol_v2_migration_completed_at;
  const resolution = resolvePushDateRange({
    today,
    options: { date: options.date, days: options.days },
    lastPushDate: config.last_push_date,
    shouldRunMigrationBackfill: migrationPending,
    shouldRunCollectorUpgrade: isNewerCollectorVersion(
      getInstalledCcusageVersion(),
      config.ccusage_version_pushed,
    ),
  });
  if (!resolution.ok) {
    console.error(resolution.error);
    return CLI_EXIT.PERMANENT;
  }

  const since = localDateToCalendarDate(resolution.since);
  const until = localDateToCalendarDate(resolution.until);
  if (resolution.mode === "incremental" && config.last_push_date
    && addCalendarDays(config.last_push_date, 1) < since) {
    console.error(`Usage before ${since} is outside the server's ${MAX_BACKFILL_DAYS}-day window. Syncing the available dates.`);
  }
  const rangeDates = listCalendarDates(since, until);
  const explicit = resolution.mode === "explicit_date" || resolution.mode === "explicit_days";
  const keepHigherTotals = resolution.mode === "incremental" || resolution.mode === "collector_upgrade";
  const migrating = migrationPending
    && (resolution.mode === "first_sync" || resolution.mode === "migration");
  const waitForRateLimit = !nonInteractive && resolution.mode === "explicit_days";
  const protectedDates = new Set<string>();
  function printProtectedUsage(): void {
    if (!protectedDates.size) return;
    const period = protectedDates.size <= 2
      ? [...protectedDates].sort().join(" and ")
      : `${protectedDates.size} days`;
    console.warn(`Kept higher saved totals for ${period}.`);
    protectedDates.clear();
  }

  let noteTarget: DatedUsageResult | undefined;
  const release = options.dryRun ? () => {} : await acquireSyncLease({ interactive: !nonInteractive });
  if (!release) {
    if (nonInteractive && !explicit) {
      console.log("Another sync is running. The next sync will include this usage.");
      return CLI_EXIT.OK;
    }
    console.error(`Another sync is still running${nonInteractive ? "" : " after 30 seconds"}. Retry later.`);
    return CLI_EXIT.TEMPORARY;
  }

  try {
    // Enrollment holds this same lease; never replay a public outbox after it.
    if (loadWorkspaceSource()) {
      console.error("This installation is now private. Run `straude` again to sync its workspace.");
      return CLI_EXIT.TEMPORARY;
    }

    let syncedAny = false;
    const recordSettled = (result: SubmitResult): void => {
      for (const date of result.skipped) protectedDates.add(date);
      if (result.settled.size === result.skipped.size) return;
      syncedAny = true;
      if (result.exitCode === CLI_EXIT.OK) recordSyncHealth(config, "success");
    };
    function reportFailure(result: SubmitResult): number | "session_expired" {
      if (result.exitCode === CLI_EXIT.AUTH_REQUIRED && !nonInteractive) return "session_expired";
      if (result.failureMessage && result.exitCode !== CLI_EXIT.AUTH_REQUIRED) {
        console.error(`Sync error: ${result.failureMessage}`);
      }
      const summary = syncedAny ? "Usage was partially synced." : "No usage was synced.";
      const guidance = result.identityConflict
        ? "Device identity conflict. Run `straude devices` in an interactive terminal to resolve it."
        : result.exitCode === CLI_EXIT.AUTH_REQUIRED
        ? "AUTH_REQUIRED: Run `straude login` in an interactive terminal."
        : result.exitCode === CLI_EXIT.PERMANENT
        ? "Fix the reported error before retrying."
        : "The next sync will retry the remaining dates.";
      console.error(`${summary} ${guidance}`);
      return result.exitCode;
    }

    // Finish uploads saved by CLI 0.5.0 and earlier. A date that can no longer be
    // sent as saved joins this scan and keeps its copy until the scan settles it.
    const rescans = new Map<string, SavedUpload[]>();
    const savedUploads = options.dryRun ? [] : loadSavedUploads().filter((saved) => saved.account_key === accountKey);
    for (const saved of savedUploads) {
      const sendable = isSupportedCcusageVersion(saved.request.collector.version)
        ? partitionUsage(saved.request).filter((entries) => !exceedsUsageLimit({ ...saved.request, entries }))
        : [];
      for (const entries of sendable) {
        const result = await submitUsage(config, { ...saved.request, entries }, { waitForRateLimit, keepHigherTotals: true });
        removeSavedDates(saved, new Set([...result.settled, ...result.rejected]));
        recordSettled(result);
        if (result.stopped) return reportFailure(result);
      }
      const sent = new Set(sendable.flat().map((entry) => entry.date));
      const unsent = saved.request.entries.map((entry) => entry.date).filter((date) => !sent.has(date));
      const expired = unsent.filter((date) => !isWithinBackfillWindow(date, today));
      if (expired.length) {
        console.error(`Saved usage for ${expired.join(", ")} is older than the server accepts. Removed it.`);
        removeSavedDates(saved, new Set(expired));
      }
      for (const date of unsent) {
        if (!expired.includes(date)) rescans.set(date, [...rescans.get(date) ?? [], saved]);
      }
    }
    const queuedDates = options.dryRun ? [] : loadQueuedDates(accountKey).filter((date) => isWithinBackfillWindow(date, today));

    const requested = new Set([...rangeDates, ...queuedDates, ...rescans.keys()]);
    const requestedDates = [...requested].sort();
    const effectiveSince = requestedDates[0]!;
    const effectiveUntil = requestedDates.at(-1)!;
    console.log(
      effectiveSince === effectiveUntil
        ? `Pushing usage for ${effectiveSince}...`
        : `Pushing usage for ${effectiveSince} to ${effectiveUntil}...`,
    );

    const spinner = new Spinner("scan");
    spinner.start();
    const collectionStartedAt = performance.now();
    let collected: Awaited<ReturnType<typeof collectCcusageUsageAsync>>;
    try {
      collected = await collectCcusageUsageAsync(
        compactCalendarDate(effectiveSince),
        compactCalendarDate(effectiveUntil),
        options.timeoutMs,
        {
          pricingMode: CCUSAGE_DEFAULT_PRICING_MODE,
          timezone,
        },
      );
      timings.collection_ms = elapsedMs(collectionStartedAt);
    } catch (error) {
      timings.collection_ms = elapsedMs(collectionStartedAt);
      const exitCode = classifyError(error);
      reportUsagePushFailed(config, error, {
        command: "push",
        stage: "scan",
        error_code: error instanceof PricingUnavailableError
          ? "PRICING_UNAVAILABLE"
          : "COLLECTOR_INVALID",
        ...telemetryProperties({
          timings,
          totalStartedAt,
          rangeMode: resolution.mode,
          pricingMode: CCUSAGE_DEFAULT_PRICING_MODE,
        }),
      });
      console.error(`\nFailed to collect usage: ${errorMessage(error)}`);
      return exitCode;
    } finally {
      spinner.stop();
    }

    const entries = collected.data.filter((entry) => requested.has(entry.date));
    const unexpectedDates = collected.data
      .filter((entry) => entry.date < effectiveSince || entry.date > effectiveUntil)
      .map((entry) => entry.date);
    if (unexpectedDates.length > 0) {
      console.error(`Collector returned dates outside the requested range: ${unexpectedDates.join(", ")}`);
      return CLI_EXIT.PERMANENT;
    }

    if (options.dryRun) {
      printDryRun(entries);
      return CLI_EXIT.OK;
    }

    const correctableDates = new Set<string>();
    if (migrating) {
      // A later run must never extend correction authority to newly collected days.
      const through = config.usage_protocol_v2_migration_through ?? until;
      if (!config.usage_protocol_v2_migration_through) {
        updateAccountConfig(accountKey, () => ({ usage_protocol_v2_migration_through: through }));
      }
      for (const date of rangeDates) if (date <= through) correctableDates.add(date);
    }
    const request = entries.length > 0
      ? createRequest({ config, timezone, collector: collected.collector, entries, correctableDates })
      : undefined;
    const unsettled = new Set(entries.map((entry) => entry.date));

    /** The saved state is one date: everything up to it in this range has settled. */
    function saveProgress(): void {
      const blockedAt = rangeDates.findIndex((date) => unsettled.has(date));
      const confirmed = explicit ? undefined : rangeDates.at(blockedAt === -1 ? -1 : blockedAt - 1);
      updateAccountConfig(accountKey, (current) => ({
        ...(confirmed && blockedAt !== 0 && (!current.last_push_date || current.last_push_date < confirmed)
          ? { last_push_date: confirmed } : {}),
        ...(migrating && blockedAt === -1
          ? { usage_protocol_v2_migration_completed_at: new Date().toISOString() } : {}),
        ...(request?.installation.previous_device_id && syncedAny
          ? { previous_device_id_migrated_at: new Date().toISOString() } : {}),
      }));
    }

    const submitted: SubmitResult = {
      settled: new Set(), skipped: new Set(), rejected: new Set(), results: [],
      exitCode: CLI_EXIT.OK, stopped: false, retryCount: 0, identityConflict: false,
    };
    const oversized: string[] = [];
    const syncSpinner = new Spinner("sync");
    syncSpinner.start();
    const submitStartedAt = performance.now();
    try {
      for (const [index, part] of (request ? partitionUsage(request) : []).entries()) {
        const upload = { ...request!, ...(index ? { request_id: randomUUID() } : {}), entries: part };
        if (exceedsUsageLimit(upload)) {
          oversized.push(part[0]!.date);
          continue;
        }
        const result = await submitUsage(config, upload, { waitForRateLimit, keepHigherTotals });
        recordSettled(result);
        for (const date of result.settled) {
          // The saved copy was too large or from a refused collector, so it could never be sent.
          unsettled.delete(date);
          submitted.settled.add(date);
          for (const saved of rescans.get(date) ?? []) removeSavedDates(saved, new Set([date]));
        }
        for (const date of result.skipped) submitted.skipped.add(date);
        submitted.results.push(...result.results);
        submitted.retryCount += result.retryCount;
        if (result.settled.size) saveProgress();
        if (result.exitCode !== CLI_EXIT.OK) {
          submitted.exitCode = result.exitCode;
          submitted.identityConflict ||= result.identityConflict;
          submitted.failureMessage = result.failureMessage;
          // A rejected date stays behind the saved progress without holding back later ones.
          submitted.stopped = result.stopped;
          if (result.stopped) break;
        }
      }
      timings.submit_ms = elapsedMs(submitStartedAt);
    } finally {
      syncSpinner.stop();
    }
    for (const date of oversized) {
      console.error(`${date} alone exceeds 256 KiB and cannot sync. It stays in your local logs. Contact support.`);
    }
    if ((resolution.mode === "collector_upgrade" || resolution.mode === "first_sync") && !submitted.stopped) {
      // The same collector would be refused again, so don't repeat the full window.
      updateAccountConfig(accountKey, () => ({ ccusage_version_pushed: collected.version }));
    }
    if (submitted.exitCode !== CLI_EXIT.OK) return reportFailure(submitted);
    if (oversized.length) return CLI_EXIT.PERMANENT;

    for (const date of rescans.keys()) {
      if (!submitted.settled.has(date)) {
        console.error(`Usage saved for ${date} by an earlier version is no longer in your local logs. Restore them and run \`straude push --date ${date}\`.`);
      }
    }
    clearQueuedDates(accountKey);
    if (entries.length === 0) {
      saveProgress();
      console.log(syncedAny ? "Usage is up to date." : "No usage data found for this period.");
      return CLI_EXIT.OK;
    }
    const synced = entries.filter((entry) => !submitted.skipped.has(entry.date));
    if (synced.length === 0) return CLI_EXIT.OK;
    const latest = submitted.results.reduce<DatedUsageResult | undefined>(
      (last, row) => !last || row.date > last.date ? row : last, undefined,
    );
    printSubmitSuccess(synced, submitted.results, latest);
    printProtectedUsage();
    const dashboard = nonInteractive
      ? { rendered: false, durationMs: 0 }
      : await renderDashboard(config, latest?.post_url);
    timings.dashboard_ms = dashboard.durationMs;

    posthog.capture({
      distinctId: getDistinctId(config),
      event: "usage_pushed",
      properties: {
        protocol_version: 2,
        days_pushed: synced.length,
        dates_created: submitted.results.filter((result) => result.action === "created").length,
        dates_updated: submitted.results.filter((result) => result.action === "updated").length,
        total_cost_usd: synced.reduce((sum, entry) => sum + entry.costUSD, 0),
        total_tokens: synced.reduce((sum, entry) => sum + entry.totalTokens, 0),
        dashboard_rendered: dashboard.rendered,
        ...telemetryProperties({
          timings,
          totalStartedAt,
          rangeMode: resolution.mode,
          requestId: request?.request_id,
          pricingMode: collected.collector.pricing_mode,
          ccusageVersion: collected.version,
          retryCount: submitted.retryCount,
          pricingRetryCount: collected.pricingRetryCount ?? 0,
        }),
      },
    });
    if (!nonInteractive && latest?.action === "created") noteTarget = latest;

  } finally {
    release();
    printProtectedUsage();
  }
  if (noteTarget) {
    try {
      const title = await promptBuildNote(noteTarget.date);
      if (title) {
        await apiRequest(config, `/api/posts/${noteTarget.post_id}/build-note`, {
          method: "POST", body: JSON.stringify({ title }),
        });
        console.log("Build note saved.");
        posthog.capture({ distinctId: getDistinctId(config), event: "build_note_saved", properties: { surface: "cli" } });
      }
    } catch (error) {
      console.error(`Usage synced. Could not save build note: ${errorMessage(error)}. Edit it at ${noteTarget.post_url}?edit=1`);
    }
  }
  return CLI_EXIT.OK;
}
