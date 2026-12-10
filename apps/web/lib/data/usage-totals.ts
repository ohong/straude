import type { createClient } from "@/lib/supabase/server";
import { fromMicrodollars, toMicrodollars } from "@/lib/usage-view";

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;
const PAGE_SIZE = 1_000;
type UsageTotalsRpcRow = {
  total_cost: number | string | null;
  total_tokens: number | string | null;
};

export async function loadUsageTotals(
  supabase: SupabaseServerClient,
  userId: string,
): Promise<{ totalTokens: number; totalCost: number }> {
  const usageTotalsRes = await supabase
    .rpc("get_user_usage_totals", { p_user_id: userId })
    .single();

  const loadFallbackUsageTotals = async (): Promise<{ totalTokens: number; totalCost: number }> => {
    let totalTokens = 0;
    let totalCostMicro = 0;
    let lastDate: string | undefined;
    while (true) {
      const query = supabase
        .from("daily_usage")
        .select("date, cost_usd, output_tokens")
        .eq("user_id", userId)
        .order("date", { ascending: true })
        .limit(PAGE_SIZE);
      const { data, error } = await (lastDate ? query.gt("date", lastDate) : query);
      if (error) throw new Error(`Unable to load usage totals from daily_usage fallback (${error.message})`);
      if (data.length === 0) return { totalTokens, totalCost: fromMicrodollars(totalCostMicro) };

      for (const row of data) {
        totalTokens += Number(row.output_tokens);
        totalCostMicro += toMicrodollars(row.cost_usd);
      }
      lastDate = data.at(-1)!.date;
    }
  };

  if (usageTotalsRes.error) {
    console.error("get_user_usage_totals RPC failed; using direct daily_usage fallback", {
      userId,
      code: usageTotalsRes.error.code,
      message: usageTotalsRes.error.message,
    });

    return loadFallbackUsageTotals();
  }

  const usageTotals = usageTotalsRes.data as UsageTotalsRpcRow | null;
  const rpcTokens = usageTotals?.total_tokens;

  if (rpcTokens === null || rpcTokens === undefined) {
    console.error("get_user_usage_totals returned no total_tokens; using direct daily_usage fallback", {
      userId,
      rpcKeys: usageTotals ? Object.keys(usageTotals) : [],
    });

    return loadFallbackUsageTotals();
  }

  return {
    totalTokens: Number(rpcTokens),
    totalCost: Number(usageTotals?.total_cost ?? 0),
  };
}
