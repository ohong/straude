# Decision — Name what the user deletes

| Field | Record |
| --- | --- |
| Status | Accepted for the shipped confirmations in [PR #241](https://github.com/ohong/straude/pull/241). |
| Scope | The final action and explanation in post, comment and account deletion. |
| Decision | Name the object in the confirm button. Spell out dependent data, permanence and anything likely to be confused with the deletion. |
| Rationale | A post and its underlying usage day have different lifetimes. A generic warning cannot tell the builder which one they will lose. |
| Evidence | [Shipped change](https://github.com/ohong/straude/commit/e381bef61386ed3df82d9c655d1cec35e07b8354), [post editor](../../../../apps/web/components/app/post/PostEditor.tsx), [delete handler](../../../../apps/web/app/api/posts/%5Bid%5D/route.ts), [record relationships](../../../../supabase/migrations/20260216190154_create_initial_schema.sql). |
| Exceptions | [Comment deletion](../../../../apps/web/components/app/post/CommentThread.tsx) checks the loaded reply count. [Account deletion](../../../../apps/web/components/app/settings/SettingsClient.tsx) keeps typed confirmation. |
| Bad example | “This action cannot be undone.” followed by “Delete”. Neither identifies the affected records. |
| Good example | “Delete this post?” Say its comments and kudos will go, synced usage stays and deletion is permanent. Finish with “Delete post”. |
| Assumptions | The handler still targets the post and its dependent rows. Recheck the write and relations when changing scope. |
| Open decisions | [Which confirmation controls should be shared?](../references/coverage-gaps.md#confirmation-controls) |

Repeat [the named-action rule](../references/rules.md#ruledestructive-names-action). Avoid copying the account warning into the post editor or offering undo without an undo path.

Watch for incomplete counts. The [comment loader](../../../../apps/web/lib/comments.ts) builds a tree from loaded pages. The [database cascade](../../../../supabase/migrations/20260306204016_comment_threads_and_reactions.sql) removes replies even when they are off screen. When the count is incomplete, “this comment and any replies” describes the consequence without guessing a number.
