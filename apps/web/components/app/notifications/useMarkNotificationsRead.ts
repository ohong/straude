"use client";

import { type InfiniteData, useMutation, useQueryClient } from "@tanstack/react-query";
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
    onMutate: async (id) => {
      await Promise.all([
        client.cancelQueries({ queryKey: queryKeys.notifications() }),
        client.cancelQueries({ queryKey: queryKeys.appCounts() }),
      ]);
      const previousNotifications = client.getQueriesData<
        NotificationsResponse | InfiniteData<NotificationsResponse>
      >({ queryKey: queryKeys.notifications() });
      const previousAppCounts = client.getQueryData<AppCountsResponse>(
        queryKeys.appCounts(),
      );

      const remaining = (count: number) => (id ? Math.max(0, count - 1) : 0);
      const markPage = (page: NotificationsResponse) => ({
        ...page,
        notifications: page.notifications.map((n) =>
          !id || n.id === id ? { ...n, read: true } : n,
        ),
        unread_count: remaining(page.unread_count),
      });

      client.setQueriesData<
        NotificationsResponse | InfiniteData<NotificationsResponse>
      >({ queryKey: queryKeys.notifications() }, (data) =>
        data && ("pages" in data
          ? { ...data, pages: data.pages.map(markPage) }
          : markPage(data)),
      );
      client.setQueryData<AppCountsResponse>(
        queryKeys.appCounts(),
        (data) =>
          data && {
            ...data,
            notification_unread_count: remaining(data.notification_unread_count),
          },
      );

      return { previousNotifications, previousAppCounts };
    },
    onError: (_err, _id, context) => {
      if (context?.previousNotifications) {
        for (const [key, data] of context.previousNotifications) {
          client.setQueryData(key, data);
        }
      }
      if (context?.previousAppCounts !== undefined) {
        client.setQueryData(queryKeys.appCounts(), context.previousAppCounts);
      }
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: queryKeys.notifications() });
      void client.invalidateQueries({ queryKey: queryKeys.appCounts() });
    },
  });
}
