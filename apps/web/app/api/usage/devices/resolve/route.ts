import { NextResponse } from "next/server";
import { CliIdentityUnavailableError } from "@/lib/api/active-cli-user";
import { getServiceClient } from "@/lib/supabase/service";
import {
  resolveUsageDevicesAuth,
  usageDevicesHeaders,
} from "../auth";

type ResolutionDecision = "merge" | "keep_separate";

interface ResolutionRequest {
  candidate_id: string;
  decision: ResolutionDecision;
}

interface ResolvedCandidate {
  id: string;
  status: string;
  decision: ResolutionDecision;
  canonical_device_id?: string;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalidRequest(message: string): NextResponse {
  return NextResponse.json(
    { error: { code: "invalid_request", message } },
    { status: 400 },
  );
}

async function parseRequest(request: Request): Promise<
  { ok: true; value: ResolutionRequest }
  | { ok: false; response: NextResponse }
> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return { ok: false, response: invalidRequest("Invalid JSON") };
  }

  if (!isRecord(body) || typeof body.candidate_id !== "string") {
    return {
      ok: false,
      response: invalidRequest("candidate_id must be a UUID"),
    };
  }
  if (!UUID_PATTERN.test(body.candidate_id)) {
    return {
      ok: false,
      response: invalidRequest("candidate_id must be a UUID"),
    };
  }
  if (body.decision !== "merge" && body.decision !== "keep_separate") {
    return {
      ok: false,
      response: invalidRequest("decision must be merge or keep_separate"),
    };
  }

  return {
    ok: true,
    value: {
      candidate_id: body.candidate_id,
      decision: body.decision,
    },
  };
}

function parseResolvedCandidate(value: unknown): ResolvedCandidate | null {
  const candidate = Array.isArray(value) ? value[0] : value;
  if (
    !isRecord(candidate)
    || typeof candidate.id !== "string"
    || typeof candidate.status !== "string"
    || (candidate.decision !== "merge"
      && candidate.decision !== "keep_separate")
    || (candidate.canonical_device_id !== undefined
      && candidate.canonical_device_id !== null
      && typeof candidate.canonical_device_id !== "string")
  ) {
    return null;
  }

  return {
    id: candidate.id,
    status: candidate.status,
    decision: candidate.decision,
    ...(typeof candidate.canonical_device_id === "string"
      ? { canonical_device_id: candidate.canonical_device_id }
      : {}),
  };
}

export async function POST(request: Request): Promise<NextResponse> {
  const parsed = await parseRequest(request);
  if (!parsed.ok) return parsed.response;

  let auth;
  try {
    auth = await resolveUsageDevicesAuth(request);
  } catch (error) {
    if (error instanceof CliIdentityUnavailableError) {
      return NextResponse.json(
        { error: { code: "identity_unavailable", message: "Identity verification unavailable" } },
        { status: 503 },
      );
    }
    throw error;
  }
  if (!auth) {
    return NextResponse.json(
      { error: { code: "unauthorized", message: "Unauthorized" } },
      { status: 401 },
    );
  }

  const { data, error } = await getServiceClient().rpc(
    "resolve_usage_device_candidate",
    {
      p_user_id: auth.userId,
      p_candidate_id: parsed.value.candidate_id,
      p_decision: parsed.value.decision,
    },
  );
  const headers = usageDevicesHeaders(auth);
  if (error) {
    if (error.code === "23000") {
      return NextResponse.json({ error: {
        code: "device_usage_conflict",
        message: `These devices have different usage on the same date. Run straude devices keep-separate ${parsed.value.candidate_id}.`,
      } }, { status: 409, headers });
    }
    const notFound = error.code === "P0002";
    if (notFound) {
      // If a concurrent or retried request already resolved this candidate with the
      // exact same decision, return the resolved candidate idempotently.
      const expectedStatus = parsed.value.decision === "merge" ? "merged" : "kept_separate";
      const { data: existing } = await getServiceClient()
        .from("usage_device_reconciliation_candidates")
        .select("id, status, device_id_a, device_id_b")
        .eq("id", parsed.value.candidate_id)
        .eq("user_id", auth.userId)
        .eq("status", expectedStatus)
        .maybeSingle();
      if (existing) {
        let canonicalDeviceId: string | undefined;
        if (parsed.value.decision === "merge") {
          const { data: alias } = await getServiceClient()
            .from("usage_installation_aliases")
            .select("canonical_device_id")
            .eq("user_id", auth.userId)
            .in("device_id", [existing.device_id_a, existing.device_id_b])
            .limit(1)
            .maybeSingle();
          canonicalDeviceId = alias?.canonical_device_id ?? existing.device_id_a;
        }
        return NextResponse.json(
          {
            candidate: {
              id: existing.id,
              status: existing.status,
              decision: parsed.value.decision,
              ...(canonicalDeviceId ? { canonical_device_id: canonicalDeviceId } : {}),
            },
          },
          { headers },
        );
      }
    }
    return NextResponse.json(
      {
        error: {
          code: notFound ? "candidate_not_found" : "candidate_resolution_failed",
          message: notFound
            ? "Usage device candidate not found"
            : "Failed to resolve usage device candidate",
        },
      },
      { status: notFound ? 404 : 500, headers },
    );
  }

  const candidate = parseResolvedCandidate(data);
  if (!candidate) {
    return NextResponse.json(
      {
        error: {
          code: "invalid_candidate_response",
          message: "Invalid usage device candidate response",
        },
      },
      { status: 502, headers },
    );
  }

  return NextResponse.json({ candidate }, { headers });
}
