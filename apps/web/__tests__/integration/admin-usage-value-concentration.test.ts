import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { getServiceClient } from "@/lib/supabase/service";
import { cleanDb, insertUser, openTestDb } from "./db";

let db: Client;
const userIds: string[] = [];

beforeAll(async () => {
  db = await openTestDb();
  await cleanDb(db);
  for (let index = 0; index < 11; index += 1) {
    userIds.push(await insertUser(db));
  }
  await db.query(
    `INSERT INTO public.daily_usage
       (user_id, date, cost_usd, input_tokens, output_tokens, total_tokens)
     SELECT user_id, current_date, usage_value, 0, 0, 0
     FROM unnest($1::uuid[], $2::numeric[]) AS seed(user_id, usage_value)`,
    [userIds, Array.from({ length: 11 }, (_, index) => 11 - index)],
  );
});

afterAll(async () => {
  for (const userId of userIds) {
    await getServiceClient().auth.admin.deleteUser(userId);
  }
  await db.end();
});

describe("admin usage value concentration RPC", () => {
  it("returns non-overlapping usage-value segments and removes the revenue RPC", async () => {
    const result = await db.query<{
      segment: string;
      user_count: string;
      total_usage_value: string;
      pct_of_total: string;
    }>("SELECT * FROM public.admin_usage_value_concentration()");

    expect(result.rows.map((row) => ({
      segment: row.segment,
      userCount: Number(row.user_count),
      usageValue: Number(row.total_usage_value),
      percent: Number(row.pct_of_total),
    }))).toEqual([
      { segment: "top_1", userCount: 1, usageValue: 11, percent: 16.7 },
      { segment: "top_5", userCount: 4, usageValue: 34, percent: 51.5 },
      { segment: "top_10", userCount: 5, usageValue: 20, percent: 30.3 },
      { segment: "rest", userCount: 1, usageValue: 1, percent: 1.5 },
    ]);
    expect((await db.query("SELECT to_regprocedure('public.admin_revenue_concentration()') AS old_rpc")).rows[0]?.old_rpc).toBeNull();
  });

  it("keeps the renamed RPC service-role-only", async () => {
    const privileges = await db.query<{ grantee: string }>(
      `SELECT grantee
       FROM information_schema.routine_privileges
       WHERE routine_schema = 'public'
         AND routine_name = 'admin_usage_value_concentration'
         AND privilege_type = 'EXECUTE'
       ORDER BY grantee`,
    );
    expect(privileges.rows.map((row) => row.grantee)).toEqual(["postgres", "service_role"]);
  });
});
