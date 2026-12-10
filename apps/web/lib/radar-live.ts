import { getServiceClient } from "@/lib/supabase/service";

import { fromMicrodollars, toMicrodollars } from "@/lib/usage-view";
import type { RadarScores } from "@/lib/radar";

/**
 * Percentile rank (0–100) for a value within a sorted-ascending array.
 */
function percentileRank(sortedValues: number[], value: number, total: number): number {
  if (total === 0) return 0;
  let rank = 0;
  for (const v of sortedValues) {
    if (v < value) rank++;
    else break;
  }
  return Math.min(100, Math.max(0, Math.round((rank / total) * 100)));
}

// ---------------------------------------------------------------------------
// Simple in-memory cache for the expensive global distributions.
// The distributions change slowly (new usage rows trickle in) so a short TTL
// is fine — it avoids re-scanning every table on every profile view.
// ---------------------------------------------------------------------------
type CachedDistributions = {
  userStats: Map<string, { totalOutput: number; totalCostMicro: number; rowCount: number; models: Set<string> }>;
  followerCounts: Map<string, number>;
  kudosCounts: Map<string, number>;
  crewCounts: Map<string, number>;
  usersMap: Map<string, { created_at: string }>;
  allUserIds: Set<string>;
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
  const userStats: CachedDistributions["userStats"] = new Map();
  const usersMap: CachedDistributions["usersMap"] = new Map();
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
      usersMap.set(user.id, { created_at: user.created_at });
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

  return { userStats, followerCounts, kudosCounts, crewCounts, usersMap, allUserIds: new Set(userStats.keys()) };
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
 * so only the first call in a 5-minute window hits the database.
 */
export async function computeLiveRadarScores(userId: string): Promise<RadarScores> {
  const dist = await getDistributions();
  const { userStats, followerCounts, kudosCounts, crewCounts, usersMap, allUserIds } = dist;

  // Ensure the target user is in the set
  const ids = new Set(allUserIds);
  ids.add(userId);

  const now = Date.now();

  const outputValues: number[] = [];
  const intensityValues: number[] = [];
  const consistencyValues: number[] = [];
  const toolkitValues: number[] = [];
  const communityValues: number[] = [];

  let targetOutput = 0;
  let targetIntensity = 0;
  let targetConsistency = 0;
  let targetToolkit = 0;
  let targetCommunity = 0;

  for (const uid of ids) {
    const stats = userStats.get(uid);
    const userCreatedAt = usersMap.get(uid)?.created_at;

    const output = stats?.totalOutput ?? 0;
    outputValues.push(output);

    const intensity = stats && stats.rowCount > 0 ? fromMicrodollars(stats.totalCostMicro) / stats.rowCount : 0;
    intensityValues.push(intensity);

    let consistency = 0;
    if (userCreatedAt && stats && stats.rowCount > 0) {
      const daysSinceCreation = Math.max(1, Math.floor((now - new Date(userCreatedAt).getTime()) / 86_400_000));
      consistency = Math.min(100, (stats.rowCount / daysSinceCreation) * 100);
    }
    consistencyValues.push(consistency);

    const toolkit = stats?.models.size ?? 0;
    toolkitValues.push(toolkit);

    const community =
      (followerCounts.get(uid) ?? 0) + (kudosCounts.get(uid) ?? 0) + (crewCounts.get(uid) ?? 0);
    communityValues.push(community);

    if (uid === userId) {
      targetOutput = output;
      targetIntensity = intensity;
      targetConsistency = consistency;
      targetToolkit = toolkit;
      targetCommunity = community;
    }
  }

  outputValues.sort((a, b) => a - b);
  intensityValues.sort((a, b) => a - b);
  consistencyValues.sort((a, b) => a - b);
  toolkitValues.sort((a, b) => a - b);
  communityValues.sort((a, b) => a - b);

  const total = ids.size;

  return {
    output: percentileRank(outputValues, targetOutput, total),
    intensity: percentileRank(intensityValues, targetIntensity, total),
    consistency: percentileRank(consistencyValues, targetConsistency, total),
    toolkit: percentileRank(toolkitValues, targetToolkit, total),
    community: percentileRank(communityValues, targetCommunity, total),
  };
}
