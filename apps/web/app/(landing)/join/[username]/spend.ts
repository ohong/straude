import { cache } from "react";
import { getServiceClient } from "@/lib/supabase/service";
import { fromMicrodollars, toMicrodollars } from "@/lib/usage-view";

export const loadReferralSpend = cache(async (userId: string) => {
  const db = getServiceClient();
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const monthStart = today.slice(0, 7) + "-01";
  const monthName = now.toLocaleString("en-US", { month: "long", timeZone: "UTC" });
  now.setUTCDate(now.getUTCDate() - 6);
  const weekStart = now.toISOString().slice(0, 10);

  let total = 0;
  let weekly = 0;
  let monthly = 0;
  let lastDate: string | undefined;
  while (true) {
    const query = db.from("daily_usage").select("date, cost_usd")
      .eq("user_id", userId).order("date").limit(1_000);
    const { data, error } = await (lastDate ? query.gt("date", lastDate) : query);
    if (error) throw new Error("Unable to load referral spend: " + error.message);
    if (!data.length) break;
    for (const row of data) {
      const cost = toMicrodollars(row.cost_usd);
      total += cost;
      if (row.date >= weekStart && row.date <= today) weekly += cost;
      if (row.date >= monthStart) monthly += cost;
    }
    lastDate = data.at(-1)!.date;
  }

  return {
    monthName,
    weeklySpend: fromMicrodollars(weekly),
    monthlySpend: fromMicrodollars(monthly),
    totalSpend: fromMicrodollars(total),
  };
});
