import { CCUSAGE_MIN_VERSION } from "@straude/shared/usage-protocol";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { POST as upload } from "@/app/api/upload/route";
import { GET as callback } from "@/app/(auth)/callback/route";
import NotificationsPage from "@/app/(app)/notifications/page";
import UsagePage from "@/app/(app)/usage/page";
import SettingsPage from "@/app/(app)/settings/page";
import { getRecapData } from "@/lib/utils/recap";
import ProfilePage from "@/app/(app)/u/[username]/page";
import AdminPage from "@/app/admin/page";
import { GET as modelUsage } from "@/app/api/admin/model-usage/route";
import { loadReferralSpend } from "@/app/(landing)/join/[username]/spend";
import { GET as dashboard } from "@/app/api/cli/dashboard/route";
import { createCliToken } from "@/lib/api/cli-auth";
import { DELETE as deleteProfile, PATCH as updateProfile } from "@/app/api/users/me/route";
import { GET as searchUsers } from "@/app/api/search/route";
import { GET as readProfile } from "@/app/api/users/[username]/route";
import { GET as checkUsername } from "@/app/api/users/check-username/route";
import { GET as usageStatus } from "@/app/api/usage/status/route";
import { POST as submitUsage } from "@/app/api/usage/submit/route";
import { GET as devices } from "@/app/api/usage/devices/route";
import { GET as leaderboard } from "@/app/api/leaderboard/route";
import { GET as feed } from "@/app/api/feed/route";
import { POST as activation } from "@/app/api/analytics/activation/route";
import { COOKIE_CONSENT_COOKIE, serializeCookieConsent } from "@/lib/cookie-consent";
import { getAuthIdentity } from "@/lib/supabase/auth";
import { enrichFeedPosts } from "@/lib/feed-enrichment";
import { getOpenStatsForPage, refreshOpenStatsSnapshot } from "@/lib/open-stats";
import { sendNotificationEmail } from "@/lib/email/send-comment-email";
import { getResend } from "@/lib/email/resend";
import { buildSignedMessageAttachments } from "@/lib/message-attachments";
import type { FeedPostRow } from "@/types";
import { PATCH as readNotifications } from "@/app/api/notifications/route";
import { DELETE as removeKudos } from "@/app/api/posts/[id]/kudos/route";
import { GET as postComments } from "@/app/api/posts/[id]/comments/route";
import { DELETE as removeReaction } from "@/app/api/comments/[id]/reactions/route";
import { after } from "@/lib/utils/after";
import { checkAndAwardAchievements } from "@/lib/achievements";
import { AuthSessionMissingError, createClient as createSupabase } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { GET as workspaceDetail } from "@/app/api/workspaces/[id]/route";
import { GET as conversation, PATCH as markRead, POST as reply } from "@/app/api/messages/route";
import { POST as poll } from "@/app/api/auth/cli/poll/route";
import * as unsubscribe from "@/app/api/unsubscribe/route";
import { createUnsubscribeToken } from "@/lib/email/unsubscribe";
import { mentionRecipients } from "@/lib/mention-recipients";
import { createClient } from "@/lib/supabase/server";
import { getServiceClient } from "@/lib/supabase/service";
import { mentionsToMarkdownLinks, parseMentions } from "@/lib/utils/mentions";
import { buildHeatmapGrid } from "@/lib/share-assets/heatmap";

// Model the cross-request lifetime of the Next data cache outside a Next server.
vi.mock("next/cache", () => ({
  unstable_cache: (load: (...args: unknown[]) => unknown) => {
    const results = new Map<string, unknown>();
    return (...args: unknown[]) => {
      const key = JSON.stringify(args);
      if (!results.has(key)) results.set(key, load(...args));
      return results.get(key);
    };
  },
}));
vi.mock("next/navigation", async importOriginal => ({
  ...await importOriginal<typeof import("next/navigation")>(),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("heic-convert", () => ({ default: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ getAll: () => [{ name: "sb-test-auth-token", value: "test" }] }),
}));
vi.mock("@/lib/admin", () => ({ isAdmin: () => true }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ getServiceClient: vi.fn() }));
vi.mock("@/lib/utils/after", () => ({ after: vi.fn() }));
vi.mock("@/lib/email/resend", () => ({ getResend: vi.fn() }));

const viewer = "00000000-0000-4000-8000-000000000001";
const sender = "00000000-0000-4000-8000-000000000002";
const request = (path: string, body?: object) => new NextRequest("https://example.test/" + path, {
  headers: { authorization: "Bearer test" },
  ...(body && { method: "POST", body: JSON.stringify(body) }),
});

