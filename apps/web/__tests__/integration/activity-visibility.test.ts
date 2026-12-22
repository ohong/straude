import { expect, it } from "vitest";
import { insertUser, openTestDb } from "./db";

it("limits private levels and achievements to owners and approved followers", async () => {
  const db = await openTestDb();
  const owner = await insertUser(db, { is_public: false });
  const viewer = await insertUser(db);
  const visible = async (actor: string) => {
    await db.query("SET LOCAL ROLE authenticated");
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [actor]);
    const { rows } = await db.query(
      `SELECT EXISTS (SELECT level FROM user_levels WHERE user_id = $1) AS level,
              EXISTS (SELECT id FROM user_achievements WHERE user_id = $1) AS achievement`, [owner],
    );
    await db.query("RESET ROLE");
    return rows[0];
  };
  try {
    await db.query("BEGIN");
    await db.query("INSERT INTO user_achievements(user_id, achievement_slug) VALUES ($1, 'first-photo')", [owner]);
    await db.query(
      `INSERT INTO user_levels(user_id, level, best_window_start, best_window_end,
         best_window_cost_usd, best_window_active_days) VALUES ($1, 1, current_date, current_date, 5, 1)`, [owner],
    );
    await db.query("SET LOCAL ROLE anon");
    expect((await db.query("SELECT id FROM user_achievements WHERE user_id = $1", [owner])).rows).toEqual([]);
    await db.query("RESET ROLE");
    const allowed = { level: true, achievement: true };
    const hidden = { level: false, achievement: false };
    expect(await visible(owner)).toEqual(allowed);
    expect(await visible(viewer)).toEqual(hidden);
    await db.query("SELECT change_follow($1, $2, 'follow')", [viewer, owner]);
    expect(await visible(viewer)).toEqual(hidden);
    await db.query("SELECT review_follow_request($1, id, true) FROM follow_requests WHERE following_id = $1", [owner]);
    expect(await visible(viewer)).toEqual(allowed);
    await db.query("SELECT change_follow($1, $2, 'unfollow')", [viewer, owner]);
    expect(await visible(viewer)).toEqual(hidden);
    await db.query("UPDATE users SET is_public = true WHERE id = $1", [owner]);
    expect(await visible(viewer)).toEqual(allowed);
  } finally {
    await db.query("ROLLBACK");
    await db.query("DELETE FROM auth.users WHERE id IN ($1, $2)", [owner, viewer]);
    await db.end();
  }
});
