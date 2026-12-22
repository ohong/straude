import { randomUUID } from "node:crypto";
import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  parseUsageSubmitV2,
  type UsageSubmitRequestV2,
} from "@straude/shared/usage-protocol";
import { partitionUsage } from "./usage-batches.js";
import { CONFIG_DIR } from "../config.js";
import { assertCalendarDate } from "./calendar.js";

const OUTBOX_VERSION = 1 as const;
const LOCK_STALE_AFTER_MS = 15 * 60_000;
const MAX_SYNC_OWNER_AGE_MS = 24 * 60 * 60_000;
const LOCK_POLL_MS = 250;
const QUEUE_LOCK_TIMEOUT_MS = 2_000;
const QUEUE_LOCK_STALE_MS = 30_000;
const OUTBOX_LOCK_TIMEOUT_MS = 2_000;
const OUTBOX_LOCK_STALE_MS = 30_000;

export type PendingRangeMode =
  | "explicit_date"
  | "explicit_days"
  | "incremental"
  | "first_sync"
  | "migration"
  | "collector_upgrade";

export interface PendingUsageBatch {
  account_key: string;
  request: UsageSubmitRequestV2;
  requested_dates: string[];
  settled_hashes?: Record<string, string>;
  explicit_dates?: string[];
  /** Last date proven contiguous for automatic-sync watermark advancement. */
  watermark_date?: string;
  after_date?: string;
  after_request_id?: string;
  range_mode: PendingRangeMode;
  migration_pending: boolean;
  created_at: string;
}

interface OutboxState {
  version: typeof OUTBOX_VERSION;
  batches: PendingUsageBatch[];
}

interface QueueState {
  version: typeof OUTBOX_VERSION;
  dates: Record<string, string>;
  explicit_dates?: string[];
}

interface LockState {
  token: string;
  pid: number;
  started_at: string;
  dates: string[];
}

export interface SyncStatePaths {
  outbox: string;
  lock: string;
  queue: string;
}

export interface SyncLease {
  queuedDates: string[];
  explicitDates: string[];
  acknowledgeQueuedDates: (dates: string[]) => void;
  release: () => void;
}

const DEFAULT_PATHS: SyncStatePaths = {
  outbox: join(CONFIG_DIR, "pending-sync.json"),
  lock: join(CONFIG_DIR, "sync.lock"),
  queue: join(CONFIG_DIR, "sync-queue.json"),
};

export class SyncStateCorruptError extends Error {
  readonly preservedPath: string;

  constructor(path: string, preservedPath: string) {
    super(`Straude state at ${path} is corrupt. It was preserved at ${preservedPath}.`);
    this.name = "SyncStateCorruptError";
    this.preservedPath = preservedPath;
  }
}

function ensureParent(path: string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
}

function atomicWriteJson(path: string, value: unknown): void {
  ensureParent(path);
  const temporary = `${path}.tmp-${process.pid}-${randomUUID()}`;
  let descriptor: number | undefined;
  try {
    descriptor = openSync(temporary, "wx", 0o600);
    writeFileSync(descriptor, `${JSON.stringify(value, null, 2)}\n`, "utf8");
    fsyncSync(descriptor);
    closeSync(descriptor);
    descriptor = undefined;
    chmodSync(temporary, 0o600);
    renameSync(temporary, path);
    chmodSync(path, 0o600);
    try {
      const directory = openSync(dirname(path), "r");
      try {
        fsyncSync(directory);
      } finally {
        closeSync(directory);
      }
    } catch {
      // Some platforms do not support fsync on directories.
    }
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
    if (existsSync(temporary)) unlinkSync(temporary);
  }
}

function preserveCorruptFile(path: string): never {
  const suffix = new Date().toISOString().replaceAll(/[:.]/g, "-");
  const preserved = `${path}.corrupt-${suffix}`;
  renameSync(path, preserved);
  throw new SyncStateCorruptError(path, preserved);
}