function database(respond: (table: string, params: URLSearchParams, init?: RequestInit) => Response) {
  const db = createSupabase("https://example.test", "placeholder", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      return respond(url.pathname.split("/").at(-1)!, url.searchParams, init);
    } },
  });
  vi.spyOn(db.auth, "getUser").mockResolvedValue({
    data: { user: { id: viewer } }, error: null,
  } as Awaited<ReturnType<typeof db.auth.getUser>>);
  vi.mocked(getServiceClient).mockReturnValue(db);
  vi.mocked(createClient).mockResolvedValue(db);
  return db;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it("pages through tied comment timestamps and accepts older timestamp cursors", async () => {
  const time = "2026-04-01T12:34:56.123456+00:00";
  const later = "2026-04-01T12:34:57+00:00";
  const rows = [
    { id: viewer, created_at: time },
    { id: sender, created_at: time },
    { id: "00000000-0000-4000-8000-000000000003", created_at: later },
  ];
  database((table, params) => {
    if (table !== "comments") return Response.json([]);
    const after = params.get("or");
    const legacy = params.get("created_at");
    const page = rows.filter(row => {
      if (legacy) return row.created_at > legacy.slice(3);
      if (!after) return true;
      const match = /^\(created_at\.gt\.(.+),and\(created_at\.eq\.\1,id\.gt\.([\w-]+)\)\)$/.exec(after);
      return match && (row.created_at > match[1] || (row.created_at === match[1] && row.id > match[2]));
    });
    if (params.get("order") !== "created_at.asc,id.asc") page.reverse();
    return Response.json(page.slice(0, Number(params.get("limit"))));
  });
  const page = async (cursor = "") => {
    const response = await postComments(request("comments?limit=1&cursor=" + encodeURIComponent(cursor)), {
      params: Promise.resolve({ id: "post" }),
    });
    return response.json();
  };
  const first = await page();
  const second = await page(first.next_cursor);
  const third = await page(second.next_cursor);
  expect([first, second, third].flatMap(p => p.comments.map((c: { id: string }) => c.id)))
    .toEqual(rows.map(row => row.id));
  expect((await page(time)).comments[0].id).toBe(rows[2].id);
});

it("preserves case and limits mentions on private posts to current followers", async () => {
  const text = "@Alice @alice @Alice";
  expect(mentionsToMarkdownLinks(text)).toBe("[@Alice](/u/Alice) [@alice](/u/alice) [@Alice](/u/Alice)");
  const names = parseMentions(text);
  expect(names).toEqual(["Alice", "alice"]);
  let isPublic = false;
  database((table, params) => {
    if (table === "follows") return Response.json([{ follower_id: sender }]);
    if (params.has("id")) return Response.json({ is_public: isPublic });
    return Response.json([{ id: sender }, { id: "outsider" }, { id: viewer }]);
  });
  expect(await mentionRecipients(viewer, viewer, names)).toEqual([{ id: sender }]);
  isPublic = true;
  expect(await mentionRecipients(viewer, viewer, names)).toEqual([{ id: sender }, { id: "outsider" }]);
});

it("allows reading, acknowledging and replying by ID only in an existing conversation", async () => {
  let exists = false;
  const writes: unknown[] = [];
  database((table, params, init) => {
    if (table === "check_rate_limit") return Response.json({ allowed: true });
    if (table === "users") {
      const user = { id: params.get("id")?.slice(3), username: null, is_public: true };
      return Response.json(params.has("select") && params.get("select")?.includes("is_public") ? [user] : user);
    }
    if (init?.body) {
      const data = JSON.parse(String(init.body));
      writes.push(data);
      return Response.json(data);
    }
    return Response.json(exists ? [{ id: "message", sender_id: sender, recipient_id: viewer }] : []);
  });
  const send = () => reply(request("api/messages", { recipientUsername: sender, content: "hello" }));
  expect((await send()).status).toBe(404);
  const attachment = { name: "file.png", type: "image/png", size: 100, bucket: "dm-attachments" };
  for (const [owner, status] of [[sender, 400], [viewer, 404]] as const) {
    const response = await reply(request("api/messages", {
      recipientUsername: sender, attachments: [{ ...attachment, path: owner + "/file.png" }],
    }));
    expect(response.status).toBe(status);
  }
  expect(writes).toEqual([]);
  exists = true;
  const thread = await conversation(request("api/messages?with=" + sender));
  expect((await thread.json()).messages[0].sender.id).toBe(sender);
  expect((await markRead(request("api/messages", { with: sender }))).status).toBe(200);
  expect((await send()).status).toBe(201);
  expect(writes).toEqual([
    { read_at: expect.any(String) }, { read: true },
    { sender_id: viewer, recipient_id: sender, content: "hello", attachments: [] },
  ]);
});

