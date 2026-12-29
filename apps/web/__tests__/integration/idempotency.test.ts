import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient as createSupabaseClient, type SupabaseClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import type { Client } from "pg";
import { cleanDb, insertUser, openTestDb } from "./db";
import { getServiceClient } from "@/lib/supabase/service";

/**
 * Concurrency & Idempotency Integration Harness.
 *
 * Fires two identical requests at the exact same millisecond behind a shared
 * start latch (Promise barrier) against the real local Supabase Postgres stack
 * and real Next.js App Router handlers.
 */

// --- Test harness spies & controlled session context ---

let activeUserClient: SupabaseClient | null = null;
let activeAuthIdentity: { id: string; email: string | null } | null = null;
const pendingAfterTasks: Promise<unknown>[] = [];
const sentEmails: Array<{ payload: Record<string, unknown>; options?: Record<string, unknown> }> = [];

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    if (!activeUserClient) {
      throw new Error("activeUserClient not configured in test");
    }
    return activeUserClient;
  },
}));

vi.mock("@/lib/supabase/auth", () => ({
  getAuthIdentity: async () => activeAuthIdentity,
}));

vi.mock("@/lib/utils/after", () => ({
  after: (task: () => unknown | Promise<unknown>) => {
    pendingAfterTasks.push(
      Promise.resolve().then(() => task()),
    );
  },
}));

vi.mock("@/lib/email/resend", () => ({
  getResend: () => ({
    emails: {
      send: async (
        payload: Record<string, unknown>,
        options?: Record<string, unknown>,
      ) => {
        sentEmails.push({ payload, options });
        return { data: { id: crypto.randomUUID() }, error: null };
      },
    },
  }),
}));

async function flushAfterTasks() {
  while (pendingAfterTasks.length > 0) {
    const batch = pendingAfterTasks.splice(0, pendingAfterTasks.length);
    await Promise.allSettled(batch);
  }
}

/**
 * Barrier / start-latch helper: both tasks wait on the same gate and release
 * in the exact same microtask tick via Promise.all.
 */
async function fireTwiceSimultaneously<T>(
  fnA: () => Promise<T>,
  fnB: () => Promise<T>,
): Promise<[T, T]> {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });

  const pA = (async () => {
    await gate;
    return fnA();
  })();
  const pB = (async () => {
    await gate;
    return fnB();
  })();

  release();
  return Promise.all([pA, pB]);
}

async function signInAs(userId: string, email: string) {
  const service = getServiceClient();
  const client = createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { data: link, error: linkErr } = await service.auth.admin.generateLink({
    type: "magiclink",
    email,
  });
  if (linkErr || !link?.properties?.hashed_token) {
    throw new Error(`Failed to generate magic link: ${linkErr?.message}`);
  }
  const { error: otpErr } = await client.auth.verifyOtp({
    token_hash: link.properties.hashed_token,
    type: "email",
  });
  if (otpErr) {
    throw new Error(`Failed to verify OTP: ${otpErr.message}`);
  }
  activeUserClient = client;
  activeAuthIdentity = { id: userId, email };
}

function makeJsonNextRequest(
  url: string,
  method: string,
  body?: unknown,
  headers: Record<string, string> = {},
): NextRequest {
  const init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
  } = {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
  };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
  }
  return new NextRequest(url, init);
}

let db: Client;

beforeAll(async () => {
  db = await openTestDb();
  process.env.CRON_SECRET = "test-cron-secret";
  process.env.UNSUBSCRIBE_SECRET = "test-unsubscribe-secret-32-bytes!";
});

afterAll(async () => {
  await db.end();
});

beforeEach(async () => {
  activeUserClient = null;
  activeAuthIdentity = null;
  pendingAfterTasks.length = 0;
  sentEmails.length = 0;
  await cleanDb(db);
  // Also clear tables not cascaded from users
  await db.query(`
    TRUNCATE TABLE
      public.api_rate_limits,
      public.open_stats_snapshots,
      public.cli_auth_codes,
      public.company_suggestions,
      public.workspaces
    RESTART IDENTITY CASCADE
  `);
});

