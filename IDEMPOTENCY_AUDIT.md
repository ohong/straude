# Idempotency Audit — Write Paths Inventory

Complete inventory of every write path in the Straude codebase (API routes, auth callbacks, server actions, cron jobs, and database scheduled jobs), including file paths, line numbers, side effects, and initial concurrency risk assessment.

> Note: There are no active Stripe, Clerk, or GitHub webhook handlers or external queue consumers in this repository.

## 1. Cron Jobs & Background Jobs

| Path / Job | File & Line | Writes / Side Effects | Initial Risk |
|---|---|---|---|
| `GET /api/cron/nudge-inactive` (Vercel Cron `0 * * * *`) | `apps/web/app/api/cron/nudge-inactive/route.ts:15` | Reads `users` + `daily_usage` in a 23–25h signup window; calls Supabase Auth Admin `getUserById`; sends Resend email (`nudge-inactive`). | **HIGH**: No DB claim/sent timestamp. Concurrent runs both query and fire `resend.emails.send` for the same users (causing concurrent idempotency-key conflicts or double sends if mocked/replayed). The 23–25h window with hourly schedule also matches each user in two consecutive hourly runs. |
| `GET /api/cron/refresh-open-stats` (GitHub Actions / Cron) | `apps/web/app/api/cron/refresh-open-stats/route.ts:7` | Paginates `daily_usage`, calls `admin_growth_metrics` RPC, upserts `open_stats_snapshots` (`onConflict: "snapshot_date"`), calls `revalidatePath`. | **LOW**: Upsert on `snapshot_date` PK is idempotent, though concurrent runs duplicate heavy read work. |
| `pg_cron` jobs (`refresh-leaderboard-*`, `expire-cli-auth-codes`, `refresh-profile-stats`) | `supabase/migrations/20260216190255_add_leaderboard_views_and_cron.sql:78`, `supabase/migrations/20261222090000_refresh_profile_stats_only.sql:209` | Refreshes materialized views / expires old `cli_auth_codes` / refreshes profile stats. | **LOW**: Set-based updates and `REFRESH MATERIALIZED VIEW CONCURRENTLY`. |

## 2. Social, Messaging & Content API Routes

