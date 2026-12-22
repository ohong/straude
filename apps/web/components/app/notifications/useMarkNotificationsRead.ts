"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { AppCountsResponse } from "@/lib/query/app-counts";
import { queryKeys } from "@/lib/query/keys";
import type { NotificationsResponse } from "@/lib/query/notifications";

export function useMarkNotificationsRead() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (id: string | null) => {
      const response = await fetch("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(id ? { ids: [id] } : { all: true }),
      });
      if (!response.ok) throw new Error("Could not mark notifications read.");
    },
    onSuccess: (_, id) => {
      const remaining = (count: number) => id ? Math.max(0, count - 1) : 0;
      client.setQueryData<NotificationsResponse>(queryKeys.notifications(), (data) => data && ({
        notifications: data.notifications.map((n) => !id || n.id === id ? { ...n, read: true } : n),
        unread_count: remaining(data.unread_count),
      }));
      client.setQueryData<AppCountsResponse>(queryKeys.appCounts(), (data) => data && ({
        ...data,
        notification_unread_count: remaining(data.notification_unread_count),
      }));
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: queryKeys.notifications() });
      void client.invalidateQueries({ queryKey: queryKeys.appCounts() });
    },
  });
}
