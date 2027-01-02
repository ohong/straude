"use client";

import { useState, useEffect, useCallback } from "react";
import { Link2, Download, Check } from "lucide-react";
import { HighlightPicker } from "./HighlightPicker";
import { RecapCard } from "@/components/app/recap/RecapCard";
import type { RecapData } from "@/lib/utils/recap";
import {
  RECAP_BACKGROUNDS,
  DEFAULT_BACKGROUND_ID,
  type RecapBackgroundId,
} from "@/lib/recap-backgrounds";

export function RecapPage({
  initialData,
  initialError = null,
}: {
  initialData: RecapData | null;
  initialError?: string | null;
}) {
  const [period, setPeriod] = useState<"week" | "month">("week");
  const [attempt, setAttempt] = useState(0);
  // Each result names the request it answers, so a result for another period is never shown.
  const request = `${period}:${attempt}`;
  const [result, setResult] = useState<{
    request: string;
    data: RecapData | null;
    error: string | null;
  }>({ request, data: initialData, error: initialError });
  const loading = result.request !== request;
  const { data, error } = result;
  const [selection, setSelection] = useState<{ data: RecapData; highlight: RecapData["highlight"] }>();
  const card = data && selection?.data === data ? { ...data, highlight: selection.highlight } : data;
  const [backgroundId, setBackgroundId] =
    useState<RecapBackgroundId>(DEFAULT_BACKGROUND_ID);
  // Copy and download feedback belongs to the card it was started from.
  const cardKey = `${period}:${backgroundId}`;
  const [copiedCard, setCopiedCard] = useState<string | null>(null);
  const copied = copiedCard === cardKey;
  const [download, setDownload] = useState<{ card: string; status: "generating" | "failed" } | null>(null);
  const downloadStatus = download?.card === cardKey ? download.status : null;

  useEffect(() => {
    if (!loading) return;
    let cancelled = false;

    async function loadRecap() {
      try {
        const response = await fetch(`/api/recap?period=${period}&review=false`);
        const payload = await response.json().catch(() => ({}));

        if (!response.ok) {
          throw new Error(
            typeof payload.error === "string"
              ? payload.error
              : "Could not load recap.",
          );
        }

        if (!cancelled) setResult({ request, data: payload as RecapData, error: null });
      } catch (loadError) {
        if (!cancelled) {
          setResult({
            request,
            data: null,
            error: loadError instanceof Error ? loadError.message : "Could not load recap.",
          });
        }
      }
    }

    loadRecap();

    return () => {
      cancelled = true;
    };
  }, [loading, period, request]);

  const handleCopyLink = useCallback(async () => {
    if (!data) return;
    const url = `https://straude.com/recap/${data.username}?period=${period}&bg=${backgroundId}`;
    await navigator.clipboard.writeText(url);
    setCopiedCard(cardKey);
    setTimeout(() => setCopiedCard(null), 2000);
  }, [data, period, backgroundId, cardKey]);

  const handleDownload = useCallback(async () => {
    setDownload({ card: cardKey, status: "generating" });
    const settle = (next: "failed" | null) => setDownload((current) =>
      current?.card !== cardKey ? current : next && { card: cardKey, status: next });
    try {
      const res = await fetch(
        `/api/recap/image?period=${period}&format=square&bg=${backgroundId}`
      );
      if (!res.ok) {
        throw new Error(`Server returned ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `straude-recap-${period}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      settle(null);
    } catch {
      settle("failed");
    }
  }, [period, backgroundId, cardKey]);

  return (
    <div>
      <div role="group" aria-label="Share card period" className="mb-6 flex flex-wrap gap-2">
        <button
          onClick={() => setPeriod("week")}
          aria-pressed={period === "week"}
          className={`border px-4 py-1.5 text-sm font-semibold ${
            period === "week"
              ? "border-foreground bg-foreground text-background"
              : "border-border hover:bg-subtle"
          }`}
          style={{ borderRadius: 4 }}
        >
          This Week
        </button>
        <button
          onClick={() => setPeriod("month")}
          aria-pressed={period === "month"}
          className={`border px-4 py-1.5 text-sm font-semibold ${
            period === "month"
              ? "border-foreground bg-foreground text-background"
              : "border-border hover:bg-subtle"
          }`}
          style={{ borderRadius: 4 }}
        >
          This Month
        </button>
      </div>

      <div className="mb-6">
        <p className="mb-2 text-xs font-medium uppercase tracking-widest text-muted">
          Background
        </p>
        <div className="flex flex-wrap gap-2">
          {RECAP_BACKGROUNDS.map((bg) => (
            <button
              key={bg.id}
              onClick={() => setBackgroundId(bg.id)}
              className="overflow-hidden"
              style={{
                width: 48,
                height: 48,
                borderRadius: 6,
                border:
                  backgroundId === bg.id
                    ? "2px solid #DF561F"
                    : "2px solid transparent",
                padding: 0,
              }}
              title={bg.label}
            >
              <div
                className="h-full w-full"
                style={{ background: bg.css }}
              />
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div
          className="animate-pulse bg-subtle"
          style={{ height: 380, borderRadius: 8 }}
        />
      ) : error ? (
        <p className="text-sm text-muted">{error} <button className="underline" onClick={() => setAttempt(n => n + 1)}>Retry</button></p>
      ) : data ? (
        <>
          {period === "week" && data.week_start && <HighlightPicker week={data.week_start} options={data.highlight_options ?? []} selected={card?.highlight}
            onSave={highlight => setSelection({ data, highlight })} />}
          <RecapCard data={card ?? data} backgroundId={backgroundId} />

          <div className="mt-4 flex flex-wrap gap-3">
            <button
              onClick={handleCopyLink}
              disabled={!data.is_public}
              className="inline-flex items-center gap-2 border border-border px-4 py-2 text-sm font-semibold hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-50"
              style={{ borderRadius: 4 }}
              title={
                data.is_public
                  ? "Copy shareable link"
                  : "Set your profile to public to share"
              }
            >
              {copied ? (
                <>
                  <Check size={14} aria-hidden /> Copied
                </>
              ) : (
                <>
                  <Link2 size={14} aria-hidden /> Copy link
                </>
              )}
            </button>
            <button
              onClick={handleDownload}
              disabled={downloadStatus === "generating"}
              className="inline-flex items-center gap-2 border border-border px-4 py-2 text-sm font-semibold hover:bg-subtle disabled:opacity-50"
              style={{ borderRadius: 4 }}
            >
              <Download size={14} aria-hidden />
              {downloadStatus === "generating" ? "Generating..." : "Download PNG"}
            </button>
          </div>

          {downloadStatus === "failed" && (
            <div role="alert" className="mt-3 flex items-center gap-2 text-sm text-error">
              <span>Could not generate the recap PNG.</span>
              <button
                onClick={handleDownload}
                className="font-semibold underline hover:no-underline"
              >
                Try again
              </button>
            </div>
          )}

          {!data.is_public && (
            <p className="mt-3 text-xs text-muted">
              Your profile is private.{" "}
              <a href="/settings" className="text-accent hover:underline">
                Make your profile public
              </a>{" "}
              to share a link.
            </p>
          )}
        </>
      ) : (
        <p className="text-sm text-muted">Could not load recap.</p>
      )}
    </div>
  );
}
