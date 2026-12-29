import { NextResponse } from "next/server";
import { hashCliDeviceSecret } from "@/lib/api/cli-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { createClient } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { code?: unknown; verify_secret?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const code = typeof body.code === "string" ? body.code.trim() : "";
  if (!code) {
    return NextResponse.json({ error: "Missing code" }, { status: 400 });
  }
  const verifySecret = typeof body.verify_secret === "string" ? body.verify_secret.trim() : "";
  if (!verifySecret) {
    return NextResponse.json({ error: "Missing verify_secret" }, { status: 400 });
  }

  const db = getServiceClient();
  const verifySecretHash = hashCliDeviceSecret(verifySecret);
  const nowIso = new Date().toISOString();
  const { data, error } = await db
    .from("cli_auth_codes")
    .update({ user_id: user.id, status: "completed" })
    .eq("code", code)
    .eq("verify_secret_hash", verifySecretHash)
    .eq("status", "pending")
    .gt("expires_at", nowIso)
    .select("id")
    .maybeSingle();

  if (!error && data) {
    return NextResponse.json({ ok: true });
  }

  if (!error) {
    // Allow idempotent retries by the same user for the same unexpired code.
    const { data: existing } = await db
      .from("cli_auth_codes")
      .select("id")
      .eq("code", code)
      .eq("verify_secret_hash", verifySecretHash)
      .eq("user_id", user.id)
      .in("status", ["completed", "used"])
      .gt("expires_at", nowIso)
      .maybeSingle();
    if (existing) {
      return NextResponse.json({ ok: true });
    }
  }

  return NextResponse.json(
    { error: "Authorization code is invalid or expired" },
    { status: 400 }
  );
}
