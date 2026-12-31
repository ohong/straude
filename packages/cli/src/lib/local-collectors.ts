import { execFile as execFileCb } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import type { CcusageAgentEntry } from "./ccusage.js";

export type LocalCollectorAgent = "opencode" | "antigravity" | "gemini";

export interface DetectedSource {
  agent: string;
  label: string;
  detected: boolean;
}

export interface LocalCollectionResult {
  byDate: Map<string, CcusageAgentEntry[]>;
  warnings: string[];
}

export interface LocalCollectOptions {
  sinceDate: string;
  untilDate: string;
  timezone: string;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
}

interface ModelPricePerMillion {
  input: number;
  output: number;
  cacheRead: number;
  cacheCreation: number;
}

interface TokenBucket {
  inputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  costUSD: number;
}

interface SqliteRow {
  id: unknown;
  time_created: unknown;
  data_time_created?: unknown;
  model_nested_id?: unknown;
  model_id?: unknown;
  cost?: unknown;
  tok_input?: unknown;
  tok_output?: unknown;
  tok_reasoning?: unknown;
  tok_cache_read?: unknown;
  tok_cache_write?: unknown;
  data?: unknown;
}

interface NodeSqliteStatement {
  all(...params: unknown[]): unknown[];
}

interface NodeSqliteDatabase {
  prepare(sql: string): NodeSqliteStatement;
  close(): void;
}

type NodeSqliteCtor = new (
  location: string,
  options?: { readOnly?: boolean },
) => NodeSqliteDatabase;

const MAX_MODEL_LENGTH = 255;
const MAX_SQLITE_BUFFER = 20 * 1024 * 1024;
const SQLITE_TIMEOUT_MS = 10_000;
const DATE_BUFFER_MS = 36 * 60 * 60 * 1000;

