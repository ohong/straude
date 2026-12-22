import { getServiceClient } from "@/lib/supabase/service";
import { checkAndAwardAchievements } from "@/lib/achievements";
import { sendReferralJoinedEmail } from "@/lib/email/send-referral-joined-email";

export async function attributeReferral(
  newUserId: string,
  referrerUsername: string,
): Promise<void> {
  const db = getServiceClient();

  // Look up referrer
  const { data: referrer, error: lookupError } = await db
    .from("users")
    .select("id, email_notifications")
    .eq("username", referrerUsername)
    .maybeSingle();

  if (lookupError) throw lookupError;
  if (!referrer || referrer.id === newUserId) return;

  const { data: attributed, error } = await db
    .from("users")
    .update({ referred_by: referrer.id })
    .eq("id", newUserId)
    .is("deleted_at", null)
    .is("referred_by", null)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!attributed) return;

  // Auto-follow referrer so the new user sees their activity.
  // Do not create a reverse follow on behalf of the referrer.
  const { error: followError } = await db.rpc("change_follow", {
    p_actor: newUserId, p_target: referrer.id, p_action: "suggested",
  });

  if (followError) console.error("[referral] follow failed", followError);

  // Notify referrer
  const { error: notificationError } = await db.from("notifications").insert({
    user_id: referrer.id,
    actor_id: newUserId,
    type: "referral",
    post_id: null,
    comment_id: null,
  });

  if (notificationError) console.error("[referral] notification failed", notificationError);

  // Get new user's username + referrer email for email
  const [{ data: newUser }, { data: authUser }] = await Promise.all([
    db.from("users").select("username").eq("id", newUserId).single(),
    db.auth.admin.getUserById(referrer.id),
  ]);

  // Crew count for email
  const { count: crewCount } = await db
    .from("users")
    .select("id", { count: "exact", head: true })
    .eq("referred_by", referrer.id);

  if (authUser?.user?.email) {
    await sendReferralJoinedEmail({
      referrerId: referrer.id,
      referrerEmailNotifications: referrer.email_notifications ?? false,
      referrerEmail: authUser.user.email,
      newUserId,
      newUsername: newUser?.username ?? null,
      crewCount: crewCount ?? 1,
    }).catch((err) => console.error("[referral] email failed", err));
  }

  // Check referral achievements
  await checkAndAwardAchievements(referrer.id, "referral");
}
