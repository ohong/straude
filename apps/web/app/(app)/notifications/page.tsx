import { NotificationsList } from "@/components/app/notifications/NotificationsList";
import { getAuthIdentity } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import type { NotificationsResponse } from "@/lib/query/notifications";
import { redirect } from "next/navigation";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Notifications" };

export default async function NotificationsPage() {
  const [identity, supabase] = await Promise.all([
    getAuthIdentity(),
    createClient(),
  ]);

  if (!identity) {
    redirect("/login");
  }

  const [notificationsRes, unreadRes] = await Promise.all([
    supabase
      .from("notifications")
      .select("*, actor:users!notifications_actor_id_fkey(username, avatar_url)")
      .eq("user_id", identity.id)
      .neq("type", "message")
      .order("created_at", { ascending: false })
      .range(0, 19),
    supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("user_id", identity.id)
      .eq("read", false)
      .neq("type", "message"),
  ]);

  const initialData: NotificationsResponse | undefined =
    !notificationsRes.error && !unreadRes.error
      ? {
          notifications: notificationsRes.data ?? [],
          unread_count: unreadRes.count ?? 0,
        }
      : undefined;

  return (
    <>
      <header className="sticky top-0 z-10 flex h-16 items-center border-b border-border bg-background px-6">
        <h3 className="text-lg font-medium">Notifications</h3>
      </header>

      <NotificationsList initialData={initialData} />
    </>
  );
}