// Standard text rates in USD per 1M tokens. Use the short-context tier and
// shortest cache retention. Zero means no separate published token charge.
const CONSERVATIVE_MODEL_PRICING: Record<string, ModelPricePerMillion> = {
  // https://ai.google.dev/gemini-api/docs/pricing
  // https://cloud.google.com/model-garden/pricing
  "gemini-2.0-flash": { input: 0.1, output: 0.4, cacheRead: 0.025, cacheCreation: 0 },
  "gemini-2.0-flash-exp": { input: 0.1, output: 0.4, cacheRead: 0.025, cacheCreation: 0 },
  "gemini-2.0-flash-lite": { input: 0.075, output: 0.3, cacheRead: 0.01875, cacheCreation: 0 },
  "gemini-2.5-flash": { input: 0.3, output: 2.5, cacheRead: 0.03, cacheCreation: 0 },
  "gemini-2.5-flash-preview": { input: 0.3, output: 2.5, cacheRead: 0.03, cacheCreation: 0 },
  "gemini-2.5-flash-lite": { input: 0.1, output: 0.4, cacheRead: 0.01, cacheCreation: 0 },
  "gemini-2.5-flash-lite-preview": { input: 0.1, output: 0.4, cacheRead: 0.01, cacheCreation: 0 },
  "gemini-2.5-pro": { input: 1.25, output: 10.0, cacheRead: 0.125, cacheCreation: 0 },
  "gemini-2.5-pro-exp": { input: 1.25, output: 10.0, cacheRead: 0.125, cacheCreation: 0 },
  "gemini-2.5-pro-preview": { input: 1.25, output: 10.0, cacheRead: 0.125, cacheCreation: 0 },
  "gemini-3-flash": { input: 0.5, output: 3.0, cacheRead: 0.05, cacheCreation: 0 },
  "gemini-3-flash-preview": { input: 0.5, output: 3.0, cacheRead: 0.05, cacheCreation: 0 },
  "gemini-3-pro": { input: 2.0, output: 12.0, cacheRead: 0.2, cacheCreation: 0 },
  "gemini-3-pro-preview": { input: 2.0, output: 12.0, cacheRead: 0.2, cacheCreation: 0 },
  "gemini-3.1-pro-preview": { input: 2.0, output: 12.0, cacheRead: 0.2, cacheCreation: 0 },
  "gemini-3.1-flash-lite": { input: 0.25, output: 1.5, cacheRead: 0.025, cacheCreation: 0 },
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5, cacheRead: 0.03, cacheCreation: 0 },
  "gemini-3.5-flash": { input: 1.5, output: 9, cacheRead: 0.15, cacheCreation: 0 },
  "gemini-3.6-flash": { input: 0.75, output: 3.75, cacheRead: 0.075, cacheCreation: 0 },
  "gemini-3.8-flash": { input: 0.75, output: 3.75, cacheRead: 0.075, cacheCreation: 0 },
  "gemini-4-argon": { input: 4, output: 20, cacheRead: 0.2, cacheCreation: 0 },
  "gemini-4-carbon": { input: 4, output: 20, cacheRead: 0.2, cacheCreation: 0 },
  "gemini-4-neon": { input: 3, output: 15, cacheRead: 0.15, cacheCreation: 0 },
  "gemini-4-hydrogen": { input: 1.5, output: 7.5, cacheRead: 0.075, cacheCreation: 0 },
  "gemini-helium": { input: 1.5, output: 7.5, cacheRead: 0.075, cacheCreation: 0 },
  // https://platform.claude.com/docs/en/about-claude/pricing (5-minute writes)
  "claude-3-5-haiku": { input: 0.8, output: 4.0, cacheRead: 0.08, cacheCreation: 1.0 },
  "claude-3-5-sonnet": { input: 3.0, output: 15.0, cacheRead: 0.3, cacheCreation: 3.75 },
  "claude-3-7-sonnet": { input: 3.0, output: 15.0, cacheRead: 0.3, cacheCreation: 3.75 },
  "claude-sonnet-4": { input: 3.0, output: 15.0, cacheRead: 0.3, cacheCreation: 3.75 },
  "claude-sonnet-4-5": { input: 3.0, output: 15.0, cacheRead: 0.3, cacheCreation: 3.75 },
  "claude-sonnet-4-6": { input: 3.0, output: 15.0, cacheRead: 0.3, cacheCreation: 3.75 },
  "claude-haiku-4-5": { input: 1.0, output: 5.0, cacheRead: 0.1, cacheCreation: 1.25 },
  "claude-opus-4": { input: 15.0, output: 75.0, cacheRead: 1.5, cacheCreation: 18.75 },
  "claude-opus-4-1": { input: 15.0, output: 75.0, cacheRead: 1.5, cacheCreation: 18.75 },
  "claude-opus-4-5": { input: 5.0, output: 25.0, cacheRead: 0.5, cacheCreation: 6.25 },
  "claude-opus-4-6": { input: 5.0, output: 25.0, cacheRead: 0.5, cacheCreation: 6.25 },
  "claude-opus-4-7": { input: 5, output: 25, cacheRead: 0.5, cacheCreation: 6.25 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5, cacheCreation: 6.25 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5, cacheCreation: 6.25 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheCreation: 5 },
  "claude-opus-5-6": { input: 4, output: 20, cacheRead: 0.2, cacheCreation: 5 },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2, cacheCreation: 2.5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheCreation: 2.5 },
  "claude-sonnet-5-6": { input: 2, output: 10, cacheRead: 0.1, cacheCreation: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheCreation: 0.125 },
  "claude-fable-5": { input: 10, output: 50, cacheRead: 1, cacheCreation: 12.5 },
  "claude-mythos-5": { input: 10, output: 50, cacheRead: 1, cacheCreation: 12.5 },
  "claude-fable-5-1": { input: 10, output: 50, cacheRead: 0.25, cacheCreation: 12.5 },
  "claude-mythos-5-1": { input: 10, output: 50, cacheRead: 0.25, cacheCreation: 12.5 },
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2, cacheCreation: 10 },
  "claude-mythos-5-2": { input: 8, output: 40, cacheRead: 0.2, cacheCreation: 10 },
  // https://developers.openai.com/api/docs/pricing.md (30-minute writes)
  "gpt-5.3-codex": { input: 1.75, output: 14, cacheRead: 0.175, cacheCreation: 0 },
  "gpt-5.4": { input: 2.5, output: 15, cacheRead: 0.25, cacheCreation: 0 },
  "gpt-5.4-mini": { input: 0.75, output: 4.5, cacheRead: 0.075, cacheCreation: 0 },
  "gpt-5.4-nano": { input: 0.2, output: 1.25, cacheRead: 0.02, cacheCreation: 0 },
  "gpt-5.4-pro": { input: 30, output: 180, cacheRead: 0, cacheCreation: 0 },
  "gpt-5.5": { input: 5, output: 30, cacheRead: 0.5, cacheCreation: 0 },
  "gpt-5.5-pro": { input: 30, output: 180, cacheRead: 0, cacheCreation: 0 },
  "gpt-5.6-sol": { input: 5, output: 30, cacheRead: 0.5, cacheCreation: 6.25 },
  "gpt-5.6-terra": { input: 2, output: 12, cacheRead: 0.2, cacheCreation: 2.5 },
  "gpt-5.6-luna": { input: 0.2, output: 1.2, cacheRead: 0.02, cacheCreation: 0.25 },
  "gpt-6-astra": { input: 10, output: 50, cacheRead: 1, cacheCreation: 12.5 },
  "gpt-6-sol": { input: 2, output: 10, cacheRead: 0.2, cacheCreation: 2.5 },
  "gpt-6-luna": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheCreation: 0.125 },
  "gpt-6.1-sol": { input: 2, output: 10, cacheRead: 0.1, cacheCreation: 2.5 },
  "gpt-6.1-terra": { input: 1, output: 5, cacheRead: 0.05, cacheCreation: 1.25 },
  "gpt-6.2-astra": { input: 8, output: 40, cacheRead: 0.4, cacheCreation: 10 },
  "gpt-6.2-sol": { input: 2, output: 10, cacheRead: 0.1, cacheCreation: 2.5 },
  "gpt-6.3-astra": { input: 8, output: 40, cacheRead: 0.4, cacheCreation: 10 },
  // https://fireworks.ai/pricing and the retired Turbo router's last published
  // price at https://asozal.com/vendor-pricing/fireworks-ai/
  "accounts/fireworks/models/kimi-k3p1-pro": { input: 2, output: 10, cacheRead: 0.2, cacheCreation: 0 },
  "accounts/fireworks/routers/kimi-k2p5-turbo": { input: 0.99, output: 4.94, cacheRead: 0.16, cacheCreation: 0 },
  // https://api-docs.deepseek.com/quick_start/pricing/ (off-peak)
  "deepseek-v4.1-flash-1214": { input: 0.15, output: 0.6, cacheRead: 0.003, cacheCreation: 0 },
  // https://docs.mistral.ai/inference/pricing
  "mistral-5-flash": { input: 0.21, output: 0.6, cacheRead: 0.025, cacheCreation: 0 },
  // https://docs.z.ai/guides/overview/pricing
  "glm-5.4": { input: 1.4, output: 4.4, cacheRead: 0.26, cacheCreation: 0 },
};

const MODEL_ALIASES: Record<string, string> = {
  "gemini-4-hydrogen-tiered": "gemini-4-hydrogen",
  "gemini-3.1-pro-preview-customtools": "gemini-3.1-pro-preview",
  "gpt-5.6": "gpt-5.6-sol",
  "zai-glm-5-4": "glm-5.4",
  "mistral-5-0-flash": "mistral-5-flash",
  "deepseek-flash": "deepseek-v4.1-flash-1214",
  "deepseek-v4.1-flash": "deepseek-v4.1-flash-1214",
};

const SOURCE_LABELS: Record<string, string> = {
  claude: "Claude Code",
  codex: "Codex",
  antigravity: "Antigravity",
  gemini: "Gemini CLI",
  opencode: "OpenCode",
};

function resolveHomeDir(env: NodeJS.ProcessEnv, homeDir?: string): string {
  if (homeDir) return homeDir;
  return env.HOME || env.USERPROFILE || homedir();
}

