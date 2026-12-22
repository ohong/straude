import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { loadAllPages } from "@/lib/data/all-pages";
import { isAdmin } from "@/lib/admin";
import { getServiceClient } from "@/lib/supabase/service";
import { firstRelation } from "@/lib/utils/first-relation";
import { calendarSeries } from "./components/calendarSeries";
import { StatCard } from "./components/StatCard";
import { NorthStarChart } from "./components/NorthStarChart";
import { TopUsersTable } from "./components/TopUsersTable";
import { ActivationFunnel } from "./components/ActivationFunnel";
import { GrowthMetrics } from "./components/GrowthMetrics";
import { CohortRetention } from "./components/CohortRetention";
import { ModelUsageChart } from "./components/ModelUsageChart";
import { ModelShareChart } from "./components/ModelShareChart";
import { CodexGrowthCharts } from "./components/CodexGrowthCharts";
import { UsageValueConcentration } from "./components/UsageValueConcentration";
import { TimeToFirstSync } from "./components/TimeToFirstSync";
import { PromptInbox } from "./components/PromptInbox";
import { UsersByCountry } from "./components/UsersByCountry";
import { CompanySuggestionsInbox } from "./components/CompanySuggestionsInbox";
import { UserSignupsChart } from "./components/UserSignupsChart";

type SpendRow = {
  date: string;
  daily_total: number | string;
  cumulative_total: number | string;
};
type TopUserRow = {
  total_spend: number | string;
  total_tokens: number | string;
  usage_days: number | string;
} & Record<string, unknown>;
type FunnelRow = { stage: string; count: number | string };
type GrowthRow = { date: string; signups: number | string; cumulative_users: number | string };
type PromptInboxRow = {
  id: string;
  prompt: string;
  is_anonymous: boolean;
  status: "new" | "accepted" | "in_progress" | "rejected" | "shipped";
  is_hidden: boolean;
  created_at: string;
  user: Array<{ username: string | null; display_name: string | null }> | null;
};
type TopUsersTableRow = {
  user_id: string;
  username: string;
  avatar_url: string | null;
  total_spend: number;
  total_tokens: number;
  usage_days: number;
  last_active: string;
  signed_up: string;
};
type CompanySuggestionInboxRow = {
  id: string;
  company_name: string;
  company_url: string;
  policy_description: string;
  source_url: string;
  status: "new" | "accepted" | "rejected" | "published";
  is_hidden: boolean;
  created_at: string;
  user: Array<{ username: string | null; display_name: string | null }> | null;
};

function unavailable(label: string) {
  return <p className="admin-card p-4 text-sm">{label} unavailable.</p>;
}

