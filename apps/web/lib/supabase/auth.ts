import { cookies } from "next/headers";
import { cache } from "react";
import { getServiceClient } from "./service";
import { createClient } from "./server";

export type AuthIdentity = {
  id: string;
  email: string | null;
};

export type ShellProfile = {
  username: string | null;
  avatar_url: string | null;
  display_name: string | null;
  team_url: string | null;
  team_favicon_url: string | null;
  onboarding_completed: boolean | null;
  streak_freezes: number | null;
};

export type AuthContext = {
  identity: AuthIdentity | null;
  profile: ShellProfile | null;
};

export const getAuthIdentity = cache(async (): Promise<AuthIdentity | null> => {
  const cookieStore = await cookies();
  if (!cookieStore.getAll().some(({ name }) => name.startsWith("sb-"))) return null;

  const supabase = await createClient();
  // Keep the Auth server check before service-role reads of private user data.
  const { data, error } = await supabase.auth.getUser();
  const user = data?.user;

  if (error || !user?.id) return null;

  return { id: user.id, email: user.email ?? null };
});

export const getAuthContext = cache(async (): Promise<AuthContext> => {
  const identity = await getAuthIdentity();

  if (!identity) {
    return { identity: null, profile: null };
  }

  const db = getServiceClient();
  const { data } = await db
    .from("users")
    .select(
      "username, avatar_url, display_name, team_url, team_favicon_url, onboarding_completed, streak_freezes"
    )
    .eq("id", identity.id)
    .single();

  return {
    identity,
    profile: data as ShellProfile | null,
  };
});
