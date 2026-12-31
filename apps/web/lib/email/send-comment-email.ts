import { getResend } from "./resend";
import { createUnsubscribeToken } from "./unsubscribe";
import NotificationEmail, {
  subjectLine,
  type NotificationType,
} from "./notification-email";

interface SendNotificationEmailParams {
  recipientUserId: string;
  recipientEmail: string;
  actorUsername: string;
  type: NotificationType;
  content: string;
  postId: string;
  postTitle: string | null;
  idempotencyKey: string;
}

export async function sendNotificationEmail({
  recipientUserId,
  recipientEmail,
  actorUsername,
  type,
  content,
  postId,
  postTitle,
  idempotencyKey,
}: SendNotificationEmailParams): Promise<void> {
  const resend = getResend();
  if (!resend) {
    console.error("[email] RESEND_API_KEY not configured; skipping notification email");
    return;
  }

  const appUrl = (
    process.env.NEXT_PUBLIC_APP_URL ?? "https://straude.com"
  ).replace(/\/+$/, "");
  const postUrl = `${appUrl}/post/${postId}`;
  const unsubscribeToken = createUnsubscribeToken(recipientUserId);
  const unsubscribeUrl = `${appUrl}/api/unsubscribe?token=${unsubscribeToken}${type === "comment" ? "" : "&kind=mention"}`;
  const fromEmail =
    process.env.RESEND_FROM_EMAIL ?? "notifications@straude.com";

  const { error: deliveryError } = await resend.emails.send({
    from: `Straude <${fromEmail}>`,
    replyTo: "hey@straude.com",
    to: recipientEmail,
    subject: subjectLine(type, actorUsername),
    react: NotificationEmail({
      actorUsername,
      type,
      content,
      postTitle,
      postUrl,
      unsubscribeUrl,
    }),
    headers: {

      "List-Unsubscribe": `<${unsubscribeUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
    tags: [
      { name: "type", value: type },
      { name: "post_id", value: postId },
    ],
  }, { idempotencyKey: idempotencyKey });
  if (deliveryError) throw new Error(deliveryError.message);
}
