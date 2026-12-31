import { classifyError, CLI_EXIT } from "../lib/exit.js";
import { loadWorkspaceSource } from "../lib/workspace-source.js";
import { workspacePush } from "./workspace.js";
import { exceedsUsageLimit } from "../lib/usage-batches.js";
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
import { MAX_BACKFILL_DAYS, DEFAULT_SYNC_DAYS, CLI_VERSION } from "../config.js";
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
  loadPendingBatches,
  removePendingBatch,
  replacePendingBatch,
  upsertPendingBatch,
  type PendingRangeMode,
  type PendingUsageBatch,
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

type PushRangeMode = PendingRangeMode;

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

interface SubmitBatchResult {
  complete: boolean;
  exitCode: number;
  results: DatedUsageResult[];
  skippedDates: Set<string>;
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

  const nextUncommitted = args.lastPushDate;
  const oldestAccepted = addCalendarDays(today, -MAX_BACKFILL_DAYS);
  const since = nextUncommitted < oldestAccepted ? oldestAccepted : nextUncommitted;
  const until = calendarDaysBetween(since, today) >= DEFAULT_SYNC_DAYS
    ? addCalendarDays(since, DEFAULT_SYNC_DAYS - 1)
    : today;
  return {
    ok: true,
    since: dateFromInput(since),
    until: dateFromInput(until),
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
  migrationThrough?: string;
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
    entries: args.entries.map((entry) => createUsageEntry(entry, !!args.migrationThrough && entry.date <= args.migrationThrough)),
  };
  const parsed = parseUsageSubmitV2(request);
  if (!parsed.ok) {
    throw new Error(
      `Refusing to persist an invalid usage request (${parsed.error.code} at ${parsed.error.path ?? "request"}): ${parsed.error.message}`,
    );
  }
  return parsed.value;
}

function coversUsage(entry: UsageEntryV2, saved: UsageEntryV2, requireTotals = true): boolean {
  return entry.date === saved.date && saved.agents.every(source =>
    entry.agents.some(agent => agent.agent === source.agent && (!requireTotals || agent.total_tokens >= source.total_tokens)));
}

async function recollectUnsupportedPendingBatch(
  config: StraudeConfig,
  pending: PendingUsageBatch,
  timeoutMs?: number,
): Promise<PendingUsageBatch[] | null> {
  if (!isSupportedCcusageVersion(getInstalledCcusageVersion())) {
    throw new Error("Update with npx straude@latest before recollecting the saved usage batch.");
  }
  if (pending.request.entries.some((entry) => (
    entry.agents.some((agent) => agent.agent === "legacy-unpartitioned")
  ))) {
    throw new Error("Saved legacy usage has no source inventory. Keep the saved batch and restore complete local logs before manual recovery; it cannot be safely recollected automatically.");
  }
  const dates = pending.request.entries.map((entry) => entry.date).sort();
  if (dates.length === 0) throw new Error("Saved usage batch has no dates to recollect.");
  const collected = await collectCcusageUsageAsync(
    compactCalendarDate(dates[0]!),
    compactCalendarDate(dates.at(-1)!),
    timeoutMs,
    { pricingMode: CCUSAGE_DEFAULT_PRICING_MODE, timezone: pending.request.timezone },
  );
  const byDate = new Map(collected.data.map((entry) => [entry.date, entry]));
  const oversized = exceedsUsageLimit(pending.request);
  const entries: UsageEntryV2[] = [];
  for (const original of pending.request.entries) {
    const fresh = byDate.get(original.date);
    const sources = new Set(fresh?.agentBreakdown.map((agent) => agent.agent));
    if (!fresh || original.agents.some((agent) => (
      !sources.has(agent.agent)
    ))) {
      if (oversized) return null;
      throw new Error(`Saved usage for ${original.date} could not be fully recollected. Restore complete local logs and retry; the saved batch is unchanged.`);
    }
    const entry: UsageEntryV2 = {
      ...createUsageEntry(fresh, false),
      ...(original.authoritative_correction !== undefined
        ? { authoritative_correction: original.authoritative_correction } : {}),
      ...(original.migration_id ? { migration_id: original.migration_id } : {}),
    };
    if (oversized && !coversUsage(entry, original)) {
      console.error(`Saved usage for ${original.date} exceeds the recollected totals. Restore complete local logs and retry.`);
      return null;
    }
    entry.content_hash = usageHash(entry);
    entries.push(entry);
  }
  const request = createRequest({
    config,
    timezone: pending.request.timezone,
    collector: collected.collector,
    entries: pending.request.entries.map((entry) => byDate.get(entry.date)!),
  });
  const replacement: PendingUsageBatch = {
    ...pending,
    request: {
      ...request,
      installation: pending.request.installation,
      entries,
    },
    created_at: new Date().toISOString(),
  };
  return replacePendingBatch(pending, replacement);
}