it.each(["GET", "POST"] as const)("unsubscribes only from mentions via %s", async (method) => {
  vi.stubEnv("UNSUBSCRIBE_SECRET", "test");
  const changes: unknown[] = [];
  database((_, __, init) => {
    changes.push(JSON.parse(String(init?.body)));
    return new Response(null, { status: 204 });
  });
  const response = await unsubscribe[method](request("api/unsubscribe?kind=mention&token=" + createUnsubscribeToken(viewer)));
  expect(response.status).toBe(200);
  expect(changes).toEqual([{ email_mention_notifications: false }]);
  database(() => Response.json({ message: "write failed" }, { status: 400 }));
  const failure = await unsubscribe[method](request("api/unsubscribe?token=" + createUnsubscribeToken(viewer)));
  expect(failure.status).toBe(500);
});

it("distinguishes a failed login lookup from a missing code", async () => {
  let failed = true;
  database(() => failed ? Response.json({ message: "unavailable" }, { status: 400 }) : Response.json([]));
  const check = () => poll(request("api/auth/cli/poll", { code: "test", poll_secret: "test" }));
  expect((await check()).status).toBe(503);
  failed = false;
  expect(await (await check()).json()).toEqual({ status: "expired" });
});

it("redacts removed members in the workspace roster and invitation history", async () => {
  database(() => Response.json({
    members: [
      { email: "former@example.test", removed_at: "2026-01-01" },
      { email: "active@example.test", removed_at: null },
    ],
    invites: [
      { email: "Former@example.test", created_at: "2025-12-31" },
      { email: "former@example.test", created_at: "2026-01-01" },
      { email: "former@example.test", created_at: "2026-01-02" },
      { email: "pending@example.test", created_at: "2025-12-31" },
    ],
  }));
  const response = await workspaceDetail(new Request("https://example.test/api/workspaces/" + viewer), {
    params: Promise.resolve({ id: viewer }),
  });
  const detail = await response.json();
  expect(detail.members).toEqual([
    { email: null, removed_at: "2026-01-01" },
    { email: "active@example.test", removed_at: null },
  ]);
  expect(detail.invites.map((invite: { email: string | null }) => invite.email)).toEqual([
    null, null, "former@example.test", "pending@example.test",
  ]);
});

it.each([84, 365])("gives each of %i calendar dates its own heatmap cell", (rangeDays) => {
  for (const endDate of [new Date(2026, 3, 1), new Date(2026, 11, 1)]) {
    const { cells } = buildHeatmapGrid([], { rangeDays, endDate });
    const dates = cells.filter((cell) => cell.inRange);
    expect(dates).toHaveLength(rangeDays);
    expect(new Set(dates.map((cell) => cell.weekIndex * 7 + cell.dayIndex)).size).toBe(rangeDays);
  }
});

it("reports failed social writes to the caller", async () => {
  database(() => Response.json({ message: "write failed" }, { status: 400 }));
  const context = { params: Promise.resolve({ id: sender }) };
  expect((await readNotifications(request("notifications", { all: true }))).status).toBe(500);
  expect((await readNotifications(request("notifications", { ids: [sender] }))).status).toBe(500);
  expect((await removeKudos(request("kudos"), context)).status).toBe(500);
  expect((await removeReaction(request("reactions"), context)).status).toBe(500);
});

it("does not repeat suggested follows on concurrent onboarding retries", async () => {
  let completed = false;
  let follows = 0;
  database((table, params) => {
    if (table === "check_rate_limit") return Response.json({ allowed: true });
    if (table === "daily_usage") return Response.json([{ id: sender }]);
    if (table === "leaderboard_weekly") return Response.json([{ user_id: sender }]);
    if (table === "change_follow") {
      follows++;
      return Response.json(true);
    }
    const profile = { id: viewer, onboarding_completed: true };
    if (params.get("onboarding_completed") === "eq.false") {
      if (completed) return Response.json([]);
      completed = true;
      return Response.json([profile]);
    }
    return Response.json(profile);
  });
  const complete = () => updateProfile(request("users/me", { onboarding_completed: true }));
  const responses = await Promise.all([complete(), complete()]);
  expect(responses.map((r) => r.status)).toEqual([200, 200]);
  expect((await complete()).status).toBe(200);
  for (const [task] of vi.mocked(after).mock.calls) await task();
  expect(follows).toBe(1);
});

function countResponse(count: number) {
  return new Response(null, { headers: { "content-range": "*/" + count } });
}

