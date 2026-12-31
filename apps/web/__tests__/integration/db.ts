import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { Client } from "pg";
import { getServiceClient } from "@/lib/supabase/service";

export async function openTestDb(): Promise<Client> {
  const dsn = process.env.TEST_DB_URL;
  if (!dsn) {
    throw new Error(
      "TEST_DB_URL not set — integration tests must run via vitest.integration.config.ts",
    );
  }
  const client = new Client({ connectionString: dsn });
  await client.connect();
  return client;
}

/**
 * Truncate application data, then delete only @example.test Auth users.
 * Supabase-managed tables must not be truncated.
 *
 * `RESTART IDENTITY CASCADE` resets serial sequences and drops dependent
 * rows in tables we don't list explicitly, so adding a new test table
 * usually doesn't require updating this list.
 */
const TRUNCATE_TABLES = [
  "usage_corrections_ledger",
  "usage_device_reconciliation_decisions",
  "usage_device_reconciliation_candidates",
  "usage_repair_batches",
  "usage_submission_outcomes",
  "usage_agent_daily",
  "usage_installation_aliases",
  "device_usage",
  "daily_usage",
  "posts",
  "users",
];

// All users in a test or setup hook share one creation window.
const authDeadlines = new WeakMap<Client, number>();

export async function cleanDb(client: Client): Promise<void> {
  authDeadlines.delete(client);
  const truncate = `TRUNCATE TABLE ${
    TRUNCATE_TABLES.map((t) => `public.${t}`).join(", ")
  } RESTART IDENTITY CASCADE`;
  for (let attempt = 0; ; attempt += 1) {
    try {
      await client.query(truncate);
      break;
    } catch (error) {
      const retryable = (error as { code?: string }).code === "40P01";
      if (!retryable || attempt >= 4) throw error;
      await new Promise((resolve) => setTimeout(resolve, 25 * 2 ** attempt));
    }
  }
  await client.query(
    "DELETE FROM auth.users WHERE email LIKE '%@example.test'",
  );
}

// GoTrue initializes Auth fields that direct SQL inserts can leave invalid.
async function createAuthUser(client: Client, id: string, email: string, username: string, password?: string) {
  const started = Date.now();
  const expiresAt = authDeadlines.get(client) ?? started + 28_000;
  authDeadlines.set(client, expiresAt);
  if (started >= expiresAt) throw new Error("Integration Auth fixture deadline exceeded");
  const deadline = AbortSignal.timeout(expiresAt - started);
  const attributes = { id, email, password, email_confirm: true, user_metadata: { user_name: username } };

  for (let attempt = 1; ; attempt++) {
    // Leave time to reconcile a lost response and create the remaining users.
    const signal = AbortSignal.any([deadline, AbortSignal.timeout(12_000)]);
    const { admin } = getServiceClient(signal).auth;
    const { error } = await admin.createUser(attributes);
    if (!error) return;
    const retryable = isAuthRetryableFetchError(error);
    if (!retryable && attempt === 1) throw error;

    // A timed-out write can commit even between our lookup and a failed retry.
    // Allow one short final read after the HTTP deadline.
    const lookup = {
      text: `SELECT 1 FROM auth.users
             WHERE id = $1 AND email = $2 AND email_confirmed_at IS NOT NULL`,
      values: [id, email],
      query_timeout: Math.max(1, expiresAt + 500 - Date.now()),
    };
    const result = await client.query(lookup);
    if (result.rowCount === 1) return;
    if (!retryable) throw error;

    const backoff = 100 * attempt;
    if (attempt < 3 && Date.now() + backoff < expiresAt) {
      await new Promise((resolve) => setTimeout(resolve, backoff));
      if (!deadline.aborted) continue;
    }
    throw new Error(
      `Failed to create integration Auth user (status=${error.status}, attempts=${attempt}, elapsed=${Date.now() - started}ms)`,
      { cause: error },
    );
  }
}

/** Create a real Auth user and application profile. Returns the user UUID. */
export async function insertUser(
  client: Client,
  overrides: Partial<{
    id: string;
    username: string;
    email: string;
    password: string;
    is_public: boolean;
    onboarding_completed: boolean;
  }> = {},
): Promise<string> {
  const id = overrides.id ?? crypto.randomUUID();
  const username = overrides.username ?? `user_${id.slice(0, 8)}`;
  const email = overrides.email ?? `${username}_${id}@example.test`;

  await createAuthUser(client, id, email, username, overrides.password);

  await client.query(
    `INSERT INTO public.users (id, username, is_public, onboarding_completed, timezone)
     VALUES ($1, $2, $3, $4, 'UTC')
     ON CONFLICT (id) DO UPDATE
       SET username = EXCLUDED.username,
           is_public = EXCLUDED.is_public,
           onboarding_completed = EXCLUDED.onboarding_completed,
           timezone = EXCLUDED.timezone`,
    [id, username, overrides.is_public ?? true, overrides.onboarding_completed ?? true],
  );
  return id;
}