function outcomeExitCode(outcomes: UsageOutcomeV2[]): number {
  if (outcomes.some((outcome) => (
    outcome.status === "permanent_error" || outcome.status === "identity_conflict"
  ))) {
    return CLI_EXIT.PERMANENT;
  }
  if (outcomes.some((outcome) => outcome.status === "retryable_error")) {
    return CLI_EXIT.TEMPORARY;
  }
  return CLI_EXIT.OK;
}

function sleep(delayMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}

function isCatchUp(batch: PendingUsageBatch, date: string): boolean {
  return (batch.range_mode === "incremental" || batch.range_mode === "collector_upgrade")
    && !batch.explicit_dates?.includes(date);
}

function safeSyncMessage(message: string, tokens: Set<string>): string {
  if (/<[!/?a-z]|\bbearer\s|\beyJ[\w-]+\.[\w-]+\./i.test(message)
    || [...tokens].some(token => message.includes(token))) {
    return "The server returned an invalid or sensitive error message.";
  }
  return message;
}

async function submitBatch(
  config: StraudeConfig,
  batch: PendingUsageBatch,
  waitForRateLimit: boolean,
  onSettled: (entry: UsageEntryV2, outcome: "accepted" | "skipped") => void,
): Promise<SubmitBatchResult> {
  let submitDeadline = Date.now() + SUBMIT_DEADLINE_MS;
  const tokens = new Set([config.token]);
  const terminal = new Map<string, UsageOutcomeV2>();
  const skippedDates = new Set<string>();
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: batch.request.timezone });
  let retryable = [...batch.request.entries];
  let remaining = [...batch.request.entries];
  let lastAttempt = 0;

  function reportRejection(outcome: UsageOutcomeV2) {
    if (!outcome.error) return;
    const detail = safeSyncMessage(`${outcome.error.code}: ${outcome.error.message}`, tokens);
    console.error(`${outcome.date}: ${detail}`);
    reportUsagePushFailed(config, new Error("Usage date was rejected"), {
      command: "push",
      stage: "submit",
      request_id: batch.request.request_id,
      error_code: outcome.error.code,
      outcome: outcome.status,
      retry_count: lastAttempt,
    });
  }

  for (let attempt = 0; attempt < PROTOCOL_RETRY_ATTEMPTS && retryable.length > 0; attempt += 1) {
    lastAttempt = attempt;
    const request: UsageSubmitRequestV2 = {
      ...batch.request,
      entries: retryable,
    };
    let serviceError: ApiHttpError | undefined;
    try {
      const rawResponse = await apiRequest<unknown>(
        config,
        "/api/usage/submit",
        {
          method: "POST",
          body: JSON.stringify(request),
          headers: {
            "X-Straude-CLI-Version": CLI_VERSION,
            "X-Straude-Retry-Attempt": String(attempt),
          },
          timeoutMs: SUBMIT_DEADLINE_MS,
          onInteractiveLogin: () => {
            tokens.add(config.token);
            submitDeadline = Date.now() + SUBMIT_DEADLINE_MS;
          },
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
      if (parsed.value.request_id !== batch.request.request_id) {
        throw new Error("Usage response request_id did not match the submitted request.");
      }
      const submittedDates = new Set(retryable.map((entry) => entry.date));
      const outcomeDates = new Set(parsed.value.outcomes.map((outcome) => outcome.date));
      if (
        outcomeDates.size !== submittedDates.size
        || [...submittedDates].some((date) => !outcomeDates.has(date))
      ) {
        throw new Error("Usage response did not include exactly one outcome per submitted date.");
      }

      serviceError = undefined;
      for (const outcome of parsed.value.outcomes) {
        terminal.set(outcome.date, outcome);
        if (isCatchUp(batch, outcome.date) && outcome.date < today && outcome.status === "permanent_error"
          && outcome.error?.code === "usage_regression_rejected") {
          skippedDates.add(outcome.date);
        } else if (outcome.status === "permanent_error") {
          reportRejection(outcome);
        }
      }
      remaining = remaining.filter(entry => {
        const status = terminal.get(entry.date)?.status;
        const skipped = skippedDates.has(entry.date);
        if (status !== "committed" && status !== "unchanged" && !skipped) return true;
        // Compare usage alone after replay, even if migration authority has expired.
        batch.settled_hashes ??= {};
        batch.settled_hashes[entry.date] = entry.authoritative_correction
          ? usageHash({ ...entry, authoritative_correction: false, migration_id: undefined })
          : entry.content_hash;
        onSettled(entry, skipped ? "skipped" : "accepted");
        return false;
      });
      const queued = batch.request.entries.filter((entry) => {
        const status = terminal.get(entry.date)?.status;
        return status === "retryable_error" || status === "identity_conflict";
      });
      const permanentDates = new Set(
        [...terminal.values()]
          .filter((outcome) => outcome.status === "permanent_error" && !skippedDates.has(outcome.date))
          .map((outcome) => outcome.date),
      );
      if (queued.length > 0) {
        const firstPermanentIndex = batch.requested_dates.findIndex(
          (date) => permanentDates.has(date),
        );
        const originalWatermarkIndex = batch.watermark_date
          ? batch.requested_dates.indexOf(batch.watermark_date)
          : -1;
        const safeWatermarkIndex = firstPermanentIndex === -1
          ? originalWatermarkIndex
          : Math.min(originalWatermarkIndex, firstPermanentIndex - 1);
        const { watermark_date: _watermark, ...batchWithoutWatermark } = batch;
        upsertPendingBatch({
          ...batchWithoutWatermark,
          request: { ...batch.request, entries: queued },
          ...(safeWatermarkIndex >= 0
            ? { watermark_date: batch.requested_dates[safeWatermarkIndex] }
            : {}),
          migration_pending: batch.migration_pending && permanentDates.size === 0,
        });
      } else if (permanentDates.size > 0) {
        removePendingBatch(batch.request.request_id);
      }
      retryable = queued.filter((entry) => terminal.get(entry.date)?.status === "retryable_error");

      if (retryable.length > 0 && attempt + 1 < PROTOCOL_RETRY_ATTEMPTS) {
        const retryAfter = Math.max(
          0,
          ...retryable.map((entry) => terminal.get(entry.date)?.error?.retry_after_ms ?? 0),
        );
        const delay = retryAfter > 0 ? retryAfter : Math.random() * 500 * 2 ** attempt;
        if (Date.now() + delay >= submitDeadline) break;
        await sleep(delay);
      }
    } catch (cause) {
      const error = serviceError ?? cause;
      if (error instanceof ApiHttpError && error.status === 401) {
        recordSyncHealth(config, "auth_required");
      }
      const exitCode = classifyError(error);
      if (exitCode === CLI_EXIT.TEMPORARY && attempt + 1 < PROTOCOL_RETRY_ATTEMPTS) {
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
        request_id: batch.request.request_id,
        retry_count: attempt,
        error_code: error instanceof ApiHttpError ? `HTTP_${error.status}` : "SUBMIT_FAILED",
      });
      return {
        complete: false,
        exitCode,
        results: [],
        failureMessage: error instanceof SyntaxError
          ? "The server returned invalid JSON."
          : safeSyncMessage(errorMessage(error), tokens),
        skippedDates,
        identityConflict: false,
        retryCount: attempt,
      };
    }
  }

  const outcomes = remaining
    .map((entry) => terminal.get(entry.date))
    .filter((outcome): outcome is UsageOutcomeV2 => outcome !== undefined);
  const exitCode = outcomeExitCode(outcomes);
  for (const outcome of outcomes) {
    if (outcome.status !== "permanent_error") reportRejection(outcome);
  }
  const results = [...terminal.values()]
    .flatMap((outcome): DatedUsageResult[] => (
      !skippedDates.has(outcome.date) && outcome.result ? [{ date: outcome.date, ...outcome.result }] : []
    ));
  if (remaining.length === 0) {
    return {
      complete: true,
      exitCode: CLI_EXIT.OK,
      results,
      skippedDates,
      identityConflict: false,
      retryCount: lastAttempt,
    };
  }
  return {
    complete: false,
    exitCode: exitCode === CLI_EXIT.OK ? CLI_EXIT.TEMPORARY : exitCode,
    results,
    skippedDates,
    identityConflict: outcomes.some((outcome) => outcome.status === "identity_conflict"),
    retryCount: lastAttempt,
  };
}

