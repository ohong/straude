"use client";

import { useRouter } from "next/navigation";

export function RetryButton() {
  const router = useRouter();
  return <button type="button" className="underline" onClick={() => router.refresh()}>Try again</button>;
}
