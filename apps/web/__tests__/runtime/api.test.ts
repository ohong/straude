import { GET as usageStatus } from "@/app/api/usage/status/route";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ProfilePage from "@/app/(app)/u/[username]/page";
import AdminPage from "@/app/admin/page";
import { GET as modelUsage } from "@/app/api/admin/model-usage/route";
import { loadReferralSpend } from "@/app/(landing)/join/[username]/spend";
import { GET as dashboard } from "@/app/api/cli/dashboard/route";
import { createCliToken } from "@/lib/api/cli-auth";
import { PATCH as updateProfile } from "@/app/api/users/me/route";
import { PATCH as readNotifications } from "@/app/api/notifications/route";
import { DELETE as removeKudos } from "@/app/api/posts/[id]/kudos/route";
import { GET as postComments } from "@/app/api/posts/[id]/comments/route";
import { DELETE as removeReaction } from "@/app/api/comments/[id]/reactions/route";
import { after } from "@/lib/utils/after";
import { checkAndAwardAchievements } from "@/lib/achievements";
import { createClient as createSupabase } from "@supabase/supabase-js";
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

vi.mock("@/lib/admin", () => ({ isAdmin: () => true }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ getServiceClient: vi.fn() }));
vi.mock("@/lib/utils/after", () => ({ after: vi.fn() }));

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
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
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
  database((table, params, init) => {
    if (init?.method === "HEAD") return countResponse(0);
    if (table === "users" && params.has("username")) {
      return Response.json({ id: viewer, username: "sam", timezone: "Asia/Tokyo", is_public: true });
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
  const html = renderToStaticMarkup(await ProfilePage({ params: Promise.resolve({ username: "sam" }) }));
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

it.each([
  ["", 0],
  ["straude_cookie_consent=v1-essential", 0],
  ["straude_cookie_consent=v1-all", 1],
] as const)("only reads first sync time with analytics consent (%s)", async (cookie, expected) => {
  let firstSyncReads = 0;
  database((table, params) => {
    if (table === "daily_usage") {
      if (params.get("order") === "created_at.asc") firstSyncReads++;
      return Response.json([{ id: "usage", created_at: new Date().toISOString() }]);
    }
    if (table === "get_user_usage_totals") return Response.json({ total_tokens: 23 });
    return Response.json([{ id: "post" }]);
  });
  const response = await usageStatus(new Request("https://example.test", { headers: { cookie } }));
  expect(await response.json()).toMatchObject({ total_tokens: 23, latest_post_url: "/post/post" });
  expect(firstSyncReads).toBe(expected);
  expect(after).toHaveBeenCalledTimes(expected);
});

it("includes the local New Year in both CLI windows and compares the preceding week", async () => {
  vi.setSystemTime(new Date("2026-12-31T16:00:00Z"));
  vi.stubEnv("CLI_JWT_SECRET", "test");
  let leaderboardReads = 0;
  database((table, params, init) => {
    if (table === viewer) return Response.json({ id: viewer });
    if (table === "leaderboard_weekly") {
      leaderboardReads++;
      if (params.get("user_id")) return Response.json([{ total_cost: "1" }]);
      if (!params.has("or")) return countResponse(10);
      if (params.get("order") === "total_cost.asc,user_id.desc" && params.get("limit") === "2") {
        const exact = new Headers(init?.headers).get("prefer")?.includes("count=exact");
        return Response.json([{ username: "tie", total_cost: "1" }, { username: "higher", total_cost: "2" }], {
          headers: { "content-range": exact ? "0-1/6" : "0-1/*" },
        });
      }
      return Response.json([]);
    }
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
  expect(data.leaderboard).toMatchObject({
    rank: 7, total_users: 10,
    above: [{ username: "higher", rank: 5 }, { username: "tie", rank: 6 }],
  });
  expect(leaderboardReads).toBe(4);
  expect(data.daily.map((day: { date: string }) => day.date)).toEqual([
    "2026-12-05", "2026-12-19", "2026-12-26", "2027-01-01",
  ]);
});

it("includes tomorrow's local spend in lifetime totals and rejects partial admin history", async () => {
  vi.setSystemTime(new Date("2026-12-31T16:00:00Z"));
  let fail = false;
  database((table, params) => {
    if (table === "users") return countResponse(1);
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
  expect(await render()).toContain("$50 logged");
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
