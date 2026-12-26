import { getServiceClient } from "@/lib/supabase/service";

import { fromMicrodollars, toMicrodollars } from "@/lib/usage-view";
import type { RadarScores } from "@/lib/radar";

/**
 * Percentile rank (0–100) for a value within a sorted-ascending array.
 * Uses binary search (lower bound) in O(log n) to count elements strictly < value.
 */
function percentileRank(sortedValues: number[], value: number, total: number): number {
  if (total === 0) return 0;
  let lo = 0;
  let hi = sortedValues.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sortedValues[mid]! < value) lo = mid + 1;
    else hi = mid;
  }
  return Math.min(100, Math.max(0, Math.round((lo / total) * 100)));
}

// ---------------------------------------------------------------------------
// Simple in-memory cache for the expensive global distributions.
// Pre-computes per-user metrics and sorted arrays once per 5-minute window so
// cached profile views score in O(log U) with zero per-request array sorts.
// ---------------------------------------------------------------------------
type UserMetrics = {
  output: number;
  intensity: number;
  consistency: number;
  toolkit: number;
  community: number;
};

type CachedDistributions = {
  userMetrics: Map<string, UserMetrics>;
  sortedOutput: number[];
  sortedIntensity: number[];
  sortedConsistency: number[];
  sortedToolkit: number[];
  sortedCommunity: number[];
  followerCounts: Map<string, number>;
  kudosCounts: Map<string, number>;
  crewCounts: Map<string, number>;
};

let _cache: { data: CachedDistributions; ts: number } | null = null;
let _inFlight: Promise<CachedDistributions> | null = null;
const CACHE_TTL_MS = 5 * 60 * 1000;
const PAGE_SIZE = 1_000;

async function scanById<Row extends { id: string }>(
  controller: AbortController,
  table: string,
  readPage: (lastId: string | undefined) => {
    abortSignal(signal: AbortSignal): PromiseLike<{
      data: Row[] | null;
      error: { message: string } | null;
    }>;
  },
  consume: (row: Row) => void,
) {
  let lastId: string | undefined;
  const { signal } = controller;
  try {
    while (!signal.aborted) {
      const { data, error } = await readPage(lastId).abortSignal(signal);
      if (signal.aborted) return;
      if (error) throw new Error(`Unable to scan ${table} for radar: ${error.message}`);
      if (!data?.length) return;

      for (const row of data) consume(row);
      lastId = data.at(-1)!.id;
    }
  } catch (error) {
    if (signal.aborted) return;
    controller.abort();
    throw error;
  }
}