| Endpoint | File & Line | Writes / Side Effects | Initial Risk |
|---|---|---|---|
| `POST /api/posts/[id]/comments` | `apps/web/app/api/posts/[id]/comments/route.ts:77` | Inserts `comments` row; deferred `after()`: inserts `notifications` (comment + mentions), sends Resend emails (`comment-notif/${comment.id}`, `mention-notif/${comment.id}/${u.id}`), upserts `user_achievements`. | **HIGH**: No idempotency key or dedup guard. Two concurrent identical requests create **2 duplicate comments, 2× notifications, and 2× emails** (each duplicate comment gets a fresh UUID, defeating Resend's idempotency key). |
| `PATCH /api/comments/[id]` | `apps/web/app/api/comments/[id]/route.ts:8` | Updates `comments.content` for `(id, user_id)`. | **LOW**: Idempotent update. |
| `DELETE /api/comments/[id]` | `apps/web/app/api/comments/[id]/route.ts:49` | Deletes `comments` row for `(id, user_id)`. | **LOW**: Idempotent delete (0 rows affected returns `200`). |
| `POST /api/comments/[id]/reactions` | `apps/web/app/api/comments/[id]/reactions/route.ts:8` | Inserts `comment_reactions (user_id, comment_id)`, ignores `23505`. | **LOW**: Unique constraint + `23505` handling; verify concurrent count/status. |
| `DELETE /api/comments/[id]/reactions` | `apps/web/app/api/comments/[id]/reactions/route.ts:53` | Deletes `comment_reactions` for `(user_id, comment_id)`. | **LOW**: Idempotent delete. |
| `POST /api/posts/[id]/kudos` | `apps/web/app/api/posts/[id]/kudos/route.ts:10` | Inserts `kudos (user_id, post_id)`, ignores `23505`; deferred `after()` (only when `!error`): inserts `notifications` (`kudos`) and upserts `user_achievements`. | **LOW**: Unique constraint guards row and deferred notification/achievement work; verify under concurrency. |
| `DELETE /api/posts/[id]/kudos` | `apps/web/app/api/posts/[id]/kudos/route.ts:78` | Deletes `kudos` for `(user_id, post_id)`. | **LOW**: Idempotent delete. |
| `PATCH /api/posts/[id]` | `apps/web/app/api/posts/[id]/route.ts:68` | Reads `currentPost`, updates `posts (title, description, images)`, awards `first-photo` achievement; deferred `after()`: calls `increment_streak_freezes` RPC if `wasBare`, queries+inserts `notifications` for post `@mentions`, sends Resend mention emails. | **HIGH**: Two TOCTOU races: (1) Both concurrent PATCHes read `currentPost.title === null && description === null` and **double-award streak freezes** (`+2` instead of `+1`). (2) Both concurrent PATCHes read 0 existing post-mention notifications and **insert duplicate `notifications` rows** + fire duplicate email attempts. |
| `DELETE /api/posts/[id]` | `apps/web/app/api/posts/[id]/route.ts:268` | Deletes `posts` row for `(id, user_id)`. | **LOW**: Idempotent delete. |
| `POST /api/posts/[id]/build-note` | `apps/web/app/api/posts/[id]/build-note/route.ts:7` | Conditional update `posts SET title, usage_generated_title = false WHERE usage_generated_title = true`. | **MEDIUM**: Concurrent identical double-click causes request 1 to return `200 { saved: true }` and request 2 to fail with **409 Conflict** ("This post changed"). |
| `POST /api/messages` | `apps/web/app/api/messages/route.ts:150` | Inserts `direct_messages` row; deferred `after()`: sends Resend email (`dm-notif/${message.id}`). | **HIGH**: No idempotency key or dedup guard. Two concurrent identical requests create **2 duplicate DM rows and send 2 emails** (new UUID per row defeats Resend idempotency key). |
| `PATCH /api/messages` | `apps/web/app/api/messages/route.ts:277` | Marks `direct_messages.read_at` and `notifications.read = true`. | **LOW**: Idempotent update. |
| `POST /api/follow/[username]` | `apps/web/app/api/follow/[username]/route.ts:48` | Calls `change_follow` RPC (`FOR UPDATE` lock on target `users`, inserts `follows` or `follow_requests` + `notifications`). | **LOW**: Serialized by row lock in RPC; verify under concurrency. |
| `DELETE /api/follow/[username]` | `apps/web/app/api/follow/[username]/route.ts:52` | Calls `change_follow` RPC (`unfollow`), deletes `follows` and `follow_requests`. | **LOW**: Serialized and idempotent. |
| `PATCH /api/follow-requests/[id]` | `apps/web/app/api/follow-requests/[id]/route.ts:5` | Calls `review_follow_request` RPC (`FOR UPDATE` lock on owner, deletes `follow_requests`, upserts `follows`). | **LOW**: Serialized and idempotent; verify under concurrency. |
| `PATCH /api/notifications` | `apps/web/app/api/notifications/route.ts:56` | Marks `notifications.read = true`. | **LOW**: Idempotent update. |
| `PUT /api/recap/highlight` | `apps/web/app/api/recap/highlight/route.ts:5` | Upserts or deletes `weekly_build_highlights` on `(user_id, week_start)`. | **LOW**: Upsert/delete on unique key. |
| `POST /api/company-suggestions` | `apps/web/app/api/company-suggestions/route.ts:28` | Checks 24h count (TOCTOU) and inserts `company_suggestions` row. | **HIGH**: No idempotency key or dedup guard. Concurrent identical requests insert **2 duplicate `company_suggestions` rows** and can bypass the 5/24h limit. |
| `PATCH /api/admin/company-suggestions/[id]` | `apps/web/app/api/admin/company-suggestions/[id]/route.ts:20` | Updates `company_suggestions` review fields (`status`, `is_hidden`, `admin_notes`). | **LOW**: Idempotent update. |

## 3. Users, Auth & Onboarding Write Paths

| Endpoint | File & Line | Writes / Side Effects | Initial Risk |
|---|---|---|---|
| `GET /(auth)/callback` | `apps/web/app/(auth)/callback/route.ts:16` | Exchanges OAuth `code` for session, optionally claims `users.username` from `github_username`, deferred PostHog identify + `signup_completed` (`$insert_id: signup_completed:${user.id}`). | **LOW**: OAuth code is single-use at Supabase Auth; PostHog uses `$insert_id`; username update is best-effort. |
| `PATCH /api/users/me` | `apps/web/app/api/users/me/route.ts:106` | Updates `users` profile fields; optionally fetches/caches team favicon; when transitioning `onboarding_completed: false -> true`, deferred `after()` fires PostHog `activation_completed`, `autoFollowTopUsers`, `attributeReferral` (updates `referred_by`, follows referrer, inserts referral notification, sends referral email, awards referral achievements), and `sendWelcomeEmail`. | **LOW**: Uses atomic `WHERE onboarding_completed = false` transition so only the winning request triggers deferred onboarding work; verify under concurrency. |
| `DELETE /api/users/me` | `apps/web/app/api/users/me/route.ts:440` | Calls `delete_straude_account` RPC (`FOR UPDATE` lock on `users`, deletes user data, tombstones `users`, bans `auth.users`). | **LOW**: Serialized by `FOR UPDATE`; second call sees `deleted_at IS NOT NULL` and returns `200 { ok: true }`. |
| `GET /api/unsubscribe` | `apps/web/app/api/unsubscribe/route.ts:47` | Updates `users.email_*_notifications = false` via HMAC token. | **LOW**: Idempotent boolean update. |
| `POST /api/unsubscribe` | `apps/web/app/api/unsubscribe/route.ts:74` | One-click unsubscribe: updates `users.email_*_notifications = false`. | **LOW**: Idempotent boolean update. |
| `POST /api/auth/cli/init` | `apps/web/app/api/auth/cli/init/route.ts:19` | Inserts a new `cli_auth_codes` row with random code/secrets. | **LOW**: Session creation endpoint (each call starts a new login attempt). |
| `POST /api/auth/cli/verify` | `apps/web/app/api/auth/cli/verify/route.ts:6` | Conditional update `cli_auth_codes SET user_id, status = 'completed' WHERE status = 'pending'`. | **MEDIUM**: Double-click by the same authenticated user returns `200 { ok: true }` on request 1 and **400 "Authorization code is invalid or expired"** on request 2. |
| `POST /api/auth/cli/poll` | `apps/web/app/api/auth/cli/poll/route.ts:5` | Conditional one-time redemption `cli_auth_codes SET status = 'used', redeemed_at = now() WHERE status = 'completed' AND redeemed_at IS NULL`, mints CLI bearer token. | **LOW** (by design): One-time token redemption prevents two devices from redeeming the same code; verify no double-token mint. |

## 4. Usage & Device Sync Write Paths

| Endpoint | File & Line | Writes / Side Effects | Initial Risk |
|---|---|---|---|
| `POST /api/usage/submit` | `apps/web/app/api/usage/submit/route.ts:624` | Calls `submit_usage_entry` RPC per entry (updates `device_usage`, `daily_usage`, `posts`, `usage_submission_outcomes`, `usage_device_reconciliation_candidates`); deferred `after()`: refreshes user level, checks achievements, captures PostHog events. | **LOW** (heavily guarded, verify!): Uses `request_id` and per-device/date locks in SQL RPC; must test concurrent identical submissions to confirm no duplicate rows, double counting, or 500s. |
| `POST /api/usage/devices/resolve` | `apps/web/app/api/usage/devices/resolve/route.ts:101` | Calls `resolve_usage_device_candidate` RPC (`merge` or `keep_separate` on `usage_device_reconciliation_candidates`, `usage_installation_aliases`, `device_usage`, `daily_usage`). | **MEDIUM**: Verify concurrent identical `merge` / `keep_separate` calls don't 409/500 or corrupt merged usage. |

## 5. Private Workspaces API Routes

| Endpoint | File & Line | Writes / Side Effects | Initial Risk |
|---|---|---|---|
| `POST /api/workspaces` | `apps/web/app/api/workspaces/route.ts:5` | Calls `workspace_action(..., 'create')`: inserts `workspaces` + `workspace_members` (`owner`). | **HIGH**: No idempotency key. Two concurrent identical requests create **2 duplicate workspaces** with the same name. |
| `POST /api/workspaces/join` | `apps/web/app/api/workspaces/join/route.ts:3` | Calls `workspace_action(..., 'join')`: locks `workspace_invites`, inserts/reactivates `workspace_members`, sets `accepted_at`. | **MEDIUM**: Concurrent identical join by the same user succeeds on request 1 and fails with **403 "Invitation unavailable for this account"** on request 2. |
| `POST /api/workspaces/[id]` (`action: invite \| revoke \| remove`) | `apps/web/app/api/workspaces/[id]/route.ts:22` | Calls `workspace_action`: `invite` inserts `workspace_invites`; `revoke` sets `revoked_at`; `remove` sets `removed_at`/`revoked_at`. | **HIGH (`invite`)**: Two concurrent identical `invite` requests insert **2 duplicate active `workspace_invites` rows** for the same `(workspace_id, email)`. `revoke`/`remove` are idempotent. |
| `POST /api/workspaces/[id]/sources` | `apps/web/app/api/workspaces/[id]/sources/route.ts:2` | Calls `workspace_action(..., 'source')`: takes `pg_advisory_xact_lock`, upserts/returns `workspace_sources`. | **LOW**: Advisory lock + existing-source check; verify under concurrency. |
| `POST /api/workspaces/[id]/sync` | `apps/web/app/api/workspaces/[id]/sync/route.ts:3` | Calls `workspace_action(..., 'sync')`: locks workspace `FOR UPDATE`, upserts `workspace_usage_days` on `(source_id, date)`. | **LOW**: Serialized + upsert; verify under concurrency. |

## 6. Uploads, AI, Analytics & Server Actions

| Endpoint / Action | File & Line | Writes / Side Effects | Initial Risk |
|---|---|---|---|
| `POST /api/upload` | `apps/web/app/api/upload/route.ts:131` | Uploads file to Supabase Storage (`avatars`, `post-images`, `dm-attachments`) under `${user.id}/${randomUUID()}.${ext}`. | **LOW**: Each upload generates a unique object key (no DB corruption, though double-submit creates an orphaned storage object). |
| `POST /api/ai/generate-caption` | `apps/web/app/api/ai/generate-caption/route.ts:16` | Calls Anthropic Messages API (`claude-sonnet-4-6`, paid external API). No DB writes. | **MEDIUM**: Double-click fires two concurrent paid Anthropic API calls. |
| `POST /api/analytics/activation` | `apps/web/app/api/analytics/activation/route.ts:43` | Sends PostHog server activation event (`identify` + `capture`), sets/deletes anonymous cookie. | **LOW**: Analytics telemetry only (no DB writes; client events lack `$insert_id` dedup if retried). |
| `POST /api/cookie-consent` | `apps/web/app/api/cookie-consent/route.ts:15` | Sets `straude_cookie_consent` cookie (no DB writes). | **LOW**: Purely idempotent cookie setter. |
| Server Action `removeFollower` | `apps/web/app/(app)/u/[username]/follows/page.tsx:28` | Deletes `follows` row for `(following_id: owner.id, follower_id)` + `revalidatePath`. | **LOW**: Idempotent delete. |
