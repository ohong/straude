import { NextResponse } from "next/server";
import { getServiceClient } from "@/lib/supabase/service";


interface RateLimitConfig {
  limit: number;
  windowSeconds?: number;
}

interface RateLimitRpcResult {
  allowed: boolean;
  retry_after_seconds: number;
}

export async function rateLimit(
  name: string,
  subject: string,
  config: RateLimitConfig,
): Promise<NextResponse | null> {
  const db = getServiceClient();
  const { data, error } = await db.rpc("check_rate_limit", {
    p_name: name,
    p_subject: subject,
    p_limit: config.limit,
    p_window_seconds: config.windowSeconds ?? 60,
  });

  if (error) {
    return NextResponse.json(
      { error: "Rate limit check failed" },
      { status: 503 },
    );
  }

  const row = Array.isArray(data)
    ? (data[0] as RateLimitRpcResult | undefined)
    : (data as RateLimitRpcResult | null);
  const allowed = row?.allowed ?? false;
  const retryAfterSeconds = Math.max(1, row?.retry_after_seconds ?? config.windowSeconds ?? 60);

  if (!allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again later." },
      {
        status: 429,
        headers: { "Retry-After": String(retryAfterSeconds) },
      },
    );
  }

  return null;
}
