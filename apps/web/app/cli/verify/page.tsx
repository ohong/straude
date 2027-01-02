"use client";

import { useSearchParams, useRouter } from "next/navigation";
import { useState, useEffect, Suspense } from "react";
import { UsageAudience } from "@/components/app/onboarding/UsageAudience";
import { Button } from "@/components/ui/Button";

// metadata must be in a server component; for this client page, we use a
// separate layout or rely on the parent layout. Adding a generateMetadata
// export here would require splitting the file. Instead we embed a <title>.
// See: the Suspense fallback already handles SSR.

type VerifyState =
  | { phase: "loading-profile" }
  | { phase: "profile-failed" }
  | { phase: "signed-out" }
  | { phase: "ready"; isPublic: boolean; error?: string }
  | { phase: "saving-audience"; isPublic: boolean }
  | { phase: "authorizing"; isPublic: boolean }
  | { phase: "authorized" };

function VerifyContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const code = searchParams.get("code");
  const verifySecret = searchParams.get("verify_secret");
  const verifyPath = `/cli/verify?${new URLSearchParams({
    ...(code ? { code } : {}),
    ...(verifySecret ? { verify_secret: verifySecret } : {}),
  }).toString()}`;
  const [state, setState] = useState<VerifyState>({ phase: "loading-profile" });
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!code || !verifySecret) return;
    const controller = new AbortController();
    async function loadAudience() {
      try {
        const res = await fetch("/api/users/me", { signal: controller.signal });
        if (res.status === 401) {
          setState({ phase: "signed-out" });
          return;
        }
        if (!res.ok) throw new Error("Profile unavailable");
        const profile = await res.json();
        if (typeof profile.is_public !== "boolean") throw new Error("Audience unavailable");
        setState({ phase: "ready", isPublic: profile.is_public });
      } catch {
        if (!controller.signal.aborted) setState({ phase: "profile-failed" });
      }
    }
    void loadAudience();
    return () => controller.abort();
  }, [code, verifySecret, retry]);

  if (!code || !verifySecret) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-muted">
          Missing authorization code. Run{" "}
          <code className="font-mono">npx straude@latest login</code> in your
          terminal to get a new link.
        </p>
      </div>
    );
  }

  async function handleAuthorize() {
    if (state.phase !== "ready") return;
    const { isPublic } = state;
    const fail = (error: string) => setState({ phase: "ready", isPublic, error });
    setState({ phase: "authorizing", isPublic });

    try {
      const verifyRes = await fetch("/api/auth/cli/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, verify_secret: verifySecret }),
      });

      if (verifyRes.status === 401) {
        router.push(`/login?next=${encodeURIComponent(verifyPath)}`);
        return;
      }

      if (!verifyRes.ok) {
        const data = await verifyRes.json().catch(() => ({}));
        fail(
          data.error ??
            "Could not authorize the CLI. The code may have expired — run `npx straude@latest login` to get a new one.",
        );
        return;
      }

      setState({ phase: "authorized" });
    } catch {
      fail("Could not reach Straude to authorize the CLI. Check your connection and try again.");
    }
  }

  function handleSignIn() {
    router.push(`/login?next=${encodeURIComponent(verifyPath)}`);
  }

  return (
    <div className="flex min-h-screen items-center justify-center">
      <div className="w-full max-w-sm space-y-6 text-center">
        <title>Authorize CLI — Straude</title>
        <h1 className="text-2xl font-medium tracking-tight">Authorize CLI</h1>

        <div className="border border-border p-6">
          <p className="text-sm text-muted mb-3">Your authorization code:</p>
          <p className="font-mono text-3xl font-semibold tracking-widest">{code}</p>
        </div>

        {state.phase === "authorized" ? (
          <div className="space-y-2">
            <p className="text-accent font-semibold">CLI authorized</p>
            <p className="text-sm text-muted">You can close this window and return to your terminal.</p>
          </div>
        ) : state.phase === "signed-out" ? (
          <div className="space-y-3">
            <Button onClick={handleSignIn} className="w-full">
              Sign in to authorize
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            {state.phase === "profile-failed" && (
              <p className="text-error text-sm">Could not load your profile audience.</p>
            )}
            {state.phase === "ready" && state.error && (
              <p className="text-error text-sm">{state.error}</p>
            )}
            {"isPublic" in state && (
              <UsageAudience
                initialPublic={state.isPublic}
                disabled={state.phase === "authorizing"}
                onSaving={(saving) => setState({
                  phase: saving ? "saving-audience" : "ready",
                  isPublic: state.isPublic,
                })}
              />
            )}
            {state.phase === "profile-failed" && (
              <Button onClick={() => { setState({ phase: "loading-profile" }); setRetry((n) => n + 1); }}>
                Retry loading audience
              </Button>
            )}
            <Button
              onClick={handleAuthorize}
              disabled={state.phase !== "ready"}
              className="w-full"
            >
              {state.phase === "authorizing" ? "Authorizing..." : "Authorize CLI"}
            </Button>
            <p className="text-xs text-muted">
              Grants this CLI access to push usage data to your account.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

export default function CliVerifyPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center">
          <p className="text-muted">Loading...</p>
        </div>
      }
    >
      <VerifyContent />
    </Suspense>
  );
}
