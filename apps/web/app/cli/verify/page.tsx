"use client";

import { useSearchParams, useRouter } from "next/navigation";
import { useState, useEffect, Suspense } from "react";
import { UsageAudience } from "@/components/app/onboarding/UsageAudience";
import { Button } from "@/components/ui/Button";

// metadata must be in a server component; for this client page, we use a
// separate layout or rely on the parent layout. Adding a generateMetadata
// export here would require splitting the file. Instead we embed a <title>.
// See: the Suspense fallback already handles SSR.

function VerifyContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const code = searchParams.get("code");
  const verifySecret = searchParams.get("verify_secret");
  const verifyPath = `/cli/verify?${new URLSearchParams({
    ...(code ? { code } : {}),
    ...(verifySecret ? { verify_secret: verifySecret } : {}),
  }).toString()}`;
  const [state, setState] = useState<"idle" | "loading" | "success" | "error" | "unauthenticated">("idle");
  const [errorMsg, setErrorMsg] = useState("");

  const [isPublic, setPublic] = useState<boolean | null>(null);
  const [savingAudience, setSavingAudience] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!code || !verifySecret) return;
    const controller = new AbortController();
    async function loadAudience() {
      try {
        const res = await fetch("/api/users/me", { signal: controller.signal });
        if (res.status === 401) {
          setState("unauthenticated");
          return;
        }
        if (!res.ok) throw new Error("Profile unavailable");
        const profile = await res.json();
        if (typeof profile.is_public !== "boolean") throw new Error("Audience unavailable");
        setPublic(profile.is_public);
        setState("idle");
      } catch {
        if (!controller.signal.aborted) {
          setErrorMsg("Could not load your profile audience.");
          setState("error");
        }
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
    setState("loading");
    setErrorMsg("");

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
        setErrorMsg(
          data.error ??
            "Could not authorize the CLI. The code may have expired — run `npx straude@latest login` to get a new one.",
        );
        setState("error");
        return;
      }

      setState("success");
    } catch {
      setErrorMsg("Could not reach Straude to authorize the CLI. Check your connection and try again.");
      setState("error");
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

        {state === "success" ? (
          <div className="space-y-2">
            <p className="text-accent font-semibold">CLI authorized</p>
            <p className="text-sm text-muted">You can close this window and return to your terminal.</p>
          </div>
        ) : state === "unauthenticated" ? (
          <div className="space-y-3">
            <Button onClick={handleSignIn} className="w-full">
              Sign in to authorize
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            {state === "error" && (
              <p className="text-error text-sm">{errorMsg}</p>
            )}
            {isPublic !== null && <UsageAudience initialPublic={isPublic} onSaving={setSavingAudience} />}
            {state === "error" && isPublic === null && (
              <Button onClick={() => setRetry((n) => n + 1)}>Retry loading audience</Button>
            )}
            <Button
              onClick={handleAuthorize}
              disabled={state === "loading" || savingAudience || isPublic === null}
              className="w-full"
            >
              {state === "loading" ? "Authorizing..." : "Authorize CLI"}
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