function normalizeCalendarDate(value: string): string {
  const trimmed = value.trim();
  if (/^\d{8}$/.test(trimmed)) {
    return `${trimmed.slice(0, 4)}-${trimmed.slice(4, 6)}-${trimmed.slice(6, 8)}`;
  }
  return trimmed;
}

function parseDateBoundsMs(sinceDate: string, untilDate: string): { minMs: number; maxMs: number } {
  const start = Date.parse(`${sinceDate}T00:00:00.000Z`);
  const end = Date.parse(`${untilDate}T23:59:59.999Z`);
  return {
    minMs: Number.isFinite(start) ? start - DATE_BUFFER_MS : 0,
    maxMs: Number.isFinite(end) ? end + DATE_BUFFER_MS : Number.MAX_SAFE_INTEGER,
  };
}

function createDateFormatter(timezone: string): (timestampMs: number) => string | null {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return (timestampMs: number): string | null => {
    if (!Number.isFinite(timestampMs)) return null;
    try {
      const parts = formatter.formatToParts(new Date(timestampMs));
      let year = "";
      let month = "";
      let day = "";
      for (const part of parts) {
        if (part.type === "year") year = part.value;
        else if (part.type === "month") month = part.value;
        else if (part.type === "day") day = part.value;
      }
      if (!year || !month || !day) return null;
      return `${year}-${month}-${day}`;
    } catch {
      return null;
    }
  };
}

function parseTimestampMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    if (value > 1e11) return value;
    if (value > 1e8) return value * 1000;
    return null;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function nonNegInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.trunc(value);
}

function nonNegFloat(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return value;
}

function normalizeModelId(value: unknown): string {
  if (typeof value !== "string") return "unknown";
  const trimmed = value.trim();
  if (trimmed.length === 0) return "unknown";
  return trimmed.length <= MAX_MODEL_LENGTH ? trimmed : trimmed.slice(0, MAX_MODEL_LENGTH);
}

