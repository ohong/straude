import { getServiceClient } from "@/lib/supabase/service";
import { fromMicrodollars, toMicrodollars } from "@/lib/usage-view";
import { getResend } from "./resend";
import { createUnsubscribeToken } from "./unsubscribe";
import WeeklyDigestEmail from "./weekly-digest-email";

interface WeeklyDigestResult {
  dryRun: boolean;
  sent: number;
  skipped: number;
  eligible: number;
  errors?: string[];
  weeklySpend: string;
  leaderboard: { rank: number; username: string; spend: string }[];
  /** Sample of eligible usernames (first 10) for dry-run inspection */
  preview?: string[];
}

const PAGE_SIZE = 1_000;
const USAGE_ID_CHUNK_SIZE = 100;

async function getWeeklyLeaderboard(db: ReturnType<typeof getServiceClient>) {
  const rankings: { userId: string; username: string; spendMicro: number }[] = [];
  let totalSpendMicro = 0;
  let lastUserId: string | undefined;

  while (true) {
    const query = db
      .from("leaderboard_weekly")
      .select("user_id, username, total_cost")
      .order("user_id", { ascending: true })
      .limit(PAGE_SIZE);
    const { data, error } = await (lastUserId ? query.gt("user_id", lastUserId) : query);
    if (error) throw new Error(`Unable to load weekly leaderboard: ${error.message}`);
    if (data.length === 0) break;

    for (const row of data) {
      const spendMicro = toMicrodollars(row.total_cost);
      totalSpendMicro += spendMicro;
      rankings.push({
        userId: row.user_id,
        username: row.username ?? "anonymous",
        spendMicro,
      });
    }
    lastUserId = data.at(-1)!.user_id;
  }

  const entries = rankings
    .sort((a, b) => b.spendMicro - a.spendMicro || (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0))
    .slice(0, 5)
    .map(({ username, spendMicro }, index) => ({
      rank: index + 1,
      username,
      spend: `$${fromMicrodollars(spendMicro).toLocaleString("en-US", { maximumFractionDigits: 0 })}`,
    }));

  return { entries, totalSpend: fromMicrodollars(totalSpendMicro) };
}

async function loadCandidates(db: ReturnType<typeof getServiceClient>) {
  const candidates: { id: string; username: string | null }[] = [];
  let lastId: string | undefined;
  while (true) {
    const query = db
      .from("users")
      .select("id, username")
      .eq("email_notifications", true)
      .order("id", { ascending: true })
      .limit(PAGE_SIZE);
    const { data, error } = await (lastId ? query.gt("id", lastId) : query);
    if (error) throw new Error(`Unable to load digest candidates: ${error.message}`);
    if (data.length === 0) return candidates;

    candidates.push(...data);
    lastId = data.at(-1)!.id;
  }
}

async function loadUsersWithUsage(db: ReturnType<typeof getServiceClient>, userIds: string[]) {
  const usersWithUsage = new Set<string>();
  for (let start = 0; start < userIds.length; start += USAGE_ID_CHUNK_SIZE) {
    const chunk = userIds.slice(start, start + USAGE_ID_CHUNK_SIZE);
    let lastId: string | undefined;
    while (true) {
      const query = db
        .from("daily_usage")
        .select("id, user_id")
        .in("user_id", chunk)
        .order("id", { ascending: true })
        .limit(PAGE_SIZE);
      const { data, error } = await (lastId ? query.gt("id", lastId) : query);
      if (error) throw new Error(`Unable to load digest eligibility: ${error.message}`);
      if (data.length === 0) break;

      for (const row of data) usersWithUsage.add(row.user_id);
      lastId = data.at(-1)!.id;
    }
  }
  return usersWithUsage;
}

/**
 * Send (or dry-run) the weekly digest email to all unactivated users
 * with email_notifications enabled.
 *
 * This is a ONE-TIME activation blast, not a recurring cron.
 * Always dry-run first to inspect the data before sending.
 */
export async function sendWeeklyDigest(
  dryRun: boolean,
): Promise<WeeklyDigestResult> {
  const db = getServiceClient();

  // Get weekly leaderboard data
  const { entries: leaderboard, totalSpend } = await getWeeklyLeaderboard(db);
  const weeklySpend = `$${Math.round(totalSpend).toLocaleString("en-US")}`;

  const candidates = await loadCandidates(db);
  const usersWithUsage = await loadUsersWithUsage(db, candidates.map((user) => user.id));
  const eligibleUsers = candidates.filter((u) => !usersWithUsage.has(u.id));

  if (eligibleUsers.length === 0) {
    return {
      dryRun,
      sent: 0,
      skipped: candidates.length,
      eligible: 0,
      weeklySpend,
      leaderboard,
    };
  }

  // Dry run: return what would happen without sending
  if (dryRun) {
    return {
      dryRun: true,
      sent: 0,
      skipped: candidates.length - eligibleUsers.length,
      eligible: eligibleUsers.length,
      weeklySpend,
      leaderboard,
      preview: eligibleUsers.slice(0, 10).map((u) => u.username ?? u.id),
    };
  }

  // --- Actual send ---
  const resend = getResend();
  if (!resend) throw new Error("RESEND_API_KEY not configured");
  if (!process.env.UNSUBSCRIBE_SECRET)
    throw new Error("UNSUBSCRIBE_SECRET not configured");

  const appUrl = (
    process.env.NEXT_PUBLIC_APP_URL ?? "https://straude.com"
  ).replace(/\/+$/, "");
  const fromEmail =
    process.env.RESEND_FROM_EMAIL ?? "notifications@straude.com";
  const leaderboardUrl = `${appUrl}/leaderboard`;

  // Use ISO date for idempotency
  const weekDate = new Date().toISOString().split("T")[0];

  let sent = 0;
  const errors: string[] = [];

  for (const user of eligibleUsers) {
    const { data: authData } = await db.auth.admin.getUserById(user.id);
    const email = authData?.user?.email;
    if (!email) {
      errors.push(`${user.id}: no email found`);
      continue;
    }

    const displayName = user.username ?? "there";
    const unsubscribeToken = createUnsubscribeToken(user.id);
    const unsubscribeUrl = `${appUrl}/api/unsubscribe?token=${unsubscribeToken}`;

    try {
      const { error: deliveryError } = await resend.emails.send({
        from: `Straude <${fromEmail}>`,
        replyTo: "hey@straude.com",
        to: email,
        subject: `This week on Straude: ${weeklySpend} logged`,
        react: WeeklyDigestEmail({
          username: displayName,
          leaderboard,
          leaderboardUrl,
          unsubscribeUrl,
        }),
        headers: {

          "List-Unsubscribe": `<${unsubscribeUrl}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
        tags: [{ name: "type", value: "weekly-digest" }],
      }, { idempotencyKey: `weekly-digest/${user.id}/${weekDate}` });
      if (deliveryError) throw new Error(deliveryError.message);
      sent++;
    } catch (err) {
      errors.push(
        `${user.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  return {
    dryRun: false,
    sent,
    skipped: candidates.length - eligibleUsers.length,
    eligible: eligibleUsers.length,
    errors: errors.length > 0 ? errors : undefined,
    weeklySpend,
    leaderboard,
  };
}