async function createSeededPost(userId: string, overrides: { title?: string | null; description?: string | null; usage_generated_title?: boolean } = {}) {
  const usageId = crypto.randomUUID();
  const postId = crypto.randomUUID();
  const date = new Date().toISOString().slice(0, 10);
  await db.query(
    `INSERT INTO public.daily_usage (id, user_id, date, cost_usd, input_tokens, output_tokens, cache_creation_tokens, cache_read_tokens, total_tokens, session_count, models, is_verified)
     VALUES ($1, $2, $3, 1.5, 100, 50, 0, 0, 150, 1, '["claude-sonnet-4-6"]'::jsonb, true)`,
    [usageId, userId, date],
  );
  await db.query(
    `INSERT INTO public.posts (id, user_id, daily_usage_id, title, description, usage_generated_title)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      postId,
      userId,
      usageId,
      overrides.title === undefined ? null : overrides.title,
      overrides.description === undefined ? null : overrides.description,
      overrides.usage_generated_title ?? false,
    ],
  );
  return { usageId, postId };
}

describe("Idempotency & Concurrency Harness", () => {
  it("GET /api/cron/nudge-inactive: concurrent runs send at most 1 email per user", async () => {
    const email = `nudge_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const userId = await insertUser(db, { username: "nudge_target", email });
    // Place user in the 24h inactive window with email_notifications = true
    await db.query(
      `UPDATE public.users
       SET created_at = now() - interval '24 hours',
           email_notifications = true
       WHERE id = $1`,
      [userId],
    );

    const { GET } = await import("@/app/api/cron/nudge-inactive/route");
    const makeReq = () =>
      new NextRequest("http://localhost/api/cron/nudge-inactive", {
        method: "GET",
        headers: { authorization: "Bearer test-cron-secret" },
      });

    const [r1, r2] = await fireTwiceSimultaneously(
      () => GET(makeReq()),
      () => GET(makeReq()),
    );

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(sentEmails.length).toBe(1);
  });

  it("GET /api/cron/refresh-open-stats: concurrent runs upsert a single snapshot cleanly", async () => {
    const userId = await insertUser(db, { username: "stats_user" });
    await createSeededPost(userId);

    const { GET } = await import("@/app/api/cron/refresh-open-stats/route");
    const makeReq = () =>
      new NextRequest("http://localhost/api/cron/refresh-open-stats", {
        method: "GET",
        headers: { authorization: "Bearer test-cron-secret" },
      });

    const [r1, r2] = await fireTwiceSimultaneously(
      () => GET(makeReq()),
      () => GET(makeReq()),
    );

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    const { rows } = await db.query("SELECT count(*)::int AS cnt FROM public.open_stats_snapshots");
    expect(rows[0].cnt).toBe(1);
  });

  it("POST /api/posts/[id]/comments: concurrent identical double-click creates 1 comment, 1 notification, 1 email", async () => {
    const authorEmail = `author_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const authorId = await insertUser(db, { username: "post_author", email: authorEmail });
    const commenterEmail = `commenter_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const commenterId = await insertUser(db, { username: "commenter_user", email: commenterEmail });
    const mentionEmail = `mentioned_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const mentionId = await insertUser(db, { username: "mentioned_user", email: mentionEmail });
    await db.query(
      `UPDATE public.users SET email_notifications = true, email_mention_notifications = true WHERE id IN ($1, $2)`,
      [authorId, mentionId],
    );
    const { postId } = await createSeededPost(authorId, { title: "Morning session" });

    await signInAs(commenterId, commenterEmail);
    const { POST } = await import("@/app/api/posts/[id]/comments/route");
    const idemKey = crypto.randomUUID();
    const makeReq = () =>
      makeJsonNextRequest(
        `http://localhost/api/posts/${postId}/comments`,
        "POST",
        { content: "Great run @mentioned_user!" },
        { "Idempotency-Key": idemKey },
      );

    const [r1, r2] = await fireTwiceSimultaneously(
      () => POST(makeReq(), { params: Promise.resolve({ id: postId }) }),
      () => POST(makeReq(), { params: Promise.resolve({ id: postId }) }),
    );
    await flushAfterTasks();

    expect([200, 201]).toContain(r1.status);
    expect([200, 201]).toContain(r2.status);
    const b1 = await r1.json();
    const b2 = await r2.json();
    expect(b1.id).toBe(b2.id);

    const { rows: commentRows } = await db.query("SELECT count(*)::int AS cnt FROM public.comments WHERE post_id = $1", [postId]);
    expect(commentRows[0].cnt).toBe(1);

    const { rows: notifRows } = await db.query("SELECT type, count(*)::int AS cnt FROM public.notifications WHERE post_id = $1 GROUP BY type", [postId]);
    const byType = Object.fromEntries(notifRows.map((r) => [r.type, r.cnt]));
    expect(byType.comment).toBe(1);
    expect(byType.mention).toBe(1);
    // 1 comment email + 1 mention email = 2 total (NOT 4)
    expect(sentEmails.length).toBe(2);
  });

  it("POST /api/messages: concurrent identical double-click creates 1 DM and sends 1 email", async () => {
    const senderEmail = `sender_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const senderId = await insertUser(db, { username: "dm_sender", email: senderEmail });
    const recipientEmail = `recip_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const recipientId = await insertUser(db, { username: "dm_recipient", email: recipientEmail });
    await db.query(`UPDATE public.users SET email_dm_notifications = true WHERE id = $1`, [recipientId]);

    await signInAs(senderId, senderEmail);
    const { POST } = await import("@/app/api/messages/route");
    const idemKey = crypto.randomUUID();
    const makeReq = () =>
      makeJsonNextRequest(
        "http://localhost/api/messages",
        "POST",
        { recipientUsername: "dm_recipient", content: "Hey, nice streak!" },
        { "Idempotency-Key": idemKey },
      );

    const [r1, r2] = await fireTwiceSimultaneously(
      () => POST(makeReq()),
      () => POST(makeReq()),
    );
    await flushAfterTasks();

    expect([200, 201]).toContain(r1.status);
    expect([200, 201]).toContain(r2.status);
    const b1 = await r1.json();
    const b2 = await r2.json();
    expect(b1.id).toBe(b2.id);

    const { rows } = await db.query("SELECT count(*)::int AS cnt FROM public.direct_messages WHERE sender_id = $1", [senderId]);
    expect(rows[0].cnt).toBe(1);
    expect(sentEmails.length).toBe(1);
  });

  it("PATCH /api/posts/[id]: concurrent enrichment awards 1 streak freeze and 1 mention notification/email", async () => {
    const authorEmail = `patch_author_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const authorId = await insertUser(db, { username: "patch_author", email: authorEmail });
    const mentionedEmail = `patch_mention_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const mentionedId = await insertUser(db, { username: "patch_mention", email: mentionedEmail });
    await db.query(`UPDATE public.users SET email_mention_notifications = true WHERE id = $1`, [mentionedId]);
    await db.query(`UPDATE public.users SET streak_freezes = 0 WHERE id = $1`, [authorId]);

    const { postId } = await createSeededPost(authorId, { title: null, description: null });

    await signInAs(authorId, authorEmail);
    const { PATCH } = await import("@/app/api/posts/[id]/route");
    const makeReq = () =>
      makeJsonNextRequest(
        `http://localhost/api/posts/${postId}`,
        "PATCH",
        { title: "Shipped idempotency", description: "Shoutout @patch_mention" },
      );

    const [r1, r2] = await fireTwiceSimultaneously(
      () => PATCH(makeReq(), { params: Promise.resolve({ id: postId }) }),
      () => PATCH(makeReq(), { params: Promise.resolve({ id: postId }) }),
    );
    await flushAfterTasks();

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);

    const { rows: userRows } = await db.query("SELECT streak_freezes FROM public.users WHERE id = $1", [authorId]);
    expect(userRows[0].streak_freezes).toBe(1);

    const { rows: notifRows } = await db.query(
      "SELECT count(*)::int AS cnt FROM public.notifications WHERE post_id = $1 AND type = 'mention' AND comment_id IS NULL",
      [postId],
    );
    expect(notifRows[0].cnt).toBe(1);
    expect(sentEmails.length).toBe(1);
  });

  it("POST /api/posts/[id]/build-note: concurrent identical requests both return 200", async () => {
    const email = `note_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const userId = await insertUser(db, { username: "note_user", email });
    const { postId } = await createSeededPost(userId, {
      title: "Auto title",
      usage_generated_title: true,
    });

    await signInAs(userId, email);
    const { POST } = await import("@/app/api/posts/[id]/build-note/route");
    const makeReq = () =>
      makeJsonNextRequest(
        `http://localhost/api/posts/${postId}/build-note`,
        "POST",
        { title: "Fixed auth races" },
      );

    const [r1, r2] = await fireTwiceSimultaneously(
      () => POST(makeReq(), { params: Promise.resolve({ id: postId }) }),
      () => POST(makeReq(), { params: Promise.resolve({ id: postId }) }),
    );

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(await r1.json()).toEqual({ saved: true });
    expect(await r2.json()).toEqual({ saved: true });
  });

  it("POST & DELETE /api/posts/[id]/kudos: concurrent kudos creates 1 row and 1 notification", async () => {
    const authorEmail = `kauthor_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const authorId = await insertUser(db, { username: "kudos_author", email: authorEmail });
    const giverEmail = `kgiver_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const giverId = await insertUser(db, { username: "kudos_giver", email: giverEmail });
    const { postId } = await createSeededPost(authorId, { title: "Kudos post" });

    await signInAs(giverId, giverEmail);
    const { POST, DELETE } = await import("@/app/api/posts/[id]/kudos/route");
    const [r1, r2] = await fireTwiceSimultaneously(
      () => POST(new NextRequest(`http://localhost/api/posts/${postId}/kudos`, { method: "POST" }), { params: Promise.resolve({ id: postId }) }),
      () => POST(new NextRequest(`http://localhost/api/posts/${postId}/kudos`, { method: "POST" }), { params: Promise.resolve({ id: postId }) }),
    );
    await flushAfterTasks();

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    const { rows: kudosRows } = await db.query("SELECT count(*)::int AS cnt FROM public.kudos WHERE post_id = $1", [postId]);
    expect(kudosRows[0].cnt).toBe(1);
    const { rows: notifRows } = await db.query("SELECT count(*)::int AS cnt FROM public.notifications WHERE post_id = $1 AND type = 'kudos'", [postId]);
    expect(notifRows[0].cnt).toBe(1);

    const [d1, d2] = await fireTwiceSimultaneously(
      () => DELETE(new NextRequest(`http://localhost/api/posts/${postId}/kudos`, { method: "DELETE" }), { params: Promise.resolve({ id: postId }) }),
      () => DELETE(new NextRequest(`http://localhost/api/posts/${postId}/kudos`, { method: "DELETE" }), { params: Promise.resolve({ id: postId }) }),
    );
    expect(d1.status).toBe(200);
    expect(d2.status).toBe(200);
  });

  it("POST & DELETE /api/comments/[id]/reactions: concurrent reactions create 1 row", async () => {
    const email = `react_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const userId = await insertUser(db, { username: "react_user", email });
    const { postId } = await createSeededPost(userId, { title: "React post" });
    const commentId = crypto.randomUUID();
    await db.query(
      `INSERT INTO public.comments (id, user_id, post_id, content) VALUES ($1, $2, $3, 'hello')`,
      [commentId, userId, postId],
    );

    await signInAs(userId, email);
    const { POST, DELETE } = await import("@/app/api/comments/[id]/reactions/route");
    const [r1, r2] = await fireTwiceSimultaneously(
      () => POST(new NextRequest(`http://localhost/api/comments/${commentId}/reactions`, { method: "POST" }), { params: Promise.resolve({ id: commentId }) }),
      () => POST(new NextRequest(`http://localhost/api/comments/${commentId}/reactions`, { method: "POST" }), { params: Promise.resolve({ id: commentId }) }),
    );
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    const { rows } = await db.query("SELECT count(*)::int AS cnt FROM public.comment_reactions WHERE comment_id = $1", [commentId]);
    expect(rows[0].cnt).toBe(1);

    const [d1, d2] = await fireTwiceSimultaneously(
      () => DELETE(new NextRequest(`http://localhost/api/comments/${commentId}/reactions`, { method: "DELETE" }), { params: Promise.resolve({ id: commentId }) }),
      () => DELETE(new NextRequest(`http://localhost/api/comments/${commentId}/reactions`, { method: "DELETE" }), { params: Promise.resolve({ id: commentId }) }),
    );
    expect(d1.status).toBe(200);
    expect(d2.status).toBe(200);
  });

  it("POST /api/follow/[username] & PATCH /api/follow-requests/[id]: concurrent follows create 1 row and 1 notification", async () => {
    const actorEmail = `fol_actor_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const actorId = await insertUser(db, { username: "fol_actor", email: actorEmail });
    const pubEmail = `fol_pub_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const pubId = await insertUser(db, { username: "fol_pub", email: pubEmail, is_public: true });
    const privEmail = `fol_priv_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const privId = await insertUser(db, { username: "fol_priv", email: privEmail, is_public: false });

    await signInAs(actorId, actorEmail);
    const { POST: followPost, DELETE: followDelete } = await import("@/app/api/follow/[username]/route");

    // Public follow
    const [p1, p2] = await fireTwiceSimultaneously(
      () => followPost(new NextRequest("http://localhost/api/follow/fol_pub", { method: "POST" }), { params: Promise.resolve({ username: "fol_pub" }) }),
      () => followPost(new NextRequest("http://localhost/api/follow/fol_pub", { method: "POST" }), { params: Promise.resolve({ username: "fol_pub" }) }),
    );
    expect(p1.status).toBe(200);
    expect(p2.status).toBe(200);
    const { rows: pubFollows } = await db.query("SELECT count(*)::int AS cnt FROM public.follows WHERE follower_id = $1 AND following_id = $2", [actorId, pubId]);
    expect(pubFollows[0].cnt).toBe(1);
    const { rows: pubNotifs } = await db.query("SELECT count(*)::int AS cnt FROM public.notifications WHERE user_id = $1 AND actor_id = $2 AND type = 'follow'", [pubId, actorId]);
    expect(pubNotifs[0].cnt).toBe(1);

    // Private follow request
    const [pr1, pr2] = await fireTwiceSimultaneously(
      () => followPost(new NextRequest("http://localhost/api/follow/fol_priv", { method: "POST" }), { params: Promise.resolve({ username: "fol_priv" }) }),
      () => followPost(new NextRequest("http://localhost/api/follow/fol_priv", { method: "POST" }), { params: Promise.resolve({ username: "fol_priv" }) }),
    );
    expect(pr1.status).toBe(200);
    expect(pr2.status).toBe(200);
    const { rows: reqRows } = await db.query("SELECT id FROM public.follow_requests WHERE follower_id = $1 AND following_id = $2", [actorId, privId]);
    expect(reqRows.length).toBe(1);

    // Concurrent approval of follow request
    await signInAs(privId, privEmail);
    const { PATCH: reviewPatch } = await import("@/app/api/follow-requests/[id]/route");
    const reqId = reqRows[0].id;
    const [a1, a2] = await fireTwiceSimultaneously(
      () => reviewPatch(makeJsonNextRequest(`http://localhost/api/follow-requests/${reqId}`, "PATCH", { approve: true }), { params: Promise.resolve({ id: reqId }) }),
      () => reviewPatch(makeJsonNextRequest(`http://localhost/api/follow-requests/${reqId}`, "PATCH", { approve: true }), { params: Promise.resolve({ id: reqId }) }),
    );
    expect(a1.status).toBe(200);
    expect(a2.status).toBe(200);
    const { rows: privFollows } = await db.query("SELECT count(*)::int AS cnt FROM public.follows WHERE follower_id = $1 AND following_id = $2", [actorId, privId]);
    expect(privFollows[0].cnt).toBe(1);

    // Concurrent unfollow
    await signInAs(actorId, actorEmail);
    const [u1, u2] = await fireTwiceSimultaneously(
      () => followDelete(new NextRequest("http://localhost/api/follow/fol_pub", { method: "DELETE" }), { params: Promise.resolve({ username: "fol_pub" }) }),
      () => followDelete(new NextRequest("http://localhost/api/follow/fol_pub", { method: "DELETE" }), { params: Promise.resolve({ username: "fol_pub" }) }),
    );
    expect(u1.status).toBe(200);
    expect(u2.status).toBe(200);
  });

  it("POST /api/company-suggestions: concurrent identical submissions create 1 row", async () => {
    const email = `comp_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const userId = await insertUser(db, { username: "comp_user", email });
    await signInAs(userId, email);

    const { POST } = await import("@/app/api/company-suggestions/route");
    const idemKey = crypto.randomUUID();
    const payload = {
      company_name: "Acme AI Labs",
      company_url: "https://acme.example.com",
      policy_description: "Unlimited Claude Code and Codex tokens for all engineers.",
      source_url: "https://acme.example.com/blog/ai-policy",
    };
    const makeReq = () =>
      makeJsonNextRequest("http://localhost/api/company-suggestions", "POST", payload, {
        "Idempotency-Key": idemKey,
      });

    const [r1, r2] = await fireTwiceSimultaneously(() => POST(makeReq()), () => POST(makeReq()));
    expect([200, 201]).toContain(r1.status);
    expect([200, 201]).toContain(r2.status);
    const b1 = await r1.json();
    const b2 = await r2.json();
    expect(b1.id).toBe(b2.id);

    const { rows } = await db.query("SELECT count(*)::int AS cnt FROM public.company_suggestions WHERE user_id = $1", [userId]);
    expect(rows[0].cnt).toBe(1);
  });

  it("POST /api/auth/cli/verify: concurrent identical verifications by same user both return 200", async () => {
    const email = `cli_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const userId = await insertUser(db, { username: "cli_user", email });

    const { POST: initPost } = await import("@/app/api/auth/cli/init/route");
    const initRes = await initPost(new NextRequest("http://localhost/api/auth/cli/init", { method: "POST" }));
    expect(initRes.status).toBe(200);
    const initBody = await initRes.json();
    const verifySecret = new URL(initBody.verify_url).searchParams.get("verify_secret")!;

    await signInAs(userId, email);
    const { POST: verifyPost } = await import("@/app/api/auth/cli/verify/route");
    const makeReq = () =>
      makeJsonNextRequest("http://localhost/api/auth/cli/verify", "POST", {
        code: initBody.code,
        verify_secret: verifySecret,
      });

    const [r1, r2] = await fireTwiceSimultaneously(() => verifyPost(makeReq()), () => verifyPost(makeReq()));
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
  });

  it("POST /api/auth/cli/poll: concurrent polls mint at most 1 bearer token", async () => {
    const email = `poll_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const userId = await insertUser(db, { username: "poll_user", email });

    const { POST: initPost } = await import("@/app/api/auth/cli/init/route");
    const initRes = await initPost(new NextRequest("http://localhost/api/auth/cli/init", { method: "POST" }));
    const initBody = await initRes.json();
    const verifySecret = new URL(initBody.verify_url).searchParams.get("verify_secret")!;

    await signInAs(userId, email);
    const { POST: verifyPost } = await import("@/app/api/auth/cli/verify/route");
    await verifyPost(makeJsonNextRequest("http://localhost/api/auth/cli/verify", "POST", {
      code: initBody.code,
      verify_secret: verifySecret,
    }));

    const { POST: pollPost } = await import("@/app/api/auth/cli/poll/route");
    const makeReq = () =>
      makeJsonNextRequest("http://localhost/api/auth/cli/poll", "POST", {
        code: initBody.code,
        poll_secret: initBody.poll_secret,
      });

    const [r1, r2] = await fireTwiceSimultaneously(() => pollPost(makeReq()), () => pollPost(makeReq()));
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    const bodies = [await r1.json(), await r2.json()];
    const completed = bodies.filter((b) => b.status === "completed");
    expect(completed.length).toBe(1);
    expect(completed[0].token).toBeTruthy();
  });

  it("PATCH /api/users/me (onboarding): concurrent completions trigger welcome & referral once", async () => {
    const refEmail = `ref_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const refId = await insertUser(db, { username: "referrer_u", email: refEmail });
    await db.query(`UPDATE public.users SET email_notifications = true WHERE id = $1`, [refId]);

    const newEmail = `new_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const newId = await insertUser(db, { username: "new_onboard", email: newEmail, onboarding_completed: false });
    await createSeededPost(newId);

    await signInAs(newId, newEmail);
    const { PATCH } = await import("@/app/api/users/me/route");
    const makeReq = () =>
      makeJsonNextRequest(
        "http://localhost/api/users/me",
        "PATCH",
        { onboarding_completed: true },
        { cookie: "ref=referrer_u" },
      );

    const [r1, r2] = await fireTwiceSimultaneously(() => PATCH(makeReq()), () => PATCH(makeReq()));
    await flushAfterTasks();

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    const { rows: refNotifs } = await db.query(
      "SELECT count(*)::int AS cnt FROM public.notifications WHERE user_id = $1 AND actor_id = $2 AND type = 'referral'",
      [refId, newId],
    );
    expect(refNotifs[0].cnt).toBe(1);
    // 1 welcome email + 1 referral email = 2 total
    expect(sentEmails.length).toBe(2);
  });

  it("DELETE /api/users/me: concurrent account deletions both succeed cleanly", async () => {
    const email = `del_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const userId = await insertUser(db, { username: "del_user", email });
    await signInAs(userId, email);

    const { DELETE } = await import("@/app/api/users/me/route");
    const makeReq = () =>
      makeJsonNextRequest("http://localhost/api/users/me", "DELETE", { username: "del_user" });

    const [r1, r2] = await fireTwiceSimultaneously(() => DELETE(makeReq()), () => DELETE(makeReq()));
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
  });

  it("POST /api/usage/submit: concurrent identical v2 submissions commit 1 row with exact totals", async () => {
    const email = `usage_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const userId = await insertUser(db, { username: "usage_user", email });
    const { createCliToken } = await import("@/lib/api/cli-auth");
    const token = createCliToken(userId, "usage_user");

    const { POST } = await import("@/app/api/usage/submit/route");
    const requestId = crypto.randomUUID();
    const deviceId = crypto.randomUUID();
    const today = new Date().toISOString().slice(0, 10);
    const body = {
      protocol_version: 2,
      request_id: requestId,
      source: "cli",
      timezone: "UTC",
      installation: { id: deviceId, name: "macbook" },
      collector: { name: "ccusage", version: "20.0.26", pricing_mode: "online" },
      entries: [{
        date: today,
        content_hash: "a".repeat(64),
        agents: [{
          agent: "codex",
          models: ["gpt-5.6"],
          input_tokens: 100,
          output_tokens: 50,
          reasoning_output_tokens: 10,
          cache_creation_tokens: 0,
          cache_read_tokens: 40,
          total_tokens: 200,
          cost_usd: 1.25,
          model_breakdown: [{
            model: "gpt-5.6",
            input_tokens: 100,
            output_tokens: 50,
            reasoning_output_tokens: 10,
            cache_creation_tokens: 0,
            cache_read_tokens: 40,
            total_tokens: 200,
            cost_usd: 1.25,
          }],
        }],
      }],
    };
    const makeReq = () =>
      new Request("http://localhost/api/usage/submit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      });

    const [r1, r2] = await fireTwiceSimultaneously(() => POST(makeReq()), () => POST(makeReq()));
    await flushAfterTasks();

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);

    const { rows } = await db.query(
      "SELECT count(*)::int AS cnt, sum(cost_usd)::float AS cost, sum(total_tokens)::int AS tokens FROM public.daily_usage WHERE user_id = $1",
      [userId],
    );
    expect(rows[0].cnt).toBe(1);
    expect(rows[0].cost).toBeCloseTo(1.25, 4);
    expect(rows[0].tokens).toBe(200);
  });

  it("POST /api/workspaces, invite, join, sources, sync: concurrent workspace operations are idempotent", async () => {
    const ownerEmail = `ws_owner_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const ownerId = await insertUser(db, { username: "ws_owner", email: ownerEmail });
    const memberEmail = `ws_member_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const memberId = await insertUser(db, { username: "ws_member", email: memberEmail });

    const { createCliToken } = await import("@/lib/api/cli-auth");
    const ownerToken = createCliToken(ownerId, "ws_owner");
    const memberToken = createCliToken(memberId, "ws_member");

    // 1. Concurrent workspace creation
    const { POST: createWs } = await import("@/app/api/workspaces/route");
    const wsIdemKey = crypto.randomUUID();
    const makeCreateReq = () =>
      new Request("http://localhost/api/workspaces", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ownerToken}`,
          "Idempotency-Key": wsIdemKey,
        },
        body: JSON.stringify({ name: "Core Engineering" }),
      });

    const [c1, c2] = await fireTwiceSimultaneously(() => createWs(makeCreateReq()), () => createWs(makeCreateReq()));
    expect(c1.status).toBe(200);
    expect(c2.status).toBe(200);
    const cb1 = await c1.json();
    const cb2 = await c2.json();
    expect(cb1.workspace.id).toBe(cb2.workspace.id);
    const { rows: wsRows } = await db.query("SELECT count(*)::int AS cnt FROM public.workspaces WHERE created_by = $1", [ownerId]);
    expect(wsRows[0].cnt).toBe(1);
    const workspaceId = cb1.workspace.id as string;

    // 2. Concurrent workspace invite for the same email
    const { POST: wsAction } = await import("@/app/api/workspaces/[id]/route");
    const makeInviteReq = () =>
      new Request(`http://localhost/api/workspaces/${workspaceId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({ action: "invite", email: memberEmail }),
      });

    const [i1, i2] = await fireTwiceSimultaneously(
      () => wsAction(makeInviteReq(), { params: Promise.resolve({ id: workspaceId }) }),
      () => wsAction(makeInviteReq(), { params: Promise.resolve({ id: workspaceId }) }),
    );
    expect(i1.status).toBe(200);
    expect(i2.status).toBe(200);
    const ib1 = await i1.json();
    const ib2 = await i2.json();
    expect(ib1.invite.id).toBe(ib2.invite.id);
    const { rows: invRows } = await db.query(
      "SELECT count(*)::int AS cnt FROM public.workspace_invites WHERE workspace_id = $1 AND email = $2 AND revoked_at IS NULL",
      [workspaceId, memberEmail.toLowerCase()],
    );
    expect(invRows[0].cnt).toBe(1);

    // 3. Concurrent workspace join with the active invite token
    const { workspaceTokenHash } = await import("@/lib/workspaces");
    const { rows: hashRows } = await db.query(
      "SELECT token_hash FROM public.workspace_invites WHERE id = $1",
      [ib1.invite.id],
    );
    const activeHash = hashRows[0].token_hash as string;
    const inviteToken = (workspaceTokenHash(ib1.token) === activeHash ? ib1.token : ib2.token) as string;
    const { POST: joinWs } = await import("@/app/api/workspaces/join/route");
    const makeJoinReq = () =>
      new Request("http://localhost/api/workspaces/join", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${memberToken}`,
        },
        body: JSON.stringify({ token: inviteToken }),
      });

    const [j1, j2] = await fireTwiceSimultaneously(() => joinWs(makeJoinReq()), () => joinWs(makeJoinReq()));
    expect(j1.status).toBe(200);
    expect(j2.status).toBe(200);
    expect(await j1.json()).toEqual({ workspace_id: workspaceId });
    expect(await j2.json()).toEqual({ workspace_id: workspaceId });

    // 4. Concurrent source enrollment
    const installationId = crypto.randomUUID();
    const { POST: enrollSource } = await import("@/app/api/workspaces/[id]/sources/route");
    const makeSourceReq = () =>
      new Request(`http://localhost/api/workspaces/${workspaceId}/sources`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${memberToken}`,
        },
        body: JSON.stringify({ installation_id: installationId, name: "work-laptop", work_only: true }),
      });

    const [s1, s2] = await fireTwiceSimultaneously(
      () => enrollSource(makeSourceReq(), { params: Promise.resolve({ id: workspaceId }) }),
      () => enrollSource(makeSourceReq(), { params: Promise.resolve({ id: workspaceId }) }),
    );
    expect(s1.status).toBe(200);
    expect(s2.status).toBe(200);
    const sb1 = await s1.json();
    const sb2 = await s2.json();
    expect(sb1.source.id).toBe(sb2.source.id);

    // 5. Concurrent workspace sync (shift start_date to today UTC so today is inside the sharing window)
    await db.query(
      `UPDATE public.workspace_sources SET start_date = (now() AT TIME ZONE 'UTC')::date WHERE id = $1`,
      [sb1.source.id],
    );
    const { POST: syncWs } = await import("@/app/api/workspaces/[id]/sync/route");
    const { rows: todayRows } = await db.query("SELECT ((now() AT TIME ZONE 'UTC')::date)::text AS today");
    const today = todayRows[0].today as string;
    const makeSyncReq = () =>
      new Request(`http://localhost/api/workspaces/${workspaceId}/sync`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${memberToken}`,
        },
        body: JSON.stringify({
          source_id: sb1.source.id,
          installation_id: installationId,
          timezone: "UTC",
          entries: [{
            date: today,
            agents: [{
              agent: "codex",
              models: ["gpt-5.6"],
              input_tokens: 100,
              output_tokens: 50,
              reasoning_output_tokens: 0,
              cache_creation_tokens: 0,
              cache_read_tokens: 0,
              total_tokens: 150,
              cost_usd: 0.5,
              model_breakdown: [{
                model: "gpt-5.6",
                input_tokens: 100,
                output_tokens: 50,
                reasoning_output_tokens: 0,
                cache_creation_tokens: 0,
                cache_read_tokens: 0,
                total_tokens: 150,
                cost_usd: 0.5,
              }],
            }],
          }],
        }),
      });

    const [sy1, sy2] = await fireTwiceSimultaneously(
      () => syncWs(makeSyncReq(), { params: Promise.resolve({ id: workspaceId }) }),
      () => syncWs(makeSyncReq(), { params: Promise.resolve({ id: workspaceId }) }),
    );
    expect(sy1.status, JSON.stringify(await sy1.clone().json().catch(() => null))).toBe(200);
    expect(sy2.status, JSON.stringify(await sy2.clone().json().catch(() => null))).toBe(200);
    const { rows: dayRows } = await db.query(
      "SELECT count(*)::int AS cnt FROM public.workspace_usage_days WHERE source_id = $1",
      [sb1.source.id],
    );
    expect(dayRows[0].cnt).toBe(1);
  });

  it("GET & POST /api/unsubscribe, PUT /api/recap/highlight, PATCH /api/notifications, PATCH /api/messages, POST /api/cookie-consent: concurrent calls are idempotent", async () => {
    const email = `misc_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const userId = await insertUser(db, { username: "misc_user", email });
    const { postId } = await createSeededPost(userId, { title: "Highlight post" });

    // Unsubscribe
    const { createUnsubscribeToken } = await import("@/lib/email/unsubscribe");
    const token = createUnsubscribeToken(userId);
    const { POST: unsubPost } = await import("@/app/api/unsubscribe/route");
    const [u1, u2] = await fireTwiceSimultaneously(
      () => unsubPost(new NextRequest(`http://localhost/api/unsubscribe?token=${token}`, { method: "POST" })),
      () => unsubPost(new NextRequest(`http://localhost/api/unsubscribe?token=${token}`, { method: "POST" })),
    );
    expect(u1.status).toBe(200);
    expect(u2.status).toBe(200);

    // Recap highlight
    await signInAs(userId, email);
    const { getPeriodRange } = await import("@/lib/utils/recap");
    const week = getPeriodRange("week").start;
    const { PUT: putHighlight } = await import("@/app/api/recap/highlight/route");
    const [h1, h2] = await fireTwiceSimultaneously(
      () => putHighlight(makeJsonNextRequest("http://localhost/api/recap/highlight", "PUT", { week, post_id: postId })),
      () => putHighlight(makeJsonNextRequest("http://localhost/api/recap/highlight", "PUT", { week, post_id: postId })),
    );
    expect(h1.status).toBe(200);
    expect(h2.status).toBe(200);

    // Notifications mark-all-read
    const { PATCH: patchNotif } = await import("@/app/api/notifications/route");
    const [n1, n2] = await fireTwiceSimultaneously(
      () => patchNotif(makeJsonNextRequest("http://localhost/api/notifications", "PATCH", { all: true })),
      () => patchNotif(makeJsonNextRequest("http://localhost/api/notifications", "PATCH", { all: true })),
    );
    expect(n1.status).toBe(200);
    expect(n2.status).toBe(200);

    // Cookie consent
    const { POST: postConsent } = await import("@/app/api/cookie-consent/route");
    const [cc1, cc2] = await fireTwiceSimultaneously(
      () => postConsent(makeJsonNextRequest("http://localhost/api/cookie-consent", "POST", { preference: "all" })),
      () => postConsent(makeJsonNextRequest("http://localhost/api/cookie-consent", "POST", { preference: "all" })),
    );
    expect(cc1.status).toBe(200);
    expect(cc2.status).toBe(200);
  });

  it("POST /api/usage/devices/resolve: concurrent identical keep_separate requests both return 200", async () => {
    const email = `devres_${crypto.randomUUID().slice(0, 8)}@example.test`;
    const userId = await insertUser(db, { username: "devres_user", email });
    const { createCliToken } = await import("@/lib/api/cli-auth");
    const token = createCliToken(userId, "devres_user");

    const candidateId = crypto.randomUUID();
    const [deviceA, deviceB] = [crypto.randomUUID(), crypto.randomUUID()].sort();
    await db.query(
      `INSERT INTO public.usage_device_reconciliation_candidates
         (id, user_id, device_id_a, device_id_b, normalized_hostname, status, overlap_dates, proof)
       VALUES ($1, $2, $3, $4, 'work-laptop', 'ambiguous', ARRAY[current_date], '{}'::jsonb)`,
      [candidateId, userId, deviceA, deviceB],
    );

    const { POST } = await import("@/app/api/usage/devices/resolve/route");
    const makeReq = () =>
      new Request("http://localhost/api/usage/devices/resolve", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ candidate_id: candidateId, decision: "keep_separate" }),
      });

    const [r1, r2] = await fireTwiceSimultaneously(() => POST(makeReq()), () => POST(makeReq()));
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(await r1.json()).toEqual({
      candidate: { id: candidateId, status: "kept_separate", decision: "keep_separate" },
    });
    expect(await r2.json()).toEqual({
      candidate: { id: candidateId, status: "kept_separate", decision: "keep_separate" },
    });
  });
});