it("shows the local New Year contribution and versions the card from the latest sync", async () => {
  vi.setSystemTime(new Date("2026-12-31T16:00:00Z"));
  const updated = new Date().toISOString();
  const feeds: object[] = [];
  database((table, params, init) => {
    if (table === "get_feed") feeds.push(JSON.parse(String(init?.body)));
    if (table === "users" && params.has("referred_by") && !params.has("is_public")) {
      return Response.json([{ username: "hidden_member", display_name: "Hidden member" }]);
    }
    if (init?.method === "HEAD") return countResponse(0);
    if (table === "users" && params.has("username")) {
      return Response.json({ id: sender, username: "sam", timezone: "Asia/Tokyo", is_public: true });
    }
    if (table === "get_user_usage_totals") return Response.json({ total_tokens: 12, total_cost: 42 });
    if (table === "calculate_user_streak") return Response.json(1);
    if (table === "profile_stats_snapshots") return Response.json([{ refreshed_at: updated }]);
    if (table === "daily_usage") {
      if (params.get("order") === "updated_at.desc") return Response.json([{ updated_at: updated }]);
      const dates = params.getAll("date");
      if (dates.includes("gte.2027-01-01") && dates.includes("lte.2027-12-31")) {
        return Response.json([{ date: "2027-01-01", cost_usd: 42 }]);
      }
    }
    return Response.json([]);
  });
  const html = renderToStaticMarkup(createElement(
    QueryClientProvider, { client: new QueryClient() },
    await ProfilePage({ params: Promise.resolve({ username: "sam" }) }),
  ));
  expect(feeds).toMatchObject([{ p_user_id: sender, p_type: "user" }]);
  expect(html).not.toContain("hidden_member");
  expect(html).toContain("January 1, 2027 — $42");
  expect(html).toContain("/api/stats/sam/image?v=" + encodeURIComponent(updated));
});

it("labels and bounds referral spending by the referrer's local New Year", async () => {
  vi.setSystemTime(new Date("2026-12-31T16:00:00Z"));
  database((_, params) => Response.json(params.has("date") ? [] : [
    { date: "2026-12-25", cost_usd: 1 },
    { date: "2026-12-26", cost_usd: 2 },
    { date: "2027-01-01", cost_usd: 4 },
    { date: "2027-01-02", cost_usd: 8 },
  ]));
  expect(await loadReferralSpend(viewer, "Asia/Tokyo")).toEqual({
    monthName: "January", weeklySpend: 6, monthlySpend: 4, totalSpend: 15,
  });
});

it("includes the local New Year in both CLI windows and compares the preceding week", async () => {
  vi.setSystemTime(new Date("2026-12-31T16:00:00Z"));
  vi.stubEnv("CLI_JWT_SECRET", "test");
  database((table, params) => {
    if (table === viewer) return Response.json({ id: viewer });
    if (table === "leaderboard_weekly" && params.get("user_id")) return Response.json([{ total_cost: "1" }]);
    if (table === "users") return Response.json({ username: "sam", timezone: "Asia/Tokyo" });
    if (table === "get_user_usage_totals") return Response.json({ total_output_tokens: 12 });
    if (table !== "daily_usage") return Response.json([]);
    const days = ["2026-12-04", "2026-12-05", "2026-12-19", "2026-12-26", "2027-01-01", "2027-01-02"];
    return Response.json(days.filter(date => params.getAll("date").every(filter =>
      filter.startsWith("gte.") ? date >= filter.slice(4) : date <= filter.slice(4)
    )).map(date => ({ date, cost_usd: 1, model_breakdown: [{ model: "test", cost_usd: 1 }] })));
  });
  const response = await dashboard(new Request("https://example.test", {
    headers: { authorization: "Bearer " + createCliToken(viewer, "sam") },
  }));
  const data = await response.json();
  expect(data).toMatchObject({ window_end: "2027-01-01", week_cost: 2, prev_week_cost: 1, leaderboard: { cost: 1 }, model_breakdown: [{ cost_usd: 2 }] });
  expect(data.daily.map((day: { date: string }) => day.date)).toEqual([
    "2026-12-05", "2026-12-19", "2026-12-26", "2027-01-01",
  ]);
});

it("includes tomorrow's local spend in lifetime totals and rejects partial admin history", async () => {
  vi.setSystemTime(new Date("2026-12-31T16:00:00Z"));
  let fail = false;
  database((table, params) => {
    if (table === "users") return countResponse(params.has("or") ? 1 : 101);
    if (!["admin_cumulative_spend", "admin_growth_metrics", "admin_model_usage_by_day"].includes(table)) {
      return Response.json([]);
    }
    const offset = Number(params.get("offset"));
    if (params.get("order") !== "date.asc" || (fail && offset)) {
      return Response.json({ message: "unavailable" }, { status: 400 });
    }
    return Response.json([
      { date: "2026-12-31", daily_total: 20, cumulative_total: 20, signups: 1, cumulative_users: 1 },
      { date: "2027-01-01", daily_total: 30, cumulative_total: 50, signups: 1, cumulative_users: 2 },
    ].slice(offset, offset + 1));
  });
  const render = async () => renderToStaticMarkup(
    createElement(QueryClientProvider, { client: new QueryClient() }, await AdminPage()),
  );
  const totals = await render();
  expect(totals).toContain("$50 logged");
  expect(totals).toContain(" 1 active today");
  expect(await (await modelUsage()).json()).toHaveLength(2);
  fail = true;
  const html = await render();
  expect(html).toContain("Spend history unavailable");
  expect(html).toContain("Signups unavailable");
  expect((await modelUsage()).status).toBe(500);
});