export default async function AdminPage() {
  const authClient = await createClient();
  const { data: { user } } = await authClient.auth.getUser();
  if (!user || !isAdmin(user.id)) redirect("/feed");

  const supabase = getServiceClient();

  const nowDate = new Date();
  const today = nowDate.toISOString().slice(0, 10);
  const weekStart = new Date(nowDate.getTime() - 6 * 86400000)
    .toISOString()
    .slice(0, 10);

  // Count parent users with matching usage, excluding the seed UUID prefix.
  const countActive = (start: string) => supabase
    .from("users")
    .select("id,daily_usage!inner()", { count: "exact", head: true })
    .or("id.lt.a0000000-0000-4000-8000-000000000000,id.gt.a0000000-0000-4000-8000-ffffffffffff")
    .gte("daily_usage.date", start)
    .lte("daily_usage.date", today);

  const [
    spendRes,
    usersRes,
    funnelRes,
    growthRes,
    dauRes,
    wauRes,
    promptsRes,
    companySuggestionsRes,
  ] = await Promise.all([
    loadAllPages((start, end) => supabase.rpc("admin_cumulative_spend").order("date").range(start, end)),
    supabase.rpc("admin_top_users", { p_limit: 20 }),
    supabase.rpc("admin_activation_funnel"),
    loadAllPages((start, end) => supabase.rpc("admin_growth_metrics").order("date").range(start, end)),
    countActive(today),
    countActive(weekStart),
    supabase
      .from("prompt_submissions")
      .select(
        "id,prompt,is_anonymous,status,is_hidden,created_at,user:users!prompt_submissions_user_id_fkey(username,display_name)"
      )
      .order("created_at", { ascending: false })
      .limit(200),
    supabase
      .from("company_suggestions")
      .select(
        "id,company_name,company_url,policy_description,source_url,status,is_hidden,created_at,user:users!company_suggestions_user_id_fkey(username,display_name)"
      )
      .order("created_at", { ascending: false })
      .limit(200),
  ]);

  const spendRows = ((spendRes.data ?? []) as SpendRow[]).map((row) => ({
    date: row.date,
    daily_total: Number(row.daily_total),
    cumulative_total: Number(row.cumulative_total),
  }));

  const spendData = calendarSeries(spendRows, today, Infinity, (date, previous) => ({
    date, daily_total: 0, cumulative_total: previous?.cumulative_total ?? 0,
  }));

  const topUsers: TopUsersTableRow[] = ((usersRes.data ?? []) as TopUserRow[]).map((row) => ({
    ...row,
    total_spend: Number(row.total_spend),
    total_tokens: Number(row.total_tokens),
    usage_days: Number(row.usage_days),
  })) as TopUsersTableRow[];

  const funnelData = ((funnelRes.data ?? []) as FunnelRow[]).map((row) => ({
    stage: row.stage,
    count: Number(row.count),
  }));

  const growthRows = ((growthRes.data ?? []) as GrowthRow[]).map((row) => ({
    date: row.date,
    signups: Number(row.signups),
    cumulative_users: Number(row.cumulative_users),
  }));

  const growthData = calendarSeries(growthRows, today, Infinity, (date, previous) => ({
    date, signups: 0, cumulative_users: previous?.cumulative_users ?? 0,
  }));

  const totalSpend = spendRows.at(-1)?.cumulative_total ?? 0;
  const totalUsers =
    funnelData.find((stage) => stage.stage === "signed_up")?.count ?? 0;

  const dau = dauRes.error ? null : dauRes.count;
  const wau = wauRes.error ? null : wauRes.count;

  const activated =
    funnelData.find((stage) => stage.stage === "first_usage")?.count ?? 0;
  const unactivated = totalUsers - activated;
  const inactive = wau === null || funnelRes.error ? null : activated - wau;

  // WoW spend growth: compare last 7 days vs prior 7 days
  const now = nowDate.getTime();
  const thisWeekSpend = spendData
    .filter((r: { date: string; daily_total: number }) => {
      const t = new Date(r.date).getTime();
      return t > now - 7 * 86400000;
    })
    .reduce((s: number, r: { daily_total: number }) => s + r.daily_total, 0);
  const lastWeekSpend = spendData
    .filter((r: { date: string; daily_total: number }) => {
      const t = new Date(r.date).getTime();
      return t > now - 14 * 86400000 && t <= now - 7 * 86400000;
    })
    .reduce((s: number, r: { daily_total: number }) => s + r.daily_total, 0);
  const wowGrowth =
    lastWeekSpend > 0
      ? ((thisWeekSpend - lastWeekSpend) / lastWeekSpend) * 100
      : null;

  const companySuggestionRows = ((companySuggestionsRes.data ?? []) as CompanySuggestionInboxRow[]).map((row) => ({
    id: row.id,
    company_name: row.company_name,
    company_url: row.company_url,
    policy_description: row.policy_description,
    source_url: row.source_url,
    status: row.status,
    is_hidden: row.is_hidden,
    created_at: row.created_at,
    user: firstRelation(row.user),
  }));

  const promptRows = ((promptsRes.data ?? []) as PromptInboxRow[]).map((row) => ({
    id: row.id,
    prompt: row.prompt,
    is_anonymous: row.is_anonymous,
    status: row.status,
    is_hidden: row.is_hidden,
    created_at: row.created_at,
    user: firstRelation(row.user),
  }));

  const spendFormatted = totalSpend.toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });

  return (
    <div className="space-y-6">
      {!spendRes.error && !funnelRes.error && dau !== null && (
        <p className="text-sm" style={{ color: "var(--admin-fg-secondary)" }}>
          ${spendFormatted} logged across {totalUsers} users. {dau} active today.
        </p>
      )}

      {/* Stat cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <StatCard label="Total Spend" value={spendRes.error ? "Unavailable" : `$${spendFormatted}`} />
        <StatCard label="Total Users" value={funnelRes.error ? "Unavailable" : String(totalUsers)} />
        <StatCard label="DAU" value={dau === null ? "Unavailable" : String(dau)} />
        <StatCard label="WAU" value={wau === null ? "Unavailable" : String(wau)} />
        <StatCard
          label="Spend WoW"
          value={spendRes.error ? "Unavailable" : wowGrowth !== null ? `${wowGrowth >= 0 ? "+" : ""}${wowGrowth.toFixed(0)}%` : "\u2014"}
        />
      </div>

      {/* Activation leaks */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        <StatCard label="Unactivated" value={funnelRes.error ? "Unavailable" : String(unactivated)} />
        <StatCard label="Inactive 7d" value={inactive === null ? "Unavailable" : String(inactive)} />
        <StatCard
          label="Activation Rate"
          value={funnelRes.error ? "Unavailable" : totalUsers > 0 ? `${Math.round((activated / totalUsers) * 100)}%` : "\u2014"}
        />
        <StatCard
          label="Active share (7d)"
          value={funnelRes.error || wau === null ? "Unavailable" : activated > 0 ? `${Math.round((wau / activated) * 100)}%` : "\u2014"}
        />
      </div>

      {/* North Star chart */}
      {spendRes.error ? unavailable("Spend history") : <NorthStarChart data={spendData} />}

      {/* Model usage section */}
      <div className="space-y-3">
        <ModelUsageChart />
        <ModelShareChart />
        <CodexGrowthCharts />
      </div>

      {/* User Signups */}
      {growthRes.error ? unavailable("Signups") : <UserSignupsChart data={growthData} />}

      {/* Funnel + Growth side by side */}
      <div className="grid gap-3 lg:grid-cols-2">
        {funnelRes.error ? unavailable("Activation funnel") : <ActivationFunnel data={funnelData} />}
        {growthRes.error ? unavailable("User growth") : <GrowthMetrics data={growthData} />}
      </div>

      {/* Cohort Retention — loads client-side */}
      <CohortRetention />

      {/* Usage Value Concentration + Time to First Sync — load client-side */}
      <div className="grid gap-3 lg:grid-cols-2">
        <UsageValueConcentration />
        <TimeToFirstSync />
      </div>

      {/* Users by Country */}
      <UsersByCountry />

      {promptsRes.error ? unavailable("Prompt inbox") : <PromptInbox initialPrompts={promptRows} />}

      {companySuggestionsRes.error ? unavailable("Company suggestions") : <CompanySuggestionsInbox initialSuggestions={companySuggestionRows} />}

      {/* Top users table */}
      {usersRes.error ? unavailable("Top users") : <TopUsersTable users={topUsers} />}
    </div>
  );
}
