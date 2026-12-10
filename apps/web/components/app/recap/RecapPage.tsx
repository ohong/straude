"use client";

import { useState, useEffect, useCallback, useRef } from "react";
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
  const [data, setData] = useState<RecapData | null>(initialData);
  const [selection, setSelection] = useState<{ data: RecapData; highlight: RecapData["highlight"] }>();
  const card = data && selection?.data === data ? { ...data, highlight: selection.highlight } : data;
  const [error, setError] = useState<string | null>(initialError);
  const [loading, setLoading] = useState(false);
  const initialRender = useRef(true);
  const [copied, setCopied] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [backgroundId, setBackgroundId] =
    useState<RecapBackgroundId>(DEFAULT_BACKGROUND_ID);

  useEffect(() => {
    if (initialRender.current) {
      initialRender.current = false;
      return;
    }

    let cancelled = false;

    async function loadRecap() {
      setLoading(true);
      setError(null);

      try {
        const response = await fetch(`/api/recap?period=${period}&review=false`);
        const payload = await response.json().catch(() => ({}));

        if (!response.ok) {
          throw new Error(
            typeof payload.error === "string"
              ? payload.error
              : "Failed to load recap data.",
          );
        }

        if (!cancelled) {
          setData(payload as RecapData);
        }
      } catch (loadError) {
        if (!cancelled) {
          setData(null);
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Failed to load recap data.",
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadRecap();

    return () => {
      cancelled = true;
    };
  }, [period, attempt]);

  const handleCopyLink = useCallback(async () => {
    if (!data) return;
    const url = `https://straude.com/recap/${data.username}?period=${period}&bg=${backgroundId}`;
    await navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [data, period, backgroundId]);

  const handleDownload = useCallback(async () => {
    setDownloading(true);
    setDownloadError(null);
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
    } catch {
      setDownloadError("Failed to generate image. Please try again.");
    } finally {
      setDownloading(false);
    }
  }, [period, backgroundId]);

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
                  <Check size={14} aria-hidden /> Copied!
                </>
              ) : (
                <>
                  <Link2 size={14} aria-hidden /> Copy Link
                </>
              )}
            </button>
            <button
              onClick={handleDownload}
              disabled={downloading}
              className="inline-flex items-center gap-2 border border-border px-4 py-2 text-sm font-semibold hover:bg-subtle disabled:opacity-50"
              style={{ borderRadius: 4 }}
            >
              <Download size={14} aria-hidden />
              {downloading ? "Generating..." : "Download Card"}
            </button>
          </div>

          {downloadError && (
            <div role="alert" className="mt-3 flex items-center gap-2 text-sm text-error">
              <span>{downloadError}</span>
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
              Your profile is private. The shareable link will not work for
              others until you{" "}
              <a href="/settings" className="text-accent hover:underline">
                make your profile public
              </a>
              .
            </p>
          )}
        </>
      ) : (
        <p className="text-sm text-muted">Failed to load recap data.</p>
      )}
    </div>
  );
}