it("counts only the first seven signup dates for Ship Week", async () => {
  const dates = ["2026-03-01", "2026-03-02", "2026-03-03", "2026-03-04", "2026-03-08", "2026-03-09"];
  const earned: string[] = [];
  database((table, params, init) => {
    if (table === "users") return Response.json({ created_at: "2026-03-03T04:00:00Z", timezone: "America/Vancouver" });
    if (table === "daily_usage") {
      const filters = params.getAll("date");
      return countResponse(dates.filter((date) => filters.every((filter) =>
        filter.startsWith("gte.") ? date >= filter.slice(4) : date < filter.slice(3)
      )).length);
    }
    if (table === "user_achievements" && init?.body) {
      for (const row of JSON.parse(String(init.body))) earned.push(row.achievement_slug);
    }
    return Response.json([]);
  });
  await checkAndAwardAchievements(viewer, "usage");
  expect(earned).not.toContain("ship-week");
  dates.push("2026-03-05");
  await checkAndAwardAchievements(viewer, "usage");
  expect(earned).toContain("ship-week");
});

it.each([0.5, 2])("counts each crew row once with $%s beyond the first page", async (extra) => {
  const usage = Array.from({ length: 1000 }, (_, i) => ({ id: String(i + 1000), cost_usd: "0.999" }));
  usage.push({ id: "2000", cost_usd: String(extra) });
  const earned: string[] = [];
  database((table, params, init) => {
    if (table === "users") return countResponse(2);
    if (table === "daily_usage") {
      const cursor = params.get("id")?.slice(3) ?? "";
      const offset = Number(params.get("offset"));
      const page = usage.filter(row => row.id > cursor).slice(offset, offset + 1000);
      if (usage.length === 1001) usage.unshift({ id: "0999", cost_usd: "0.01" });
      return Response.json(page);
    }
    if (table === "user_achievements" && init?.body) {
      for (const row of JSON.parse(String(init.body))) earned.push(row.achievement_slug);
    }
    return Response.json([]);
  });
  await checkAndAwardAchievements(viewer, "referral");
  expect(earned.includes("crew-spend-1k")).toBe(extra >= 1);
});

it("keeps profile writes scoped to the current active account and its actual sync state", async () => {
  const writes: { params: URLSearchParams; body: object }[] = [];
  database((table, params, init) => {
    if (table === "check_rate_limit") return Response.json({ allowed: true });
    if (table === "daily_usage") return Response.json([]);
    if (table === "delete_straude_account") return Response.json(true);
    if (init?.method === "PATCH") {
      const body = JSON.parse(String(init.body));
      writes.push({ params, body });
      return Response.json({ id: viewer, ...body });
    }
    return Response.json(params.get("id") === "neq." + viewer ? [] : [{ id: viewer }]);
  });
  const patch = (fields: object) => updateProfile(request("users/me", fields));
  expect((await patch({ onboarding_completed: true })).status).toBe(409);
  for (const link of ["file:///local", "ftp://example.test"]) {
    expect((await patch({ link })).status).toBe(400);
  }
  expect(writes).toHaveLength(0);
  expect((await patch({ timezone: "", link: "https://example.test" })).status).toBe(200);
  expect(writes).toHaveLength(1);
  expect(writes[0].params.get("id")).toBe("eq." + viewer);
  expect(writes[0].params.get("deleted_at")).toBe("is.null");
  expect(writes[0].body).toMatchObject({ timezone: "UTC" });
  expect(await (await checkUsername(request("users/check-username?username=sam"))).json()).toMatchObject({ available: true });
  expect((await deleteProfile(request("users/me", {}))).status).toBe(400);
  expect((await deleteProfile(request("users/me", { username: null }))).status).toBe(200);
});

it("revalidates browser and CLI identity, distinguishing revoked access from an outage", async () => {
  vi.stubEnv("CLI_JWT_SECRET", "fixture");
  const db = database(() => Response.json([]));
  vi.spyOn(db.auth, "getClaims").mockResolvedValue({
    data: { claims: { sub: viewer } }, error: null,
  } as Awaited<ReturnType<typeof db.auth.getClaims>>);
  vi.mocked(db.auth.getUser).mockResolvedValue({ data: { user: null }, error: new AuthSessionMissingError() });
  expect(await getAuthIdentity()).toBeNull();

  const authorization = "Bearer " + createCliToken(viewer, null);
  const list = () => devices(new Request("https://example.test", { headers: { authorization } }));
  const identity = vi.spyOn(db.auth.admin, "getUserById");
  identity.mockRejectedValueOnce(new Error("offline"));
  expect((await list()).status).toBe(503);
  for (const [banned_until, status] of [["2999-01-01", 401], ["2000-01-01", 200]] as const) {
    identity.mockResolvedValueOnce({
      data: { user: { id: viewer, banned_until } }, error: null,
    } as Awaited<ReturnType<typeof identity>>);
    expect((await list()).status).toBe(status);
  }
});

