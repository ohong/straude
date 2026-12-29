"use client";

import { cloneElement, isValidElement, useCallback, useEffect, useRef, useState } from "react";
import { Dialog } from "@base-ui-components/react/dialog";
import Link from "next/link";
import { X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Textarea } from "@/components/ui/Textarea";

interface SuggestCompanyWidgetProps {
  isLoggedIn: boolean;
  children: React.ReactNode;
}

export function SuggestCompanyWidget({ isLoggedIn, children }: SuggestCompanyWidgetProps) {
  const [open, setOpen] = useState(false);
  const [companyName, setCompanyName] = useState("");
  const [companyUrl, setCompanyUrl] = useState("");
  const [policyDescription, setPolicyDescription] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const firstInputRef = useRef<HTMLInputElement>(null);

  const openModal = useCallback(() => {
    setOpen(true);
    setError(null);
  }, []);

  // Flash timeout
  useEffect(() => {
    if (!flash) return;
    const id = window.setTimeout(() => setFlash(null), 4500);
    return () => window.clearTimeout(id);
  }, [flash]);

  async function handleSubmit() {
    if (submitting) return;
    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch("/api/company-suggestions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          company_name: companyName.trim(),
          company_url: companyUrl.trim(),
          policy_description: policyDescription.trim(),
          source_url: sourceUrl.trim(),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? "Could not submit suggestion. Try again.");
        return;
      }
      setCompanyName("");
      setCompanyUrl("");
      setPolicyDescription("");
      setSourceUrl("");
      setOpen(false);
      setFlash("Suggestion submitted. We’ll review it before updating the list.");
    } catch {
      setError("Could not submit suggestion. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  // Clone children to pass onSuggest callback
  const childrenWithProps = isValidElement(children)
    ? cloneElement(children, { onSuggest: openModal } as Record<string, unknown>)
    : children;

  return (
    <>
      {flash && (
        <div role="status" aria-live="polite" className="fixed right-3 bottom-[124px] z-40 rounded-[4px] border border-border bg-background px-3 py-2 text-xs text-foreground shadow-sm sm:right-4 sm:bottom-[72px]">
          {flash}
        </div>
      )}

      {childrenWithProps}

      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-40 bg-foreground/50" />
          <Dialog.Popup
            initialFocus={isLoggedIn ? firstInputRef : true}
            className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[8px] border border-border bg-background shadow-xl"
          >
            <div className="flex items-start justify-between border-b border-border px-5 py-4 sm:px-6 sm:py-5">
              <div>
                <Dialog.Title className="text-xl font-semibold">
                  Suggest a company
                </Dialog.Title>
                <p className="mt-1 text-sm text-muted">
                  Submissions are reviewed before being added to the list.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-[4px] border border-border p-2 text-muted hover:text-foreground"
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>

            {!isLoggedIn ? (
              <div className="px-5 py-8 text-center sm:px-6">
                <p className="text-sm text-muted">
                  <Link href="/login" className="font-medium text-accent hover:underline">
                    Sign in
                  </Link>{" "}
                  to suggest a company.
                </p>
              </div>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSubmit();
                }}
                className="space-y-4 px-5 py-5 sm:px-6 sm:py-6"
              >
                <div>
                  <label htmlFor="company-name" className="mb-1 block text-sm font-semibold">
                    Company Name
                  </label>
                  <input
                    id="company-name"
                    ref={firstInputRef}
                    type="text"
                    required
                    maxLength={200}
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    className="w-full rounded-[4px] border border-border bg-input px-3 py-2 text-sm text-foreground placeholder:text-muted outline-none transition-[border-color,box-shadow] duration-150 focus:border-accent focus:ring-3 focus:ring-accent/15"
                    placeholder="e.g., Acme Corp"
                  />
                </div>

                <div>
                  <label htmlFor="company-url" className="mb-1 block text-sm font-semibold">
                    Company URL
                  </label>
                  <input
                    id="company-url"
                    type="url"
                    required
                    maxLength={500}
                    value={companyUrl}
                    onChange={(e) => setCompanyUrl(e.target.value)}
                    className="w-full rounded-[4px] border border-border bg-input px-3 py-2 text-sm text-foreground placeholder:text-muted outline-none transition-[border-color,box-shadow] duration-150 focus:border-accent focus:ring-3 focus:ring-accent/15"
                    placeholder="https://company.com"
                  />
                </div>

                <div>
                  <label htmlFor="policy-desc" className="mb-1 block text-sm font-semibold">
                    Current Policy
                  </label>
                  <Textarea
                    id="policy-desc"
                    required
                    maxLength={500}
                    rows={3}
                    value={policyDescription}
                    onChange={(e) => setPolicyDescription(e.target.value)}
                    placeholder="e.g., Unlimited Claude Code access for all engineers"
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                        e.preventDefault();
                        e.currentTarget.form?.requestSubmit();
                      }
                    }}
                  />
                  <p className="mt-1 text-right text-xs tabular-nums text-muted">
                    {policyDescription.length}/500
                  </p>
                </div>

                <div>
                  <label htmlFor="source-url" className="mb-1 block text-sm font-semibold">
                    Source
                  </label>
                  <input
                    id="source-url"
                    type="url"
                    required
                    maxLength={500}
                    value={sourceUrl}
                    onChange={(e) => setSourceUrl(e.target.value)}
                    className="w-full rounded-[4px] border border-border bg-input px-3 py-2 text-sm text-foreground placeholder:text-muted outline-none transition-[border-color,box-shadow] duration-150 focus:border-accent focus:ring-3 focus:ring-accent/15"
                    placeholder="Link to careers page, CEO tweet, etc."
                  />
                </div>

                {error && (
                  <p role="alert" className="text-sm text-error">
                    {error}
                  </p>
                )}

                <div className="flex justify-end border-t border-border pt-4">
                  <Button type="submit" disabled={submitting}>
                    {submitting ? "Submitting..." : "Submit suggestion \u2318\u21B5"}
                  </Button>
                </div>
              </form>
            )}
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