function parseOutbox(value: unknown): OutboxState | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.version !== OUTBOX_VERSION || !Array.isArray(record.batches)) return null;

  const batches: PendingUsageBatch[] = [];
  for (const candidate of record.batches) {
    if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) return null;
    const batch = candidate as Record<string, unknown>;
    if (batch.after_request_id && batch.deferred) {
      const deferred = batch.deferred as Record<string, unknown>;
      batch.watermark_date = deferred.watermark_date;
      batch.migration_pending = deferred.migration_pending;
    }
    if (typeof batch.account_key !== "string" || !/^[a-f0-9]{64}$/.test(batch.account_key)) return null;
    const parsedRequest = parseUsageSubmitV2(batch.request);
    if (!parsedRequest.ok) return null;
    if (
      !Array.isArray(batch.requested_dates)
      || batch.requested_dates.some((date) => typeof date !== "string")
      || new Set(batch.requested_dates).size !== batch.requested_dates.length
    ) {
      return null;
    }
    const requestedDates = batch.requested_dates as string[];
    const hashes = batch.settled_hashes;
    if (hashes !== undefined && (!hashes || typeof hashes !== "object" || Array.isArray(hashes)
      || Object.values(hashes).some(hash => typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash)))) return null;
    if (batch.explicit_dates !== undefined && (!Array.isArray(batch.explicit_dates)
      || batch.explicit_dates.some(date => !requestedDates.includes(date)))) return null;
    try {
      requestedDates.forEach((date) => assertCalendarDate(date));
      if (batch.after_date !== undefined) {
        if (typeof batch.after_date !== "string") return null;
        assertCalendarDate(batch.after_date);
      }
      if (batch.watermark_date !== undefined) {
        if (
          typeof batch.watermark_date !== "string"
          || !requestedDates.includes(assertCalendarDate(batch.watermark_date))
        ) {
          return null;
        }
      }
    } catch {
      return null;
    }
    if (
      batch.range_mode !== "explicit_date"
      && batch.range_mode !== "explicit_days"
      && batch.range_mode !== "incremental"
      && batch.range_mode !== "first_sync"
      && batch.range_mode !== "migration"
      && batch.range_mode !== "collector_upgrade"
    ) {
      return null;
    }
    if (typeof batch.migration_pending !== "boolean" || typeof batch.created_at !== "string") {
      return null;
    }
    batches.push({
      account_key: batch.account_key,
      request: parsedRequest.value,
      requested_dates: requestedDates,
      ...(hashes ? { settled_hashes: hashes as Record<string, string> } : {}),
      ...(batch.explicit_dates ? { explicit_dates: batch.explicit_dates } : {}),
      ...(typeof batch.after_request_id === "string" ? { after_request_id: batch.after_request_id } : {}),
      ...(typeof batch.after_date === "string" ? { after_date: batch.after_date } : {}),
      ...(typeof batch.watermark_date === "string"
        ? { watermark_date: batch.watermark_date }
        : {}),
      range_mode: batch.range_mode,
      migration_pending: batch.migration_pending,
      created_at: batch.created_at,
    });
  }
  return { version: OUTBOX_VERSION, batches };
}

// Older schedulers ignore dependencies. Expose progress only after the
// predecessor commits, even if an older reader rewrites the version-1 file.
function writeOutbox(path: string, batches: PendingUsageBatch[]): PendingUsageBatch[] {
  const validated = parseOutbox({ version: OUTBOX_VERSION, batches });
  if (!validated) throw new Error("Refusing to persist an invalid Straude outbox.");
  atomicWriteJson(path, {
    version: OUTBOX_VERSION,
    batches: validated.batches.map(batch => {
      if (!batch.after_request_id) return batch;
      const { watermark_date, migration_pending, ...rest } = batch;
      return { ...rest, migration_pending: false, deferred: { watermark_date, migration_pending } };
    }),
  });
  return validated.batches;
}

export function loadPendingBatches(
  paths: SyncStatePaths = DEFAULT_PATHS,
): PendingUsageBatch[] {
  if (!existsSync(paths.outbox)) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(paths.outbox, "utf8"));
  } catch {
    preserveCorruptFile(paths.outbox);
  }
  const outbox = parseOutbox(parsed);
  if (!outbox) preserveCorruptFile(paths.outbox);
  return outbox.batches;
}

