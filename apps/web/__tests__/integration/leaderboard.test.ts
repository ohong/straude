import { expect, it } from "vitest";
import { getServiceClient } from "@/lib/supabase/service";
import { insertUser, openTestDb } from "./db";

it("ranks only synced usage even when a newer manual import exists", async () => {
  const db = await openTestDb();
  const users: string[] = [];
  try {
    for (let i = 0; i < 3; i++) users.push(await insertUser(db));
    const [verified, manual, mixed] = users;
    await db.query(
      `INSERT INTO public.daily_usage
         (user_id, date, cost_usd, input_tokens, output_tokens, total_tokens, is_verified)
       VALUES ($1, current_date, 3, 0, 30, 30, true),
              ($2, current_date, 9, 0, 90, 90, false),
              ($3, current_date - 1, 2, 0, 20, 20, true),
              ($3, current_date, 8, 0, 80, 80, false)`,
      [verified, manual, mixed],
    );
    for (const period of ["daily", "weekly", "monthly", "all_time"]) {
      const result = await db.query(
        `SELECT user_id, total_cost::int AS cost, total_output_tokens::int AS tokens,
                ${period === "daily" ? "session_count" : "active_days"}::int AS days
         FROM public.leaderboard_${period}
         WHERE user_id = ANY($1::uuid[]) ORDER BY total_cost DESC`,
        [users],
      );
      expect(result.rows, period).toEqual([
        { user_id: verified, cost: 3, tokens: 30, days: 1 },
        { user_id: mixed, cost: 2, tokens: 20, days: 1 },
      ]);
    }
  } finally {
    for (const id of users) await getServiceClient().auth.admin.deleteUser(id);
    await db.end();
  }
});
