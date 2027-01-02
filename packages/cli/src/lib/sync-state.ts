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
import {
  parseUsageSubmitV2,
  type UsageSubmitRequestV2,
} from "@straude/shared/usage-protocol";
import { CONFIG_DIR } from "../config.js";
import { assertCalendarDate } from "./calendar.js";

const LOCK_STALE_AFTER_MS = 15 * 60_000;
const MAX_SYNC_OWNER_AGE_MS = 24 * 60 * 60_000;
const LOCK_POLL_MS = 250;
const RECLAIM_LOCK_TIMEOUT_MS = 2_000;
const RECLAIM_LOCK_STALE_MS = 30_000;

/** CLI 0.5.0 and earlier saved uploads and queued dates here. This version only drains them. */
export interface SavedUpload {
  account_key: string;
  request: UsageSubmitRequestV2;
}

// Installed schedulers can still run an older CLI, so the lock keeps its shape.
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

const DEFAULT_PATHS = syncStatePathsForDirectory(CONFIG_DIR);

export function syncStatePathsForDirectory(directory: string): SyncStatePaths {
  return {
    outbox: join(directory, "pending-sync.json"),
    lock: join(directory, "sync.lock"),
    queue: join(directory, "sync-queue.json"),
  };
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

function isSavedUpload(value: unknown): value is SavedUpload {
  return typeof value === "object" && value !== null
    && "account_key" in value && typeof value.account_key === "string"
    && "request" in value && parseUsageSubmitV2(value.request).ok;
}

/** Call under the sync lease. */
export function loadSavedUploads(paths: SyncStatePaths = DEFAULT_PATHS): SavedUpload[] {
  if (!existsSync(paths.outbox)) return [];
  try {
    const { batches } = JSON.parse(readFileSync(paths.outbox, "utf8")) as { batches?: unknown };
    if (Array.isArray(batches) && batches.every(isSavedUpload)) return batches;
  } catch {
    // Preserved below.
  }
  const preserved = `${paths.outbox}.corrupt-${new Date().toISOString().replaceAll(/[:.]/g, "-")}`;
  renameSync(paths.outbox, preserved);
  console.error(`Saved uploads from an earlier version were unreadable. Kept them at ${preserved}.`);
  return [];
}

/** Call under the sync lease, and remove each date only once it no longer needs its saved copy. */
export function removeSavedDates(
  saved: SavedUpload,
  dates: ReadonlySet<string>,
  paths: SyncStatePaths = DEFAULT_PATHS,
): void {
  const batches = loadSavedUploads(paths).flatMap((batch) => {
    if (batch.account_key !== saved.account_key || batch.request.request_id !== saved.request.request_id) return [batch];
    const entries = batch.request.entries.filter((entry) => !dates.has(entry.date));
    return entries.length ? [{ ...batch, request: { ...batch.request, entries } }] : [];
  });
  if (batches.length) atomicWriteJson(paths.outbox, { version: 1, batches });
  else if (existsSync(paths.outbox)) unlinkSync(paths.outbox);
}

function queueFiles(accountKey: string, paths: SyncStatePaths): string[] {
  return [`${paths.queue}.${accountKey}`, paths.queue];
}

/** Dates an earlier CLI was asked to sync while another sync was running. */
export function loadQueuedDates(accountKey: string, paths: SyncStatePaths = DEFAULT_PATHS): string[] {
  const dates = new Set<string>();
  for (const path of queueFiles(accountKey, paths)) {
    if (!existsSync(path)) continue;
    try {
      const queue = (JSON.parse(readFileSync(path, "utf8")) as { dates?: unknown }).dates;
      const saved: unknown[] = Array.isArray(queue) ? queue : Object.keys(queue ?? {});
      for (const date of saved) dates.add(assertCalendarDate(String(date)));
    } catch {
      // The regular scan covers recent dates even when this file is unreadable.
    }
  }
  return [...dates];
}

export function clearQueuedDates(accountKey: string, paths: SyncStatePaths = DEFAULT_PATHS): void {
  for (const path of queueFiles(accountKey, paths)) {
    if (existsSync(path)) unlinkSync(path);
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
    const owned = tryCreateLock(lockPath);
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

  return withFileLock(`${path}.reclaim`, RECLAIM_LOCK_TIMEOUT_MS, RECLAIM_LOCK_STALE_MS,
    "Another process is recovering the sync lock. Retry shortly.", () => {
      const current = statSync(path, { throwIfNoEntry: false });
      if (!current || current.ino !== observed.ino || current.dev !== observed.dev) return true;
      if (active(current.mtimeMs)) return false;
      unlinkSync(path);
      return true;
    });
}

function tryCreateLock(path: string): { token: string } | null {
  ensureParent(path);
  const token = randomUUID();
  const state: LockState = {
    token,
    pid: process.pid,
    started_at: new Date().toISOString(),
    dates: [],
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

/** Returns a release function, or null while another sync holds the lock. */
export async function acquireSyncLease(options: {
  interactive: boolean;
  paths?: SyncStatePaths;
}): Promise<(() => void) | null> {
  const { lock } = options.paths ?? DEFAULT_PATHS;
  const deadline = Date.now() + 30_000;
  while (true) {
    const created = tryCreateLock(lock);
    if (created) return () => releaseLock(created.token, lock);
    if (reclaimAbandonedLock(lock, LOCK_STALE_AFTER_MS, MAX_SYNC_OWNER_AGE_MS)) continue;
    if (!options.interactive || Date.now() >= deadline) return null;
    await delay(LOCK_POLL_MS);
  }
}