it("keeps comment and kudos previews independent of a busier neighbor and join shape", async () => {
  const author = { username: "alex", avatar_url: null };
  const posts = ["busy", "quiet"].map(id => ({ id })) as FeedPostRow[];
  const db = database((_, params) => Response.json(posts.map(({ id }, index) => {
    const user = index ? author : [author];
    const comments = Array.from({ length: index ? 1 : 10 }, (_, i) => ({
      id: String(i), user, post_id: id, content: id, created_at: new Date((10 - index) * 1000 - i).toISOString(),
    }));
    return { id, kudos: [{ user }], comments: comments.slice(0, Number(params.get("comments.limit"))) };
  })));
  const rows = await enrichFeedPosts({ posts, userId: null, userScopedClient: db });
  expect(rows.map(row => row.recent_comments?.length)).toEqual([2, 1]);
  for (const row of rows) {
    expect(row.kudos_users).toEqual([author]);
    expect(row.recent_comments?.[0]?.user).toEqual(author);
  }
});

it("denies a private feed before fetching posts for a non-follower", async () => {
  const reads: string[] = [];
  database(table => {
    reads.push(table);
    return Response.json(table === "users" ? [{ id: sender, is_public: false }] : []);
  });
  expect((await feed(request("feed?type=user&user_id=" + sender))).status).toBe(403);
  expect(reads).toEqual(["users", "follows"]);
});

it("round trips tied leaderboard pages and keeps off-page rank in the requested region", async () => {
  const ids = ["a", "b", "c", "d"];
  const pages: number[] = [];
  database((table, params, init) => {
    if (!table.startsWith("leaderboard")) return Response.json([]);
    if (init?.method === "HEAD") return countResponse(params.get("region") === "eq.EU" ? ids.length : 99);
    if (params.has("user_id")) return Response.json([{ total_cost: 1 }]);
    const offset = Number(params.get("offset"));
    pages.push(offset);
    return Response.json(ids.slice(offset, offset + 2).map(user_id => ({ user_id, total_cost: 1 })));
  });
  const load = (cursor: string) => leaderboard(request("leaderboard?region=EU&limit=2&cursor=" + cursor));
  for (const cursor of ["offset--1", "offset-1.5", "offset-Infinity"]) {
    expect((await load(cursor)).status).toBe(400);
  }
  const first = await (await load("")).json();
  const second = await (await load(first.next_cursor)).json();
  expect(pages).toEqual([0, 2]);
  expect(first.user_rank).toBe(ids.length + 1);
  expect([...first.entries, ...second.entries].map(row => row.user_id)).toEqual(ids);
  ids.shift();
  const refreshed = await (await load("")).json();
  expect(refreshed.entries).toMatchObject(ids.slice(0, 2).map(user_id => ({ user_id })));
});

it("reports recent output on totals failure and schedules analytics only with consent", async () => {
  database(table => {
    if (table === "get_user_usage_totals") return Response.json({ message: "offline" }, { status: 400 });
    if (table === "posts") return Response.json([]);
    return Response.json([{ id: sender, created_at: new Date().toISOString(), output_tokens: 13, total_tokens: 51 }]);
  });
  for (const preference of ["essential", "all"] as const) {
    const headers = { cookie: COOKIE_CONSENT_COOKIE + "=" + serializeCookieConsent(preference) };
    const response = await usageStatus(new Request("https://example.test", { headers }));
    expect(await response.json()).toMatchObject({ has_usage: true, total_tokens: 13 });
    expect(after).toHaveBeenCalledTimes(preference === "all" ? 1 : 0);
  }
});

it("charges activation against a stable account quota only after consent", async () => {
  vi.stubGlobal("fetch", vi.fn());
  const subjects: string[] = [];
  database((_, __, init) => {
    subjects.push(JSON.parse(String(init?.body)).p_subject);
    return Response.json({ allowed: false, retry_after_seconds: 9 });
  });
  const send = (cookie: string) => activation(new Request("https://example.test", {
    method: "POST", headers: { cookie }, body: JSON.stringify({ event: "signup_started" }),
  }));
  expect((await send("")).status).toBe(204);
  const denied = await send(COOKIE_CONSENT_COOKIE + "=" + serializeCookieConsent("all"));
  expect(denied.status).toBe(429);
  expect(subjects).toEqual([viewer]);
});