function isMigration(batch: PendingUsageBatch): boolean {
  // Only the final split has migration_pending, but every part must settle.
  return batch.migration_pending || batch.range_mode === "migration" || batch.range_mode === "first_sync";
}

function advanceCompletedBatch(batch: PendingUsageBatch): StraudeConfig {
  const migrationComplete = batch.migration_pending && !loadPendingBatches().some(other =>
    other.account_key === batch.account_key && other.request.request_id !== batch.request.request_id && isMigration(other)
    && !(other.request.entries.length === 1 && exceedsUsageLimit(other.request)));
  return updateConfig((current) => {
    if (!current) throw new Error("Authentication disappeared while syncing.");
    if (syncAccountKey(current) !== batch.account_key) return current;
    const {
      codex_native_repair_completed_at: _obsoleteRepair,
      codex_native_last_token_usage_repair_completed_at: _obsoleteLastTokenRepair,
      ccusage_v20_migration_completed_at: _obsoleteV20Migration,
      ...preserved
    } = current;
    const automatic = batch.range_mode === "incremental"
      || batch.range_mode === "first_sync"
      || batch.range_mode === "migration"
      || batch.range_mode === "collector_upgrade";
    if (batch.after_date && (!current.last_push_date || current.last_push_date < batch.after_date)) return current;
    const lastDate = batch.watermark_date;
    return {
      ...preserved,
      ...(automatic && lastDate ? {
        last_push_date: current.last_push_date && current.last_push_date > lastDate
          ? current.last_push_date : lastDate,
      } : {}),
      ...(migrationComplete
        ? { usage_protocol_v2_migration_completed_at: new Date().toISOString() }
        : {}),
      ...(batch.request.installation.previous_device_id
        ? { previous_device_id_migrated_at: new Date().toISOString() }
        : {}),
    };
  });
}