function lookupConservativePrice(model: string, timestampMs: number): ModelPricePerMillion | undefined {
  const id = model.trim().toLowerCase()
    .replace(/^(?:google|anthropic|openai|vertex_ai|deepseek-ai|deepseek|mistralai|mistral|zai|z-ai|fireworks)\//, "")
    .replace(/^models\//, "")
    .replace(/-(?:xhigh|high|medium|low|max)$/, "")
    .replace(/-(?:\d{8}|(?:\d{4}-)?\d{2}-\d{2})$/, "")
    .replace(/^(claude-\w+-\d+)\.(\d+)$/, "$1-$2");
  if (!id || /[-/:]free$/.test(id)) return undefined;
  const key = MODEL_ALIASES[id] ?? id;
  const price = CONSERVATIVE_MODEL_PRICING[key];
  if (!price) return undefined;

  // Apply Google's published changes by request date, even on a later backfill.
  if ((key === "gemini-3.6-flash" || key === "gemini-3.8-flash") && timestampMs >= Date.UTC(2027, 0, 1)) {
    return { input: 1.5, output: 7.5, cacheRead: 0.15, cacheCreation: 0 };
  }
  if ((key.startsWith("gemini-4-") || key === "gemini-helium") && timestampMs >= Date.UTC(2027, 0, 12)) {
    return { ...price, cacheCreation: price.input * 1.25 };
  }
  return price;
}

export function estimateLocalModelCostUsd(
  model: string,
  tokens: {
    inputTokens: number;
    outputTokens: number;
    reasoningOutputTokens: number;
    cacheCreationTokens: number;
    cacheReadTokens: number;
  },
  timestampMs = Date.now(),
): number {
  const rates = lookupConservativePrice(model, timestampMs);
  if (!rates) return 0;
  const cost = (
    tokens.inputTokens * rates.input
    + (tokens.outputTokens + tokens.reasoningOutputTokens) * rates.output
    + tokens.cacheReadTokens * rates.cacheRead
    + tokens.cacheCreationTokens * rates.cacheCreation
  ) / 1_000_000;
  return Number.isFinite(cost) && cost > 0 ? cost : 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function addBucket(
  buckets: Map<string, Map<string, TokenBucket>>,
  date: string,
  model: string,
  delta: TokenBucket,
): void {
  const total = delta.inputTokens
    + delta.outputTokens
    + delta.reasoningOutputTokens
    + delta.cacheCreationTokens
    + delta.cacheReadTokens;
  if (total <= 0) return;

  let byModel = buckets.get(date);
  if (!byModel) {
    byModel = new Map();
    buckets.set(date, byModel);
  }
  const existing = byModel.get(model);
  if (!existing) {
    byModel.set(model, { ...delta });
    return;
  }
  existing.inputTokens += delta.inputTokens;
  existing.outputTokens += delta.outputTokens;
  existing.reasoningOutputTokens += delta.reasoningOutputTokens;
  existing.cacheCreationTokens += delta.cacheCreationTokens;
  existing.cacheReadTokens += delta.cacheReadTokens;
  existing.costUSD += delta.costUSD;
}

function bucketsToAgentByDate(
  agent: LocalCollectorAgent,
  buckets: Map<string, Map<string, TokenBucket>>,
): Map<string, CcusageAgentEntry> {
  const result = new Map<string, CcusageAgentEntry>();
  for (const [date, byModel] of buckets.entries()) {
    const modelBreakdown = [...byModel.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([model, bucket]) => {
        const totalTokens = bucket.inputTokens
          + bucket.outputTokens
          + bucket.reasoningOutputTokens
          + bucket.cacheCreationTokens
          + bucket.cacheReadTokens;
        return {
          model,
          inputTokens: bucket.inputTokens,
          outputTokens: bucket.outputTokens,
          reasoningOutputTokens: bucket.reasoningOutputTokens,
          cacheCreationTokens: bucket.cacheCreationTokens,
          cacheReadTokens: bucket.cacheReadTokens,
          totalTokens,
          cost_usd: bucket.costUSD,
        };
      })
      .filter((entry) => entry.totalTokens > 0);
    if (modelBreakdown.length === 0) continue;

    let inputTokens = 0;
    let outputTokens = 0;
    let reasoningOutputTokens = 0;
    let cacheCreationTokens = 0;
    let cacheReadTokens = 0;
    let totalTokens = 0;
    let costUSD = 0;
    for (const model of modelBreakdown) {
      inputTokens += model.inputTokens;
      outputTokens += model.outputTokens;
      reasoningOutputTokens += model.reasoningOutputTokens;
      cacheCreationTokens += model.cacheCreationTokens;
      cacheReadTokens += model.cacheReadTokens;
      totalTokens += model.totalTokens;
      costUSD += model.cost_usd;
    }

    result.set(date, {
      agent,
      models: modelBreakdown.map((entry) => entry.model),
      inputTokens,
      outputTokens,
      reasoningOutputTokens,
      cacheCreationTokens,
      cacheReadTokens,
      totalTokens,
      costUSD,
      modelBreakdown,
    });
  }
  return result;
}

function safeReaddir(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function safeStat(filePath: string) {
  try {
    return statSync(filePath);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Read-only SQLite query helper (node:sqlite primary, sqlite3 CLI fallback)
// ---------------------------------------------------------------------------

let cachedNodeSqlite: NodeSqliteCtor | null | undefined;

async function getNodeSqliteCtor(): Promise<NodeSqliteCtor | null> {
  if (cachedNodeSqlite !== undefined) return cachedNodeSqlite;
  try {
    const sqliteModule = "node:sqlite";
    const mod = await import(sqliteModule) as { DatabaseSync?: NodeSqliteCtor };
    cachedNodeSqlite = typeof mod.DatabaseSync === "function" ? mod.DatabaseSync : null;
  } catch {
    cachedNodeSqlite = null;
  }
  return cachedNodeSqlite;
}

function execSqliteCliJson(dbPath: string, sql: string): Promise<Record<string, unknown>[]> {
  const sqliteBinary = "sqlite3";
  return new Promise((resolve, reject) => {
    execFileCb(
      sqliteBinary,
      ["-readonly", "-json", dbPath, sql],
      {
        encoding: "utf8",
        timeout: SQLITE_TIMEOUT_MS,
        maxBuffer: MAX_SQLITE_BUFFER,
        shell: false,
      },
      (err, stdout) => {
        if (err) {
          reject(err);
          return;
        }
        const trimmed = stdout.trim();
        if (!trimmed) {
          resolve([]);
          return;
        }
        try {
          const parsed = JSON.parse(trimmed);
          resolve(Array.isArray(parsed) ? parsed as Record<string, unknown>[] : []);
        } catch (parseErr) {
          reject(parseErr);
        }
      },
    );
  });
}

async function queryOpenCodeDbReadOnly(
  dbPath: string,
  minMs: number,
  maxMs: number,
): Promise<SqliteRow[]> {
  const safeMin = Math.trunc(minMs);
  const safeMax = Math.trunc(maxMs);
  const candidateTables = ["session_message", "message"] as const;

  const DatabaseSync = await getNodeSqliteCtor();
  if (DatabaseSync) {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const tableRows = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name?: unknown }>;
      const tables = new Set(
        tableRows
          .map((row) => row.name)
          .filter((name): name is string => typeof name === "string"),
      );

      const results: SqliteRow[] = [];
      for (const table of candidateTables) {
        if (!tables.has(table)) continue;
        try {
          const rows = db.prepare(`
            SELECT
              id,
              time_created,
              json_extract(data, '$.time.created') AS data_time_created,
              json_extract(data, '$.model.id') AS model_nested_id,
              json_extract(data, '$.modelID') AS model_id,
              json_extract(data, '$.cost') AS cost,
              json_extract(data, '$.tokens.input') AS tok_input,
              json_extract(data, '$.tokens.output') AS tok_output,
              json_extract(data, '$.tokens.reasoning') AS tok_reasoning,
              json_extract(data, '$.tokens.cache.read') AS tok_cache_read,
              json_extract(data, '$.tokens.cache.write') AS tok_cache_write
            FROM ${table}
            WHERE time_created >= ? AND time_created <= ?
              AND json_extract(data, '$.tokens') IS NOT NULL
          `).all(safeMin, safeMax) as SqliteRow[];
          results.push(...rows);
        } catch {
          // Fallback if SQLite lacks json_extract
          const rows = db.prepare(
            `SELECT id, time_created, data FROM ${table} WHERE time_created >= ? AND time_created <= ?`,
          ).all(safeMin, safeMax) as SqliteRow[];
          results.push(...rows);
        }
      }
      return results;
    } finally {
      db.close();
    }
  }

  // Node 20.x fallback via read-only sqlite3 CLI
  const tableRows = await execSqliteCliJson(
    dbPath,
    "SELECT name FROM sqlite_master WHERE type = 'table';",
  );
  const tables = new Set(
    tableRows
      .map((row) => row.name)
      .filter((name): name is string => typeof name === "string"),
  );
  const results: SqliteRow[] = [];
  for (const table of candidateTables) {
    if (!tables.has(table)) continue;
    try {
      const rows = await execSqliteCliJson(
        dbPath,
        `SELECT
          id,
          time_created,
          json_extract(data, '$.time.created') AS data_time_created,
          json_extract(data, '$.model.id') AS model_nested_id,
          json_extract(data, '$.modelID') AS model_id,
          json_extract(data, '$.cost') AS cost,
          json_extract(data, '$.tokens.input') AS tok_input,
          json_extract(data, '$.tokens.output') AS tok_output,
          json_extract(data, '$.tokens.reasoning') AS tok_reasoning,
          json_extract(data, '$.tokens.cache.read') AS tok_cache_read,
          json_extract(data, '$.tokens.cache.write') AS tok_cache_write
        FROM ${table}
        WHERE time_created >= ${safeMin} AND time_created <= ${safeMax}
          AND json_extract(data, '$.tokens') IS NOT NULL;`,
      );
      results.push(...(rows as unknown as SqliteRow[]));
    } catch {
      const rows = await execSqliteCliJson(
        dbPath,
        `SELECT id, time_created, data FROM ${table} WHERE time_created >= ${safeMin} AND time_created <= ${safeMax};`,
      );
      results.push(...(rows as unknown as SqliteRow[]));
    }
  }
  return results;
}

// ---------------------------------------------------------------------------
// Collector 1: OpenCode (~/.local/share/opencode/)
// ---------------------------------------------------------------------------

function resolveOpenCodeRoots(env: NodeJS.ProcessEnv, home: string): string[] {
  if (env.OPENCODE_DATA_DIR && env.OPENCODE_DATA_DIR.trim().length > 0) {
    return [env.OPENCODE_DATA_DIR.trim()];
  }
  const xdg = env.XDG_DATA_HOME && env.XDG_DATA_HOME.trim().length > 0
    ? env.XDG_DATA_HOME.trim()
    : join(home, ".local", "share");
  return [join(xdg, "opencode")];
}

function collectOpenCodeLegacyJsonFiles(root: string, minMs: number): string[] {
  const storageRoot = join(root, "storage", "message");
  const files: string[] = [];
  for (const sessionEntry of safeReaddir(storageRoot)) {
    const sessionPath = join(storageRoot, sessionEntry);
    const st = safeStat(sessionPath);
    if (!st) continue;
    if (st.isFile() && sessionEntry.endsWith(".json")) {
      if (st.mtimeMs >= minMs) files.push(sessionPath);
      continue;
    }
    if (!st.isDirectory()) continue;
    for (const file of safeReaddir(sessionPath)) {
      if (!file.endsWith(".json")) continue;
      const filePath = join(sessionPath, file);
      const fst = safeStat(filePath);
      if (fst && fst.isFile() && fst.mtimeMs >= minMs) {
        files.push(filePath);
      }
    }
  }
  return files;
}

export async function collectOpenCodeUsage(
  options: LocalCollectOptions,
): Promise<Map<string, CcusageAgentEntry>> {
  const env = options.env ?? process.env;
  const home = resolveHomeDir(env, options.homeDir);
  const sinceDate = normalizeCalendarDate(options.sinceDate);
  const untilDate = normalizeCalendarDate(options.untilDate);
  const { minMs, maxMs } = parseDateBoundsMs(sinceDate, untilDate);
  const toLocalDate = createDateFormatter(options.timezone);

  const roots = resolveOpenCodeRoots(env, home);
  const buckets = new Map<string, Map<string, TokenBucket>>();
  const seenIds = new Set<string>();

  const recordUsage = (entry: {
    id?: string;
    timestampMs: number | null;
    model: string;
    inputTokens: number;
    outputTokens: number;
    reasoningOutputTokens: number;
    cacheCreationTokens: number;
    cacheReadTokens: number;
    recordedCost: number | null;
  }) => {
    if (entry.id) {
      if (seenIds.has(entry.id)) return;
      seenIds.add(entry.id);
    }
    if (entry.timestampMs === null) return;
    const date = toLocalDate(entry.timestampMs);
    if (!date || date < sinceDate || date > untilDate) return;

    const total = entry.inputTokens
      + entry.outputTokens
      + entry.reasoningOutputTokens
      + entry.cacheCreationTokens
      + entry.cacheReadTokens;
    if (total <= 0) return;

    // Trust OpenCode's recorded cost when present (> 0). If cost is absent
    // (null), fall back to conservative pricing; if OpenCode explicitly
    // recorded 0 (e.g. free tier or uncatalogued router), keep 0.
    const costUSD = entry.recordedCost !== null
      ? entry.recordedCost
      : estimateLocalModelCostUsd(entry.model, entry, entry.timestampMs);

    addBucket(buckets, date, entry.model, {
      inputTokens: entry.inputTokens,
      outputTokens: entry.outputTokens,
      reasoningOutputTokens: entry.reasoningOutputTokens,
      cacheCreationTokens: entry.cacheCreationTokens,
      cacheReadTokens: entry.cacheReadTokens,
      costUSD,
    });
  };

  for (const root of roots) {
    const dbPath = join(root, "opencode.db");
    if (existsSync(dbPath)) {
      const rows = await queryOpenCodeDbReadOnly(dbPath, minMs, maxMs);
      for (const row of rows) {
        const id = typeof row.id === "string" && row.id.length > 0 ? row.id : undefined;
        if (typeof row.data === "string") {
          let parsed: unknown;
          try {
            parsed = JSON.parse(row.data);
          } catch {
            continue;
          }
          if (!isRecord(parsed) || !isRecord(parsed.tokens)) continue;
          const tokens = parsed.tokens;
          const cache = isRecord(tokens.cache) ? tokens.cache : undefined;
          const time = isRecord(parsed.time) ? parsed.time : undefined;
          const nestedModel = isRecord(parsed.model) ? parsed.model.id : undefined;
          recordUsage({
            id,
            timestampMs: parseTimestampMs(time?.created ?? row.time_created),
            model: normalizeModelId(nestedModel ?? parsed.modelID),
            inputTokens: nonNegInt(tokens.input),
            outputTokens: nonNegInt(tokens.output),
            reasoningOutputTokens: nonNegInt(tokens.reasoning),
            cacheCreationTokens: nonNegInt(cache?.write),
            cacheReadTokens: nonNegInt(cache?.read),
            recordedCost: nonNegFloat(parsed.cost),
          });
        } else {
          recordUsage({
            id,
            timestampMs: parseTimestampMs(row.data_time_created ?? row.time_created),
            model: normalizeModelId(row.model_nested_id ?? row.model_id),
            inputTokens: nonNegInt(row.tok_input),
            outputTokens: nonNegInt(row.tok_output),
            reasoningOutputTokens: nonNegInt(row.tok_reasoning),
            cacheCreationTokens: nonNegInt(row.tok_cache_write),
            cacheReadTokens: nonNegInt(row.tok_cache_read),
            recordedCost: nonNegFloat(row.cost),
          });
        }
      }
    }

    // Also support legacy pre-SQLite OpenCode message JSON files
    for (const filePath of collectOpenCodeLegacyJsonFiles(root, minMs)) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(readFileSync(filePath, "utf8"));
      } catch {
        continue;
      }
      if (!isRecord(parsed) || !isRecord(parsed.tokens)) continue;
      const tokens = parsed.tokens;
      const cache = isRecord(tokens.cache) ? tokens.cache : undefined;
      const time = isRecord(parsed.time) ? parsed.time : undefined;
      const nestedModel = isRecord(parsed.model) ? parsed.model.id : undefined;
      const id = typeof parsed.id === "string" && parsed.id.length > 0
        ? parsed.id
        : basename(filePath, ".json");
      recordUsage({
        id,
        timestampMs: parseTimestampMs(time?.created ?? parsed.time_created),
        model: normalizeModelId(nestedModel ?? parsed.modelID),
        inputTokens: nonNegInt(tokens.input),
        outputTokens: nonNegInt(tokens.output),
        reasoningOutputTokens: nonNegInt(tokens.reasoning),
        cacheCreationTokens: nonNegInt(cache?.write),
        cacheReadTokens: nonNegInt(cache?.read),
        recordedCost: nonNegFloat(parsed.cost),
      });
    }
  }

  return bucketsToAgentByDate("opencode", buckets);
}

// ---------------------------------------------------------------------------
// Collector 2: Antigravity (~/.gemini/antigravity/brain/* & T3 ACP brain/*)
// ---------------------------------------------------------------------------

function resolveAntigravityRoots(env: NodeJS.ProcessEnv, home: string): string[] {
  if (env.ANTIGRAVITY_DATA_DIRS && env.ANTIGRAVITY_DATA_DIRS.trim().length > 0) {
    return env.ANTIGRAVITY_DATA_DIRS.split(delimiter)
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
  }
  if (env.ANTIGRAVITY_DATA_DIR && env.ANTIGRAVITY_DATA_DIR.trim().length > 0) {
    return [env.ANTIGRAVITY_DATA_DIR.trim()];
  }
  return [
    join(home, ".gemini", "antigravity", "brain"),
    join(home, ".t3", "userdata", "providers", "antigravity"),
  ];
}

function collectTranscriptsFromBrainDir(brainDir: string, minMs: number, out: string[]): void {
  for (const convId of safeReaddir(brainDir)) {
    const transcript = join(brainDir, convId, ".system_generated", "logs", "transcript.jsonl");
    const st = safeStat(transcript);
    if (st && st.isFile() && st.mtimeMs >= minMs) {
      out.push(transcript);
    }
  }
}

function findAntigravityTranscripts(roots: string[], minMs: number): string[] {
  const transcripts: string[] = [];
  const seenPaths = new Set<string>();
  const push = (filePath: string) => {
    if (!seenPaths.has(filePath)) {
      seenPaths.add(filePath);
      transcripts.push(filePath);
    }
  };

  for (const root of roots) {
    const st = safeStat(root);
    if (!st || !st.isDirectory()) continue;

    // 1. Direct conversation folder (<root>/.system_generated/logs/transcript.jsonl)
    const direct = join(root, ".system_generated", "logs", "transcript.jsonl");
    const directSt = safeStat(direct);
    if (directSt && directSt.isFile() && directSt.mtimeMs >= minMs) {
      push(direct);
    }

    // 2. Root is a brain directory (<root>/<conv>/.system_generated/logs/transcript.jsonl)
    const foundDirectBrain: string[] = [];
    collectTranscriptsFromBrainDir(root, minMs, foundDirectBrain);
    for (const item of foundDirectBrain) push(item);

    // 3. Root is ~/.gemini/antigravity (<root>/brain/<conv>/...)
    const nestedBrain = join(root, "brain");
    if (existsSync(nestedBrain)) {
      const foundNested: string[] = [];
      collectTranscriptsFromBrainDir(nestedBrain, minMs, foundNested);
      for (const item of foundNested) push(item);
    }

    // 4. Root is ~/.t3/userdata/providers/antigravity (<root>/<hash>/antigravity-acp/brain/<conv>/...)
    for (const child of safeReaddir(root)) {
      const acpBrain = join(root, child, "antigravity-acp", "brain");
      if (!existsSync(acpBrain)) continue;
      const foundAcp: string[] = [];
      collectTranscriptsFromBrainDir(acpBrain, minMs, foundAcp);
      for (const item of foundAcp) push(item);
    }
  }
  return transcripts;
}

export function collectAntigravityUsage(
  options: LocalCollectOptions,
): Map<string, CcusageAgentEntry> {
  const env = options.env ?? process.env;
  const home = resolveHomeDir(env, options.homeDir);
  const sinceDate = normalizeCalendarDate(options.sinceDate);
  const untilDate = normalizeCalendarDate(options.untilDate);
  const { minMs } = parseDateBoundsMs(sinceDate, untilDate);
  const toLocalDate = createDateFormatter(options.timezone);

  const roots = resolveAntigravityRoots(env, home);
  const transcripts = findAntigravityTranscripts(roots, minMs);
  const buckets = new Map<string, Map<string, TokenBucket>>();
  const seenSteps = new Set<string>();

  for (const transcriptPath of transcripts) {
    // Path shape: .../<conversationId>/.system_generated/logs/transcript.jsonl
    const conversationId = basename(dirname(dirname(dirname(transcriptPath))));
    let content: string;
    try {
      content = readFileSync(transcriptPath, "utf8");
    } catch {
      continue;
    }

    for (const line of content.split("\n")) {
      // Fast pre-filter: skip USER_INPUT / GENERIC lines without JSON.parse
      if (!line.includes("PLANNER_RESPONSE")) continue;
      let record: unknown;
      try {
        record = JSON.parse(line);
      } catch {
        continue;
      }
      if (!isRecord(record) || record.type !== "PLANNER_RESPONSE") continue;

      if (typeof record.step_index === "number" && Number.isSafeInteger(record.step_index)) {
        const key = `${conversationId}:${record.step_index}`;
        if (seenSteps.has(key)) continue;
        seenSteps.add(key);
      }

      const timestampMs = parseTimestampMs(record.created_at ?? record.timestamp);
      if (timestampMs === null) continue;
      const date = toLocalDate(timestampMs);
      if (!date || date < sinceDate || date > untilDate) continue;

      // In Antigravity transcripts, input_tokens is non-cached input and
      // cache_read_tokens is cached input (disjoint buckets).
      const inputTokens = nonNegInt(record.input_tokens);
      const outputTokens = nonNegInt(record.output_tokens);
      const cacheReadTokens = nonNegInt(record.cache_read_tokens);
      const cacheCreationTokens = nonNegInt(record.cache_creation_tokens);
      const reasoningOutputTokens = nonNegInt(
        record.reasoning_output_tokens ?? record.thinking_tokens ?? record.thought_tokens,
      );
      const totalTokens = inputTokens
        + outputTokens
        + reasoningOutputTokens
        + cacheCreationTokens
        + cacheReadTokens;
      if (totalTokens <= 0) continue;

      const model = normalizeModelId(record.model);
      const costUSD = estimateLocalModelCostUsd(model, {
        inputTokens,
        outputTokens,
        reasoningOutputTokens,
        cacheCreationTokens,
        cacheReadTokens,
      }, timestampMs);

      addBucket(buckets, date, model, {
        inputTokens,
        outputTokens,
        reasoningOutputTokens,
        cacheCreationTokens,
        cacheReadTokens,
        costUSD,
      });
    }
  }

  return bucketsToAgentByDate("antigravity", buckets);
}

// ---------------------------------------------------------------------------
// Collector 3: Gemini CLI (~/.gemini/tmp/*/chats/*.{json,jsonl})
// ---------------------------------------------------------------------------

function resolveGeminiRoots(env: NodeJS.ProcessEnv, home: string): string[] {
  if (env.GEMINI_DATA_DIR && env.GEMINI_DATA_DIR.trim().length > 0) {
    return [env.GEMINI_DATA_DIR.trim()];
  }
  return [join(home, ".gemini", "tmp")];
}

function findGeminiChatFiles(roots: string[], minMs: number): string[] {
  const files: string[] = [];
  const seen = new Set<string>();
  const scanChatsDir = (chatsDir: string) => {
    for (const file of safeReaddir(chatsDir)) {
      if (!file.endsWith(".json") && !file.endsWith(".jsonl")) continue;
      const fullPath = join(chatsDir, file);
      if (seen.has(fullPath)) continue;
      const st = safeStat(fullPath);
      if (st && st.isFile() && st.mtimeMs >= minMs) {
        seen.add(fullPath);
        files.push(fullPath);
      }
    }
  };

  for (const root of roots) {
    const st = safeStat(root);
    if (!st || !st.isDirectory()) continue;

    // 1. Direct <root>/chats/*.{json,jsonl} (e.g. GEMINI_DATA_DIR fixture layout)
    scanChatsDir(join(root, "chats"));

    // 2. Standard <root>/<project>/chats/*.{json,jsonl} (~/.gemini/tmp/*/chats/)
    for (const entry of safeReaddir(root)) {
      if (entry === "chats") continue;
      const candidate = join(root, entry, "chats");
      if (existsSync(candidate)) scanChatsDir(candidate);
    }
  }
  return files;
}

export function collectGeminiCliUsage(
  options: LocalCollectOptions,
): Map<string, CcusageAgentEntry> {
  const env = options.env ?? process.env;
  const home = resolveHomeDir(env, options.homeDir);
  const sinceDate = normalizeCalendarDate(options.sinceDate);
  const untilDate = normalizeCalendarDate(options.untilDate);
  const { minMs } = parseDateBoundsMs(sinceDate, untilDate);
  const toLocalDate = createDateFormatter(options.timezone);

  const roots = resolveGeminiRoots(env, home);
  const files = findGeminiChatFiles(roots, minMs);
  const buckets = new Map<string, Map<string, TokenBucket>>();
  const seenMessages = new Set<string>();

  const processMessage = (sessionId: string, record: unknown) => {
    if (!isRecord(record) || !isRecord(record.tokens)) return;
    if (typeof record.id === "string" && record.id.length > 0) {
      const key = `${sessionId}:${record.id}`;
      if (seenMessages.has(key)) return;
      seenMessages.add(key);
    }

    const timestampMs = parseTimestampMs(
      record.timestamp ?? record.created_at ?? record.time,
    );
    if (timestampMs === null) return;
    const date = toLocalDate(timestampMs);
    if (!date || date < sinceDate || date > untilDate) return;

    const tokens = record.tokens;
    const rawInput = nonNegInt(tokens.input);
    const cached = nonNegInt(tokens.cached);
    const output = nonNegInt(tokens.output);
    const thoughts = nonNegInt(tokens.thoughts);
    const tool = nonNegInt(tokens.tool);
    const reportedTotal = nonNegInt(tokens.total);

    // Gemini CLI includes cached input inside `tokens.input` (so
    // input + output + thoughts + tool === total). Disambiguate using total
    // when available so cached tokens are never double-counted.
    const separateCached = reportedTotal > 0
      && rawInput + cached + output + thoughts + tool === reportedTotal;
    const cacheReadTokens = cached;
    const inputTokens = separateCached ? rawInput : Math.max(0, rawInput - cached);
    const outputTokens = output + tool;
    const reasoningOutputTokens = thoughts;
    const cacheCreationTokens = 0;

    const totalTokens = inputTokens
      + outputTokens
      + reasoningOutputTokens
      + cacheCreationTokens
      + cacheReadTokens;
    if (totalTokens <= 0) return;

    const model = normalizeModelId(record.model);
    const costUSD = estimateLocalModelCostUsd(model, {
      inputTokens,
      outputTokens,
      reasoningOutputTokens,
      cacheCreationTokens,
      cacheReadTokens,
    }, timestampMs);

    addBucket(buckets, date, model, {
      inputTokens,
      outputTokens,
      reasoningOutputTokens,
      cacheCreationTokens,
      cacheReadTokens,
      costUSD,
    });
  };

  for (const filePath of files) {
    let raw: string;
    try {
      raw = readFileSync(filePath, "utf8");
    } catch {
      continue;
    }

    if (filePath.endsWith(".jsonl")) {
      const sessionId = basename(filePath, ".jsonl");
      for (const line of raw.split("\n")) {
        if (!line.trim() || !line.includes("tokens")) continue;
        try {
          processMessage(sessionId, JSON.parse(line));
        } catch {
          // Ignore malformed lines
        }
      }
      continue;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!isRecord(parsed)) continue;
    const sessionId = typeof parsed.sessionId === "string" && parsed.sessionId.length > 0
      ? parsed.sessionId
      : basename(filePath, ".json");
    const messages = Array.isArray(parsed.messages)
      ? parsed.messages
      : Array.isArray(parsed.history)
      ? parsed.history
      : [];
    for (const message of messages) {
      processMessage(sessionId, message);
    }
  }

  return bucketsToAgentByDate("gemini", buckets);
}

// ---------------------------------------------------------------------------
// Unified local collection + fast source detection
// ---------------------------------------------------------------------------

export async function collectLocalUsageAsync(
  options: LocalCollectOptions,
): Promise<LocalCollectionResult> {
  const byDate = new Map<string, CcusageAgentEntry[]>();
  const warnings: string[] = [];

  const append = (agentMap: Map<string, CcusageAgentEntry>) => {
    for (const [date, entry] of agentMap.entries()) {
      const existing = byDate.get(date);
      if (existing) existing.push(entry);
      else byDate.set(date, [entry]);
    }
  };

  // Isolate each local collector so a missing/corrupt store never blocks others
  // or Claude/Codex accounting.
  const [openCodeRes] = await Promise.all([
    collectOpenCodeUsage(options).catch((error: unknown) => {
      warnings.push(`opencode: ${error instanceof Error ? error.message : String(error)}`);
      return new Map<string, CcusageAgentEntry>();
    }),
  ]);
  append(openCodeRes);

  try {
    append(collectAntigravityUsage(options));
  } catch (error) {
    warnings.push(`antigravity: ${error instanceof Error ? error.message : String(error)}`);
  }

  try {
    append(collectGeminiCliUsage(options));
  } catch (error) {
    warnings.push(`gemini: ${error instanceof Error ? error.message : String(error)}`);
  }

  return { byDate, warnings };
}

function hasAnyEntry(dir: string): boolean {
  return safeReaddir(dir).length > 0;
}

function hasAnyAntigravityTranscript(roots: string[]): boolean {
  const hasInBrain = (brainDir: string): boolean => {
    for (const convId of safeReaddir(brainDir)) {
      const transcript = join(brainDir, convId, ".system_generated", "logs", "transcript.jsonl");
      if (existsSync(transcript)) return true;
    }
    return false;
  };
  for (const root of roots) {
    if (!existsSync(root)) continue;
    if (existsSync(join(root, ".system_generated", "logs", "transcript.jsonl"))) return true;
    if (hasInBrain(root)) return true;
    if (hasInBrain(join(root, "brain"))) return true;
    for (const child of safeReaddir(root)) {
      if (hasInBrain(join(root, child, "antigravity-acp", "brain"))) return true;
    }
  }
  return false;
}

function hasAnyGeminiChatFile(roots: string[]): boolean {
  const hasChatInDir = (chatsDir: string): boolean => (
    safeReaddir(chatsDir).some((file) => file.endsWith(".json") || file.endsWith(".jsonl"))
  );
  for (const root of roots) {
    if (!existsSync(root)) continue;
    if (hasChatInDir(join(root, "chats"))) return true;
    for (const entry of safeReaddir(root)) {
      if (entry !== "chats" && hasChatInDir(join(root, entry, "chats"))) return true;
    }
  }
  return false;
}

export function detectLocalSources(
  options: { env?: NodeJS.ProcessEnv; homeDir?: string } = {},
): DetectedSource[] {
  const env = options.env ?? process.env;
  const home = resolveHomeDir(env, options.homeDir);

  const claudeRoot = env.CLAUDE_CONFIG_DIR?.trim() || join(home, ".claude");
  const claudeDetected = hasAnyEntry(join(claudeRoot, "projects"));

  const codexRoot = env.CODEX_HOME?.trim() || join(home, ".codex");
  const codexDetected = hasAnyEntry(join(codexRoot, "sessions"))
    || hasAnyEntry(join(codexRoot, "archived_sessions"));

  const agRoots = resolveAntigravityRoots(env, home);
  const antigravityDetected = hasAnyAntigravityTranscript(agRoots)
    || hasAnyEntry(join(home, ".gemini", "antigravity", "conversations"));

  const geminiRoots = resolveGeminiRoots(env, home);
  const geminiDetected = hasAnyGeminiChatFile(geminiRoots);

  const openCodeRoots = resolveOpenCodeRoots(env, home);
  const openCodeDetected = openCodeRoots.some((root) => (
    existsSync(join(root, "opencode.db"))
    || hasAnyEntry(join(root, "storage", "message"))
  ));

  return [
    { agent: "claude", label: SOURCE_LABELS.claude!, detected: claudeDetected },
    { agent: "codex", label: SOURCE_LABELS.codex!, detected: codexDetected },
    { agent: "antigravity", label: SOURCE_LABELS.antigravity!, detected: antigravityDetected },
    { agent: "gemini", label: SOURCE_LABELS.gemini!, detected: geminiDetected },
    { agent: "opencode", label: SOURCE_LABELS.opencode!, detected: openCodeDetected },
  ];
}

export function formatDetectedSources(sources: DetectedSource[]): string {
  const detected = sources.filter((source) => source.detected).map((source) => source.label);
  return detected.length > 0 ? detected.join(", ") : "none";
}

export function sourceDisplayLabel(agent: string): string {
  return SOURCE_LABELS[agent] ?? agent;
}