/** Persist all parts in one rename before sending the first one. */
function splitPendingBatch(batch: PendingUsageBatch): PendingUsageBatch[] {
  // Subsequent parts get UUIDs even if the saved request used a shorter ID.
  const envelope = { ...batch.request, request_id: batch.request.request_id.padEnd(36) };
  const parts = partitionUsage(envelope);
  if (parts.length <= 1) return [batch];
  let after = batch.after_date;
  let predecessor = batch.after_request_id;
  return parts.map((entries, index) => {
    const last = index === parts.length - 1;
    const end = last ? batch.watermark_date : entries.at(-1)!.date;
    const watermark = end && batch.watermark_date && end <= batch.watermark_date ? end : undefined;
    const part = {
      ...batch,
      request: { ...batch.request, request_id: index ? randomUUID() : batch.request.request_id, entries },
      after_date: after,
      after_request_id: predecessor,
      watermark_date: watermark,
      migration_pending: last && batch.migration_pending,
    };
    predecessor = part.request.request_id;
    after = watermark ?? after;
    return part;
  });
}

export function upsertPendingBatch(
  batch: PendingUsageBatch,
  paths: SyncStatePaths = DEFAULT_PATHS,
): PendingUsageBatch[] {
  const parts = splitPendingBatch(batch);
  return withFileLock(
    `${paths.outbox}.lock`,
    OUTBOX_LOCK_TIMEOUT_MS,
    OUTBOX_LOCK_STALE_MS,
    "Another Straude process is updating the sync outbox. Retry shortly.",
    () => {
      const batches = loadPendingBatches(paths);
      const index = batches.findIndex(
        (candidate) => candidate.request.request_id === batch.request.request_id,
      );
      const start = index === -1 ? batches.length : index;
      batches.splice(start, 1, ...parts);
      return writeOutbox(paths.outbox, batches).slice(start, start + parts.length);
    },
  );
}

/** Replace an obsolete payload only after its complete recollection is durable. */
export function replacePendingBatch(
  previous: PendingUsageBatch,
  replacement: PendingUsageBatch,
  paths: SyncStatePaths = DEFAULT_PATHS,
): PendingUsageBatch[] {
  const parts = splitPendingBatch(replacement);
  if (previous.account_key !== replacement.account_key
    || previous.request.request_id === replacement.request.request_id) {
    throw new Error("Pending recollection must retain its account and use a new request ID.");
  }
  return withFileLock(
    `${paths.outbox}.lock`,
    OUTBOX_LOCK_TIMEOUT_MS,
    OUTBOX_LOCK_STALE_MS,
    "Another Straude process is updating the sync outbox. Retry shortly.",
    () => {
      const batches = loadPendingBatches(paths);
      const index = batches.findIndex((batch) => (
        batch.account_key === previous.account_key
        && batch.request.request_id === previous.request.request_id
      ));
      if (index === -1 || !isDeepStrictEqual(batches[index], previous)) {
        throw new Error("Pending usage changed during recollection. Retry without modifying the outbox.");
      }
      batches.splice(index, 1, ...parts);
      for (const next of batches) {
        if (next.after_request_id === previous.request.request_id) next.after_request_id = parts.at(-1)!.request.request_id;
      }
      return writeOutbox(paths.outbox, batches).slice(index, index + parts.length);
    },
  );
}

export function removePendingBatch(
  requestId: string,
  { paths = DEFAULT_PATHS, committed }: {
    paths?: SyncStatePaths;
    committed?: { watermark?: string; remaining: PendingUsageBatch[]; settledHashes?: Record<string, string> };
  } = {},
): void {
  function unlockNext(batches: PendingUsageBatch[]) {
    if (!committed) return;
    const next = batches.find(batch => batch.after_request_id === requestId);
    // A permanent rejection can shorten a retry's safe watermark.
    if (next && next.after_date === committed.watermark) {
      delete next.after_request_id;
      next.settled_hashes = committed.settledHashes;
    }
  }
  withFileLock(
    `${paths.outbox}.lock`,
    OUTBOX_LOCK_TIMEOUT_MS,
    OUTBOX_LOCK_STALE_MS,
    "Another Straude process is updating the sync outbox. Retry shortly.",
    () => {
      const batches = loadPendingBatches(paths)
        .filter((batch) => batch.request.request_id !== requestId);
      unlockNext(batches);
      writeOutbox(paths.outbox, batches);
    },
  );
  if (committed) unlockNext(committed.remaining);
}

