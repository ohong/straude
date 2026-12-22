import { createClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import { getServiceClient } from "@/lib/supabase/service";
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

it("allows only the service client to read prompts and embedded authors", async () => {
  const db = await openTestDb();
  const service = getServiceClient();
  const email = crypto.randomUUID() + "@example.test";
  const owner = await insertUser(db, { username: "prompt_writer", email });
  try {
    const { error: insertError } = await service.from("prompt_submissions").insert({
      user_id: owner, prompt: "Anonymous request", is_anonymous: true,
    });
    expect(insertError).toBeNull();

    const reader = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!);
    const readAuthor = () => reader.from("prompt_submissions").select("user_id");
    expect((await readAuthor()).error?.code).toBe("42501");
    const { data: link, error } = await service.auth.admin.generateLink({ type: "magiclink", email });
    expect(error).toBeNull();
    expect((await reader.auth.verifyOtp({ token_hash: link.properties!.hashed_token, type: "email" })).error).toBeNull();
    expect((await readAuthor()).error?.code).toBe("42501");
    const grants = await db.query(
      `SELECT role_name FROM unnest(ARRAY['anon', 'authenticated']) AS role_name
       WHERE has_any_column_privilege(role_name::name, 'public.prompt_submissions', 'SELECT')`,
    );
    expect(grants.rows).toEqual([]);

    const prompts = await service.from("prompt_submissions")
      .select("user_id,is_anonymous,user:users!prompt_submissions_user_id_fkey(username)")
      .eq("user_id", owner);
    expect(prompts.error).toBeNull();
    expect(prompts.data).toEqual([
      { user_id: owner, is_anonymous: true, user: { username: "prompt_writer" } },
    ]);
  } finally {
    await db.query("DELETE FROM auth.users WHERE id = $1", [owner]);
    await db.end();
  }
});