async function loadDistributions(): Promise<CachedDistributions> {
  const db = getServiceClient();
  const userStats = new Map<
    string,
    { totalOutput: number; totalCostMicro: number; rowCount: number; models: Set<string> }
  >();
  const userCreatedAtMs = new Map<string, number>();
  const followerCounts = new Map<string, number>();
  const crewCounts = new Map<string, number>();
  const postOwnerMap = new Map<string, string>();
  const kudosCounts = new Map<string, number>();

  const controller = new AbortController();
  const results = await Promise.allSettled([
    scanById(controller, "daily_usage", (lastId) => {
      const query = db.from("daily_usage").select("id, user_id, output_tokens, cost_usd, model_breakdown")
        .order("id", { ascending: true }).limit(PAGE_SIZE);
      return lastId ? query.gt("id", lastId) : query;
    }, (row) => {
      let stats = userStats.get(row.user_id);
      if (!stats) {
        stats = { totalOutput: 0, totalCostMicro: 0, rowCount: 0, models: new Set() };
        userStats.set(row.user_id, stats);
      }
      stats.totalOutput += Number(row.output_tokens) || 0;
      stats.totalCostMicro += toMicrodollars(row.cost_usd);
      stats.rowCount += 1;

      if (Array.isArray(row.model_breakdown)) {
        for (const entry of row.model_breakdown) {
          if (entry && typeof entry === "object" && typeof entry.model === "string" && entry.model) {
            stats.models.add(entry.model);
          }
        }
      }
    }),
    scanById(controller, "users", (lastId) => {
      const query = db.from("users").select("id, created_at, referred_by")
        .order("id", { ascending: true }).limit(PAGE_SIZE);
      return lastId ? query.gt("id", lastId) : query;
    }, (user) => {
      const createdAtMs = Date.parse(user.created_at);
      if (Number.isFinite(createdAtMs)) {
        userCreatedAtMs.set(user.id, createdAtMs);
      }
      if (user.referred_by) {
        crewCounts.set(user.referred_by, (crewCounts.get(user.referred_by) ?? 0) + 1);
      }
    }),
    scanById(controller, "follows", (lastId) => {
      const query = db.from("follows").select("id, following_id")
        .order("id", { ascending: true }).limit(PAGE_SIZE);
      return lastId ? query.gt("id", lastId) : query;
    }, (follow) => {
      followerCounts.set(follow.following_id, (followerCounts.get(follow.following_id) ?? 0) + 1);
    }),
    scanById(controller, "posts", (lastId) => {
      const query = db.from("posts").select("id, user_id")
        .order("id", { ascending: true }).limit(PAGE_SIZE);
      return lastId ? query.gt("id", lastId) : query;
    }, (post) => {
      postOwnerMap.set(post.id, post.user_id);
    }).then(() => scanById(controller, "kudos", (lastId) => {
      const query = db.from("kudos").select("id, post_id")
        .order("id", { ascending: true }).limit(PAGE_SIZE);
      return lastId ? query.gt("id", lastId) : query;
    }, (kudos) => {
      const ownerId = postOwnerMap.get(kudos.post_id);
      if (ownerId) {
        kudosCounts.set(ownerId, (kudosCounts.get(ownerId) ?? 0) + 1);
      }
    })),
  ]);
  const failure = results.find((result) => result.status === "rejected");
  if (failure) throw failure.reason;

  const now = Date.now();
  const userMetrics = new Map<string, UserMetrics>();
  const sortedOutput: number[] = [];
  const sortedIntensity: number[] = [];
  const sortedConsistency: number[] = [];
  const sortedToolkit: number[] = [];
  const sortedCommunity: number[] = [];

  for (const [uid, stats] of userStats) {
    const output = stats.totalOutput;
    const intensity = stats.rowCount > 0 ? fromMicrodollars(stats.totalCostMicro) / stats.rowCount : 0;

    let consistency = 0;
    const createdAtMs = userCreatedAtMs.get(uid);
    if (createdAtMs !== undefined && stats.rowCount > 0) {
      const daysSinceCreation = Math.max(1, Math.floor((now - createdAtMs) / 86_400_000));
      consistency = Math.min(100, (stats.rowCount / daysSinceCreation) * 100);
    }

    const toolkit = stats.models.size;
    const community =
      (followerCounts.get(uid) ?? 0) + (kudosCounts.get(uid) ?? 0) + (crewCounts.get(uid) ?? 0);

    userMetrics.set(uid, { output, intensity, consistency, toolkit, community });
    sortedOutput.push(output);
    sortedIntensity.push(intensity);
    sortedConsistency.push(consistency);
    sortedToolkit.push(toolkit);
    sortedCommunity.push(community);
  }

  sortedOutput.sort((a, b) => a - b);
  sortedIntensity.sort((a, b) => a - b);
  sortedConsistency.sort((a, b) => a - b);
  sortedToolkit.sort((a, b) => a - b);
  sortedCommunity.sort((a, b) => a - b);

  return {
    userMetrics,
    sortedOutput,
    sortedIntensity,
    sortedConsistency,
    sortedToolkit,
    sortedCommunity,
    followerCounts,
    kudosCounts,
    crewCounts,
  };
}

async function getDistributions(): Promise<CachedDistributions> {
  if (_cache && Date.now() - _cache.ts < CACHE_TTL_MS) {
    return _cache.data;
  }

  _inFlight ??= loadDistributions()
    .then((data) => {
      _cache = { data, ts: Date.now() };
      return data;
    })
    .finally(() => {
      _inFlight = null;
    });
  return _inFlight;
}

/**
 * Compute radar scores for a given user. Uses a cached global distribution
 * so only the first call in a 5-minute window hits the database, and cached
 * lookups run in O(log U) via binary search over pre-sorted arrays.
 */
export async function computeLiveRadarScores(userId: string): Promise<RadarScores> {
  const dist = await getDistributions();
  const {
    userMetrics,
    sortedOutput,
    sortedIntensity,
    sortedConsistency,
    sortedToolkit,
    sortedCommunity,
    followerCounts,
    kudosCounts,
    crewCounts,
  } = dist;

  const existing = userMetrics.get(userId);
  const total = existing ? sortedOutput.length : sortedOutput.length + 1;
  const target: UserMetrics = existing ?? {
    output: 0,
    intensity: 0,
    consistency: 0,
    toolkit: 0,
    community:
      (followerCounts.get(userId) ?? 0)
      + (kudosCounts.get(userId) ?? 0)
      + (crewCounts.get(userId) ?? 0),
  };

  return {
    output: percentileRank(sortedOutput, target.output, total),
    intensity: percentileRank(sortedIntensity, target.intensity, total),
    consistency: percentileRank(sortedConsistency, target.consistency, total),
    toolkit: percentileRank(sortedToolkit, target.toolkit, total),
    community: percentileRank(sortedCommunity, target.community, total),
  };
}