it("keeps corrections source-specific and never treats a successful upload as analytics consent", async () => {
  vi.stubEnv("CLI_JWT_SECRET", "fixture");
  vi.stubEnv("STRAUDE_USAGE_V1_CUTOFF", undefined);
  vi.stubEnv("POSTHOG_API_KEY", "fixture");
  const capture = vi.fn(async () => new Response());
  vi.stubGlobal("fetch", capture);
  const date = new Date().toISOString().slice(0, 10);
  const corrections: boolean[] = [];
  const db = database((table, _, init) => {
    if (table === "check_rate_limit") return Response.json({ allowed: true });
    if (table !== "submit_usage_day_v2") return Response.json([]);
    const { p_entry } = JSON.parse(String(init?.body));
    corrections.push(p_entry.authoritative_correction === true);
    return Response.json({ date, status: "unchanged", result: {
      usage_id: "usage", post_id: "post", action: "updated",
    } });
  });
  vi.spyOn(db.auth.admin, "getUserById").mockResolvedValue({
    data: { user: { id: viewer } }, error: null,
  } as Awaited<ReturnType<typeof db.auth.admin.getUserById>>);
  for (const models of [["gpt-5"], ["gpt-5", "claude-sonnet-4"]]) {
    const response = await submitUsage(new NextRequest("https://example.test/api/usage/submit", {
      method: "POST", headers: { authorization: "Bearer " + createCliToken(viewer, null) },
      body: JSON.stringify({
        device_id: sender, source: "cli", collector: { codex: "ccusage-codex-v20", ccusage_version: CCUSAGE_MIN_VERSION },
        entries: [{ date, data: {
          date, models, inputTokens: 10, outputTokens: 20, totalTokens: 30,
          cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 1,
        } }],
      }),
    }));
    expect(response.status).toBe(200);
  }
  expect(corrections).toEqual([true, false]);
  expect(after).toHaveBeenCalledTimes(2);
  for (const [task] of vi.mocked(after).mock.calls) await task();
  expect(capture).not.toHaveBeenCalled();
});

it("counts each real usage row once across short pages and degrades safely on snapshot failure", async () => {
  const rows = [viewer, "a0000000-0000-4000-8000-000000000001", sender].map((user_id, i) => ({
    user_id, date: "2026-09-01", cost_usd: 2 ** i, total_tokens: 10, session_count: 1,
  }));
  let written: unknown;
  database((table, params, init) => {
    if (table === "daily_usage") {
      const offset = Number(params.get("offset"));
      return Response.json(rows.slice(offset, offset + 1), { headers: {
        "content-range": offset + "-" + offset + "/" + rows.length,
      } });
    }
    if (table === "admin_growth_metrics") return Response.json([]);
    if (init?.method === "POST") {
      written = JSON.parse(String(init.body)).stats;
      return new Response(null, { status: 201 });
    }
    return Response.json({ message: "unavailable" }, { status: 400 });
  });
  const stats = await refreshOpenStatsSnapshot();
  expect(stats).toMatchObject({ totalSpend: 5, totalTokens: 20, daysLogged: 2 });
  expect(written).toMatchObject({ totalSpend: stats.totalSpend });
  expect((await getOpenStatsForPage()).fetchedAt).toBeFalsy();
});

it.each(["comment", "mention", "post_mention"] as const)("surfaces rejected %s mail with provider deduplication", async type => {
  vi.stubEnv("UNSUBSCRIBE_SECRET", "fixture");
  const send = vi.fn().mockResolvedValue({ error: { message: "rejected" } });
  vi.mocked(getResend).mockReturnValue({ emails: { send } } as unknown as ReturnType<typeof getResend>);
  const idempotencyKey = type + "/" + viewer;
  await expect(sendNotificationEmail({
    type, idempotencyKey, actorUsername: "alex", recipientUserId: viewer, recipientEmail: "user@example.test",
    postId: sender, postTitle: null, content: "test",
  })).rejects.toThrow("rejected");
  expect(send).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ idempotencyKey }));
});

it("returns only signed links to the sender's private attachments", async () => {
  const path = sender + "/photo.png";
  const file = { name: "photo.png", bucket: "dm-attachments", size: 24, type: "image/png", path };
  database(() => Response.json([{ path, signedURL: "/photo.png?token=fixture", error: null }]));
  const signed = await buildSignedMessageAttachments([file, { ...file, path: viewer + "/photo.png" }], sender);
  expect(signed).toHaveLength(1);
  expect(new URL(signed[0].url).searchParams.get("token")).toBe("fixture");
});

