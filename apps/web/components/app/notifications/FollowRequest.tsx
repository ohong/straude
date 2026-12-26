"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import type { AppCountsResponse } from "@/lib/query/app-counts";
import { queryKeys } from "@/lib/query/keys";
import { Button } from "@/components/ui/Button";

export function FollowRequest({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [state, setState] = useState<"idle" | "error" | "done">("idle");
  const pendingRef = useRef(false);

  async function review(approve: boolean) {
    if (pendingRef.current) return;
    pendingRef.current = true;
    // Optimistically dismiss immediately and decrement badge count
    setState("done");
    const previousCounts = queryClient.getQueryData<AppCountsResponse>(queryKeys.appCounts());
    queryClient.setQueryData<AppCountsResponse>(queryKeys.appCounts(), (data) =>
      data && {
        ...data,
        notification_unread_count: Math.max(0, data.notification_unread_count - 1),
      },
    );
    try {
      const res = await fetch(`/api/follow-requests/${id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ approve }),
      });
      if (!res.ok) throw new Error("Could not save decision");
      void queryClient.invalidateQueries({ queryKey: queryKeys.appCounts() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.rightSidebar() });
      router.refresh();
    } catch {
      if (previousCounts !== undefined) {
        queryClient.setQueryData(queryKeys.appCounts(), previousCounts);
      }
      setState("error");
    } finally {
      pendingRef.current = false;
    }
  }
  if (state === "done") return null;
  return (
    <div className="space-y-2 border-b border-border px-6 py-3">
      <p>{name} requests to follow you.</p>
      <div className="flex gap-2">
        <Button onClick={() => review(true)}>Approve</Button>
        <Button variant="secondary" onClick={() => review(false)}>Decline</Button>
      </div>
      {state === "error" && <p role="alert">Could not save your decision. Try again.</p>}
    </div>
  );
}