function parseQueue(path: string): QueueState {
  if (!existsSync(path)) return { version: OUTBOX_VERSION, dates: {} };
  try {
    const queue: QueueState = JSON.parse(readFileSync(path, "utf8"));
    if (queue?.version !== OUTBOX_VERSION || !queue.dates
      || typeof queue.dates !== "object" || Array.isArray(queue.dates)) return preserveCorruptFile(path);
    for (const [date, generation] of Object.entries(queue.dates)) {
      assertCalendarDate(date);
      if (typeof generation !== "string") return preserveCorruptFile(path);
    }
    if (queue.explicit_dates !== undefined && (!Array.isArray(queue.explicit_dates)
      || queue.explicit_dates.some(date => !Object.hasOwn(queue.dates, date)))) return preserveCorruptFile(path);
    return queue;
  } catch (error) {
    if (error instanceof SyncStateCorruptError) throw error;
    return preserveCorruptFile(path);
  }
}

function waitSynchronously(milliseconds: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

function withFileLock<T>(
  lockPath: string,
  timeoutMs: number,
  staleMs: number,
  timeoutMessage: string,
  operation: () => T,
): T {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    const owned = tryCreateLock([], lockPath);
    if (owned) {
      try {
        return operation();
      } finally {
        releaseLock(owned.token, lockPath);
      }
    }
    if (reclaimAbandonedLock(lockPath, staleMs)) continue;
    if (Date.now() >= deadline) throw new Error(timeoutMessage);
    waitSynchronously(10);
  }
}

function withQueueLock<T>(paths: SyncStatePaths, operation: () => T): T {
  return withFileLock(
    `${paths.queue}.lock`,
    QUEUE_LOCK_TIMEOUT_MS,
    QUEUE_LOCK_STALE_MS,
    "Another Straude process is updating the sync queue. Retry shortly.",
    operation,
  );
}

// Pinned 0.4.1 schedulers can still enqueue work for the next account to sync.
function queueSnapshot(base: SyncStatePaths, paths: SyncStatePaths): QueueState {
  return withQueueLock(paths, () => {
    const queue = parseQueue(paths.queue);
    if (!existsSync(base.queue)) return queue;
    return withQueueLock(base, () => {
      let dates: string[];
      try {
        const legacy = JSON.parse(readFileSync(base.queue, "utf8"));
        if (legacy?.version !== OUTBOX_VERSION || !Array.isArray(legacy.dates)) return queue;
        dates = legacy.dates;
        for (const date of dates) {
          if (typeof date !== "string") return queue;
          assertCalendarDate(date);
        }
      } catch {
        return queue;
      }
      if (dates.length) {
        for (const date of dates) queue.dates[date] = randomUUID();
        atomicWriteJson(paths.queue, queue);
        atomicWriteJson(base.queue, { version: OUTBOX_VERSION, dates: [] });
      }
      return queue;
    });
  });
}

function enqueueDates(dates: string[], paths: SyncStatePaths, explicit = false): void {
  withQueueLock(paths, () => {
    const queue = parseQueue(paths.queue);
    for (const date of dates) queue.dates[date] = randomUUID();
    if (explicit) queue.explicit_dates = [...new Set([...queue.explicit_dates ?? [], ...dates])];
    atomicWriteJson(paths.queue, queue);
  });
}

function acknowledgeQueuedDates(dates: string[], snapshot: QueueState, paths: SyncStatePaths): void {
  withQueueLock(paths, () => {
    const queue = parseQueue(paths.queue);
    for (const date of dates) {
      if (queue.dates[date] === snapshot.dates[date]) delete queue.dates[date];
    }
    queue.explicit_dates = queue.explicit_dates?.filter(date => queue.dates[date]);
    atomicWriteJson(paths.queue, queue);
  });
}

function processIsAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function readLock(path: string): LockState | null {
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
    const record = value as Record<string, unknown>;
    if (
      typeof record.token !== "string"
      || typeof record.pid !== "number"
      || typeof record.started_at !== "string"
      || !Array.isArray(record.dates)
      || record.dates.some((date) => typeof date !== "string")
    ) {
      return null;
    }
    return {
      token: record.token,
      pid: record.pid,
      started_at: record.started_at,
      dates: record.dates as string[],
    };
  } catch {
    return null;
  }
}

function reclaimAbandonedLock(path: string, staleMs: number, maxOwnerAgeMs = staleMs): boolean {
  function active(mtime: number): boolean {
    const owner = readLock(path);
    if (!owner) return Date.now() - mtime < staleMs;
    // A PID may belong to an unrelated process after a reboot.
    const started = Date.parse(owner.started_at);
    if (Date.now() - (Number.isFinite(started) ? started : mtime) >= maxOwnerAgeMs) return false;
    return processIsAlive(owner.pid);
  }
  const observed = statSync(path, { throwIfNoEntry: false });
  if (!observed) return true;
  if (active(observed.mtimeMs)) return false;

  return withFileLock(`${path}.reclaim`, QUEUE_LOCK_TIMEOUT_MS, QUEUE_LOCK_STALE_MS,
    "Another process is recovering the sync lock. Retry shortly.", () => {
      const current = statSync(path, { throwIfNoEntry: false });
      if (!current || current.ino !== observed.ino || current.dev !== observed.dev) return true;
      if (active(current.mtimeMs)) return false;
      unlinkSync(path);
      return true;
    });
}

function tryCreateLock(
  dates: string[],
  path: string,
): { token: string } | null {
  ensureParent(path);
  const token = randomUUID();
  const state: LockState = {
    token,
    pid: process.pid,
    started_at: new Date().toISOString(),
    dates,
  };
  const temporary = `${path}.${token}`;
  try {
    writeFileSync(temporary, JSON.stringify(state), { flag: "wx", mode: 0o600 });
    linkSync(temporary, path);
    return { token };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    return null;
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
  }
}

function releaseLock(token: string, path: string): void {
  const lock = existsSync(path) ? readLock(path) : null;
  if (lock?.token === token) unlinkSync(path);
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function acquireSyncLease(options: {
  accountKey: string;
  dates: string[];
  interactive: boolean;
  explicit?: boolean;
  waitMs?: number;
  paths?: SyncStatePaths;
  sleep?: (milliseconds: number) => Promise<void>;
}): Promise<SyncLease | null> {
  const base = options.paths ?? DEFAULT_PATHS;
  const paths = { ...base, queue: `${base.queue}.${options.accountKey}` };
  const requestedDates = [...new Set(options.dates)].sort();
  requestedDates.forEach((date) => assertCalendarDate(date));
  const deadline = Date.now() + (options.waitMs ?? 30_000);
  const wait = options.sleep ?? delay;
  let queued = false;

  while (true) {
    const created = tryCreateLock(requestedDates, paths.lock);
    if (created) {
      try {
        const snapshot = queueSnapshot(base, paths);
        return {
          explicitDates: snapshot.explicit_dates ?? [],
          queuedDates: Object.keys(snapshot.dates).sort(),
          acknowledgeQueuedDates: (dates) => acknowledgeQueuedDates(dates, snapshot, paths),
          release: () => releaseLock(created.token, paths.lock),
        };
      } catch (error) {
        releaseLock(created.token, paths.lock);
        throw error;
      }
    }

    if (reclaimAbandonedLock(paths.lock, LOCK_STALE_AFTER_MS, MAX_SYNC_OWNER_AGE_MS)) continue;

    if (!queued && requestedDates.length) {
      enqueueDates(requestedDates, paths, options.explicit);
      queued = true;
    }
    if (!options.interactive) return null;
    if (Date.now() >= deadline) return null;
    await wait(Math.min(LOCK_POLL_MS, Math.max(1, deadline - Date.now())));
  }
}

export function syncStatePathsForDirectory(directory: string): SyncStatePaths {
  return {
    outbox: join(directory, "pending-sync.json"),
    lock: join(directory, "sync.lock"),
    queue: join(directory, "sync-queue.json"),
  };
}

export function getStateFileMode(path: string): number {
  return statSync(path).mode & 0o777;
}