function recordPushedCcusageVersion(accountKey: string, version: string): void {
  updateConfig((current) => {
    if (!current) throw new Error("Authentication disappeared while syncing.");
    if (syncAccountKey(current) !== accountKey) return current;
    return { ...current, ccusage_version_pushed: version };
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
  let requestedDates = listCalendarDates(since, until);
  const automaticWatermarkDate = (
    resolution.mode === "incremental"
    || resolution.mode === "first_sync"
    || resolution.mode === "migration"
    || resolution.mode === "collector_upgrade"
  )
    ? requestedDates.at(-1)
    : undefined;
  const isMigrationBatch = resolution.mode === "first_sync"
    || resolution.mode === "migration";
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
  const lease = options.dryRun ? { queuedDates: [], explicitDates: [], acknowledgeQueuedDates() {}, release() {} } : await acquireSyncLease({
    accountKey,
    explicit: resolution.mode === "explicit_date" || resolution.mode === "explicit_days",
    dates: requestedDates,
    interactive: !nonInteractive,
  });
  if (!lease) {
    if (nonInteractive) {
      console.log("Sync already running; requested dates were safely queued.");
      return CLI_EXIT.OK;
    }
    console.error("Another sync is still running after 30 seconds. Retry later.");
    return CLI_EXIT.TEMPORARY;
  }

  try {
    // Enrollment holds this same lease; never replay a public outbox after it.
    if (loadWorkspaceSource()) {
      console.error("This installation is now private. Run `straude` again to sync its workspace.");
      return CLI_EXIT.TEMPORARY;
    }
    const expiredDates = lease.queuedDates.filter((date) => !isWithinBackfillWindow(date, today));
    if (expiredDates.length) lease.acknowledgeQueuedDates(expiredDates);
    const eligibleDates = lease.queuedDates.filter((date) => !expiredDates.includes(date));
    const queuedDatesToConsume = resolution.mode === "first_sync" || resolution.mode === "migration"
      ? eligibleDates.filter((date) => requestedDates.includes(date))
      : eligibleDates;
    if (queuedDatesToConsume.length > 0) {
      const allDates = [...new Set([...requestedDates, ...queuedDatesToConsume])].sort();
      requestedDates = allDates;

    }

    const oversized = new Map<string, PendingUsageBatch[]>();
    function canReplace(entry: UsageEntryV2, previous: PendingUsageBatch, replacement: PendingUsageBatch | "accepted" | "skipped") {
      if (replacement === "skipped" && !isCatchUp(previous, entry.date)) return false;
      if (typeof replacement !== "string") {
        if (isMigration(previous) && !isMigration(replacement)) return false;
        if (isCatchUp(replacement, entry.date) && !isCatchUp(previous, entry.date)) return false;
      }
      return coversUsage(entry, previous.request.entries[0]!, replacement !== "accepted");
    }
    let syncedAny = false;
    function reportFailure(result: SubmitBatchResult): number {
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
        : "Saved dates will retry on the next sync.";
      console.error(`${summary} ${guidance}`);
      return result.exitCode;
    }
    function retireCovered(entry: UsageEntryV2, replacement: PendingUsageBatch | "accepted" | "skipped") {
      if (replacement === "accepted") syncedAny = true;
      if (replacement === "skipped") protectedDates.add(entry.date);
      const saved = oversized.get(entry.date);
      if (!saved) return;
      const remaining = saved.filter(previous => {
        if (!canReplace(entry, previous, replacement)) return true;
        removePendingBatch(previous.request.request_id);
        return false;
      });
      if (remaining.length) oversized.set(entry.date, remaining);
      else oversized.delete(entry.date);
    }
    function rememberOversized(part: PendingUsageBatch) {
      const entry = part.request.entries[0]!;
      retireCovered(entry, part);
      oversized.set(entry.date, [...oversized.get(entry.date) ?? [], part]);
    }
    function reportOversized() {
      for (const date of oversized.keys()) {
        console.error(`${date} alone exceeds 256 KiB. Saved usage remains in the outbox. Contact support.`);
      }
    }
    let updatedConfig = config;
    const settledHashes: Record<string, string> = {};
    function finishPart(part: PendingUsageBatch, parts: PendingUsageBatch[]) {
      Object.assign(settledHashes, part.settled_hashes);
      // A pre-existing watermark cannot prove that this split's earlier requests committed.
      const complete = !part.after_request_id && !part.requested_dates.some(date =>
        oversized.has(date) && (!part.watermark_date || date <= part.watermark_date));
      if (complete) updatedConfig = advanceCompletedBatch(part);
      removePendingBatch(part.request.request_id, {
        committed: complete ? { watermark: part.watermark_date, remaining: parts, settledHashes: part.settled_hashes } : undefined,
      });
    }
    const backlog = options.dryRun ? [] : loadPendingBatches();
    // A retry must never extend correction authority to newly collected days.
    let migrationThrough = config.usage_protocol_v2_migration_through;
    function pinMigration(batch: PendingUsageBatch) {
      if (!migrationPending || migrationThrough || !isMigration(batch)) return;
      migrationThrough = batch.requested_dates.at(-1);
      updateConfig(current => {
        if (!current || syncAccountKey(current) !== accountKey) throw new Error("Account changed while syncing.");
        return { ...current, usage_protocol_v2_migration_through: migrationThrough };
      });
    }
    while (backlog.length) {
      const pending = backlog.shift()!;
      if (pending.account_key !== accountKey) continue;
      pinMigration(pending);
      if (pending.request.entries.length > 1 && exceedsUsageLimit(pending.request)) {
        backlog.unshift(...upsertPendingBatch(pending));
        continue;
      }
      if (!isSupportedCcusageVersion(pending.request.collector.version)) {
        console.log("Recollecting a saved usage batch with the upgraded ccusage collector...");
        try {
          const replacements = await recollectUnsupportedPendingBatch(config, pending, options.timeoutMs);
          if (!replacements) {
            rememberOversized(pending);
            continue;
          }
          const next = backlog.find(candidate => candidate.after_request_id === pending.request.request_id);
          if (next) next.after_request_id = replacements.at(-1)!.request.request_id;
          backlog.unshift(...replacements);
          continue;
        } catch (error) {
          console.error(`Saved usage is preserved. ${errorMessage(error)}`);
          return classifyError(error);
        }
      }
      if (exceedsUsageLimit(pending.request)) {
        rememberOversized(pending);
        continue;
      }
      const pendingResult = await submitBatch(config, pending, waitForRateLimit, retireCovered);
      if (!pendingResult.complete) {
        return reportFailure(pendingResult);
      }
      finishPart(pending, backlog);
      if (pendingResult.skippedDates.size < pending.request.entries.length) {
        recordSyncHealth(config, "success");
      }
    }

    // An indivisible day must not pin every later automatic scan to the same week.
    const blocked = requestedDates.some(date => oversized.has(date));
    if (blocked && resolution.mode === "incremental") {
      requestedDates = [...new Set([...requestedDates, ...listCalendarDates(since, localDateToCalendarDate(today))])].sort();
    }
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

    const requested = new Set(requestedDates);
    let entries = collected.data.filter((entry) => requested.has(entry.date));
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

    const hadUsage = entries.length > 0;
    entries = entries.filter(entry => !settledHashes[entry.date]
      || createUsageEntry(entry, false).content_hash !== settledHashes[entry.date]);
    if (entries.length === 0) {
      reportOversized();
      if (blocked) return CLI_EXIT.PERMANENT;
      const emptyBatch: PendingUsageBatch = {
        account_key: accountKey,
        request: {
          protocol_version: 2,
          request_id: randomUUID(),
          source: "cli",
          timezone,
          installation: { id: getInstallationId(), name: config.device_name ?? hostname() },
          collector: {
            name: "ccusage",
            version: collected.version,
            pricing_mode: collected.collector.pricing_mode,
          },
          entries: [],
        },
        requested_dates: requestedDates,
        ...(automaticWatermarkDate ? { watermark_date: automaticWatermarkDate } : {}),
        // Reuse the established automatic mode on disk so older CLIs can
        // preserve and replay a pending upgrade batch after a downgrade.
        range_mode: resolution.mode === "collector_upgrade" ? "incremental" : resolution.mode,
        migration_pending: isMigrationBatch,
        created_at: new Date().toISOString(),
      };
      advanceCompletedBatch(emptyBatch);
      if (resolution.mode === "collector_upgrade" || resolution.mode === "first_sync") {
        recordPushedCcusageVersion(emptyBatch.account_key, collected.version);
      }
      lease.acknowledgeQueuedDates(queuedDatesToConsume);
      console.log(hadUsage ? "Usage is up to date." : "No usage data found for this period.");
      return CLI_EXIT.OK;
    }

    const request = createRequest({
      config,
      timezone,
      collector: collected.collector,
      entries,
      migrationThrough: isMigrationBatch && !updatedConfig.usage_protocol_v2_migration_completed_at
        ? migrationThrough ?? until : undefined,
    });
    const explicitDates = lease.explicitDates.filter(date => requested.has(date));
    const batch: PendingUsageBatch = {
      account_key: accountKey,
      ...(Object.keys(settledHashes).length ? { settled_hashes: settledHashes } : {}),
      ...(explicitDates.length ? { explicit_dates: explicitDates } : {}),
      request,
      requested_dates: requestedDates,
      ...(automaticWatermarkDate ? { watermark_date: automaticWatermarkDate } : {}),
      range_mode: resolution.mode === "collector_upgrade" ? "incremental" : resolution.mode,
      migration_pending: isMigrationBatch,
      created_at: new Date().toISOString(),
    };
    // A smaller correction can only supersede saved usage after acceptance.
    // Never append an unsendable snapshot that cannot replace the prior one.
    if (oversized.size) {
      request.entries = request.entries.filter(entry => {
        const saved = oversized.get(entry.date);
        if (!saved) return true;
        const sendable = !exceedsUsageLimit({ ...request, entries: [entry] });
        return saved.every(previous => sendable
          ? coversUsage(entry, previous.request.entries[0]!, !isSupportedCcusageVersion(previous.request.collector.version))
          : canReplace(entry, previous, batch));
      });
      if (!request.entries.length) {
        reportOversized();
        return CLI_EXIT.PERMANENT;
      }
    }
    const parts = upsertPendingBatch(batch);
    const savedDates = new Set(request.entries.map(entry => entry.date));
    const savedQueuedDates = queuedDatesToConsume.filter(date => savedDates.has(date));
    if (savedQueuedDates.length) lease.acknowledgeQueuedDates(savedQueuedDates);
    pinMigration(batch);
    if (resolution.mode === "collector_upgrade" || resolution.mode === "first_sync") {
      // The batch is durable in the outbox now, so it retries without
      // recollecting. A date the server rejects for good would not change with
      // the same collector, so don't repeat the full window on every push.
      recordPushedCcusageVersion(batch.account_key, collected.version);
    }

    const syncSpinner = new Spinner("sync");
    syncSpinner.start();
    const submitStartedAt = performance.now();
    const submitted: SubmitBatchResult = {
      complete: true, exitCode: CLI_EXIT.OK, results: [], skippedDates: new Set(), retryCount: 0, identityConflict: false,
    };
    try {
      for (const part of parts) {
        if (exceedsUsageLimit(part.request)) {
          rememberOversized(part);
          continue;
        }
        const result = await submitBatch(config, part, waitForRateLimit, retireCovered);
        for (const date of result.skippedDates) submitted.skippedDates.add(date);
        if (!result.complete) {
          submitted.complete = false;
          submitted.exitCode = result.exitCode;
          submitted.identityConflict = result.identityConflict;
          submitted.failureMessage = result.failureMessage;
          break;
        }
        submitted.results.push(...result.results);
        submitted.retryCount += result.retryCount;
        finishPart(part, parts);
      }
      timings.submit_ms = elapsedMs(submitStartedAt);
    } finally {
      syncSpinner.stop();
    }
    if (!submitted.complete) return reportFailure(submitted);

    reportOversized();
    if (requestedDates.some(date => oversized.has(date))) return CLI_EXIT.PERMANENT;
    const unsavedDates = queuedDatesToConsume.filter(date => !savedDates.has(date));
    if (unsavedDates.length) lease.acknowledgeQueuedDates(unsavedDates);
    const synced = entries.filter((entry) => !submitted.skippedDates.has(entry.date));
    if (synced.length === 0) return CLI_EXIT.OK;
    recordSyncHealth(config, "success");
    const latest = submitted.results.reduce<DatedUsageResult | undefined>(
      (last, row) => !last || row.date > last.date ? row : last, undefined,
    );
    printSubmitSuccess(synced, submitted.results, latest);
    printProtectedUsage();
    const dashboard = nonInteractive
      ? { rendered: false, durationMs: 0 }
      : await renderDashboard(updatedConfig, latest?.post_url);
    timings.dashboard_ms = dashboard.durationMs;

    posthog.capture({
      distinctId: getDistinctId(updatedConfig),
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
          requestId: request.request_id,
          pricingMode: collected.collector.pricing_mode,
          ccusageVersion: collected.version,
          retryCount: submitted.retryCount,
          pricingRetryCount: collected.pricingRetryCount ?? 0,
        }),
      },
    });
    if (!nonInteractive && latest?.action === "created") noteTarget = latest;

  } finally {
    lease.release();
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
