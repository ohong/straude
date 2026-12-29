import { loadAllPages } from "@/lib/data/all-pages";
import { NextResponse, type NextRequest } from "next/server";
import { getServiceClient } from "@/lib/supabase/service";
import { getResend } from "@/lib/email/resend";
import { createUnsubscribeToken } from "@/lib/email/unsubscribe";
import NudgeEmail from "@/lib/email/nudge-email";

/**
 * Cron job: send a single nudge email to users who signed up ~24 hours ago
 * but have never pushed usage data.
 *
 * Protected by CRON_SECRET (standard Vercel cron pattern).
 * Runs hourly; queries a 23-25h window so each user is caught exactly once.
 */
export async function GET(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  const expected = process.env.CRON_SECRET;

  if (!expected || authHeader !== `Bearer ${expected}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const resend = getResend();
  if (!resend) {
    return NextResponse.json(
      { error: "RESEND_API_KEY not configured" },
      { status: 500 },
    );
  }

  if (!process.env.UNSUBSCRIBE_SECRET) {
    return NextResponse.json(
      { error: "UNSUBSCRIBE_SECRET not configured" },
      { status: 500 },
    );
  }

  const db = getServiceClient();
  const now = new Date();
  const windowStart = new Date(now.getTime() - 25 * 60 * 60 * 1000);
  const windowEnd = new Date(now.getTime() - 23 * 60 * 60 * 1000);

  // Find users who:
  // 1. Signed up between 23-25 hours ago
  // 2. Have email_notifications enabled
  // 3. Have not already been nudged (inactive_nudge_sent_at IS NULL)
  // 4. Have NO rows in daily_usage
  const { data: candidates, error: queryError } = await loadAllPages((start, end) =>
    db.from("users")
      .select("id, username, daily_usage(id)")
      .limit(1, { referencedTable: "daily_usage" })
      .eq("email_notifications", true)
      .is("inactive_nudge_sent_at", null)
      .gte("created_at", windowStart.toISOString())
      .lte("created_at", windowEnd.toISOString())
      .order("id")
      .range(start, end),
  );

  if (queryError) {
    return NextResponse.json(
      { error: `Query failed: ${queryError.message}` },
      { status: 500 },
    );
  }

  if (!candidates || candidates.length === 0) {
    return NextResponse.json({ sent: 0, skipped: 0 });
  }

  const eligibleUsers = candidates.filter((u) => u.daily_usage?.length === 0);

  if (eligibleUsers.length === 0) {
    return NextResponse.json({ sent: 0, skipped: candidates.length });
  }

  const appUrl = (
    process.env.NEXT_PUBLIC_APP_URL ?? "https://straude.com"
  ).replace(/\/+$/, "");
  const fromEmail =
    process.env.RESEND_FROM_EMAIL ?? "notifications@straude.com";

  const resendClient = resend;
  const NUDGE_CONCURRENCY = 5;
  let sent = 0;
  const errors: string[] = [];
  let nextIndex = 0;

  async function processUser(user: (typeof eligibleUsers)[number]) {
    // Atomically claim this user so concurrent or overlapping hourly cron runs
    // cannot send duplicate nudge emails.
    const { data: claimed, error: claimError } = await db
      .from("users")
      .update({ inactive_nudge_sent_at: new Date().toISOString() })
      .eq("id", user.id)
      .is("inactive_nudge_sent_at", null)
      .select("id")
      .maybeSingle();

    if (claimError) {
      errors.push(`${user.id}: claim failed: ${claimError.message}`);
      return;
    }
    if (!claimed) {
      return;
    }

    // Fetch email from Supabase Auth admin API
    const { data: authData } = await db.auth.admin.getUserById(user.id);
    const email = authData?.user?.email;
    if (!email) {
      await db.from("users").update({ inactive_nudge_sent_at: null }).eq("id", user.id);
      errors.push(`${user.id}: no email found`);
      return;
    }

    const displayName = user.username ?? "there";
    const profileUrl = user.username
      ? `${appUrl}/u/${user.username}`
      : `${appUrl}/settings`;
    const unsubscribeToken = createUnsubscribeToken(user.id);
    const unsubscribeUrl = `${appUrl}/api/unsubscribe?token=${unsubscribeToken}`;

    try {
      const { error: deliveryError } = await resendClient.emails.send({
        from: `Straude <${fromEmail}>`,
        replyTo: "hey@straude.com",
        to: email,
        subject: "Your streak is waiting",
        react: NudgeEmail({
          username: displayName,
          profileUrl,
          unsubscribeUrl,
        }),
        headers: {
          "List-Unsubscribe": `<${unsubscribeUrl}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
        tags: [{ name: "type", value: "nudge-inactive" }],
      }, { idempotencyKey: `nudge-inactive/${user.id}` });
      if (deliveryError) throw new Error(deliveryError.message);
      sent++;
    } catch (err) {
      // Release the claim so a subsequent run can retry delivery.
      await db.from("users").update({ inactive_nudge_sent_at: null }).eq("id", user.id);
      errors.push(
        `${user.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async function worker() {
    while (nextIndex < eligibleUsers.length) {
      const index = nextIndex;
      nextIndex += 1;
      await processUser(eligibleUsers[index]!);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(NUDGE_CONCURRENCY, eligibleUsers.length) }, () => worker()),
  );

  return NextResponse.json({
    sent,
    skipped: candidates.length - eligibleUsers.length,
    errors: errors.length > 0 ? errors : undefined,
  });
}