it("distinguishes unavailable profile and recap data from a real empty week", async () => {
  let offline = true;
  const db = database(() => offline
    ? Response.json({ message: "unavailable" }, { status: 400 })
    : Response.json([]));
  const recap = () => getRecapData(db, viewer, "alex", true, "week");
  expect(renderToStaticMarkup(await SettingsPage())).toContain('role="alert"');
  await expect(recap()).rejects.toThrow();
  offline = false;
  expect(await recap()).toMatchObject({ primary_model: "", active_days: 0, total_cost: 0 });
});

it("shows a restricted profile without reading private activity", async () => {
  const reads = new Set<string>();
  const selections: string[] = [];
  database((table, params) => {
    reads.add(table);
    if (table === "users") selections.push(params.get("select") ?? "");
    return Response.json(table === "users" ? { id: sender, username: "sam", is_public: false } : []);
  });
  const page = await ProfilePage({ params: Promise.resolve({ username: "sam" }) });
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, page));
  expect(html).toContain("sam");
  const response = await readProfile(request("users/sam"), { params: Promise.resolve({ username: "sam" }) });
  expect(response.status).toBe(403);
  for (const fields of selections) {
    expect(fields).toContain("is_public");
    expect(fields).not.toMatch(/\*|email/);
  }
  for (const table of ["daily_usage", "get_feed", "get_user_usage_totals"]) expect(reads).not.toContain(table);
});

it("checks file content and the actual stored size even when a browser omits the media type", async () => {
  const { default: convert } = await import("heic-convert");
  const storage: string[] = [];
  database(table => {
    if (table === "check_rate_limit") return Response.json({ allowed: true });
    storage.push(table);
    return Response.json({ Key: table });
  });
  const send = (file: File) => {
    const form = new FormData();
    form.set("file", file);
    const req = new NextRequest("https://example.test/api/upload?bucket=avatars", { method: "POST" });
    vi.spyOn(req, "formData").mockResolvedValue(form);
    return upload(req);
  };
  const image = new File(["0000ftypheic"], "picture.HEIC");
  expect((await send(new File(["invalid"], "photo.png", { type: "image/png" }))).status).toBe(400);
  vi.mocked(convert).mockResolvedValueOnce(new ArrayBuffer(5 * 1024 * 1024 + 1));
  expect((await send(image)).status).toBe(400);
  expect(storage).toHaveLength(0);
  vi.mocked(convert).mockResolvedValueOnce(new ArrayBuffer(30));
  expect(await (await send(image)).json()).toMatchObject({ type: "image/jpeg", size: 30 });
  expect(storage).toHaveLength(1);
});

it("preserves explicit destinations across sign-in, retry and onboarding", async () => {
  const db = database(table => Response.json(table === "users"
    ? { username: "sam", timezone: "UTC", onboarding_completed: false } : []));
  const target = "/cli/verify?code=1234";
  const next = new URLSearchParams({ next: target });
  const redirectTo = async (query: string) => new URL((await callback(request("callback?" + query))).headers.get("location")!);
  expect((await redirectTo(String(next))).searchParams.get("next")).toBe(target);
  vi.spyOn(db.auth, "exchangeCodeForSession").mockResolvedValue({
    data: { user: { id: viewer }, session: { user: { id: viewer } } }, error: null,
  } as Awaited<ReturnType<typeof db.auth.exchangeCodeForSession>>);
  expect((await redirectTo("code=test")).pathname).toBe("/onboarding");
  expect((await redirectTo("code=test&" + next)).href).toBe("https://example.test" + target);
  const usage = await UsagePage({ searchParams: Promise.resolve({ range: "7", metric: "tokens" }) });
  expect(usage.props).toMatchObject({ initialWindowDays: 7, initialMetric: "tokens" });
  vi.mocked(db.auth.getUser).mockResolvedValue({ data: { user: null }, error: new AuthSessionMissingError() });
  for (const page of [NotificationsPage, SettingsPage]) {
    await expect(page()).rejects.toMatchObject({ digest: expect.stringContaining("/login") });
  }
});

it("treats wildcard characters as literals across all public search fields", async () => {
  const queries: URLSearchParams[] = [];
  database((_, params) => {
    queries.push(params);
    return Response.json([]);
  });
  for (const literal of ["_", "%"]) {
    const q = "sam" + literal + "1";
    expect((await searchUsers(request("search?" + new URLSearchParams({ q })))).status).toBe(200);
    const query = queries.at(-1)!;
    expect(query.get("is_public")).toBe("eq.true");
    const patterns = [...query.get("or")!.matchAll(/\.ilike\.("[^"]+")/g)];
    expect(patterns.length).toBeGreaterThan(0);
    for (const [, pattern] of patterns) expect(JSON.parse(pattern)).toBe("%sam\\" + literal + "1%");
  }
});
