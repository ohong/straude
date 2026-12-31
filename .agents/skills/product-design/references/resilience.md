# Resilience

Load when the user waits, submits, changes audience or retries. Trace each branch to what the server actually accepted. Show the most specific known result.

| Situation | Preserve | Recovery to verify |
| --- | --- | --- |
| First read fails | Keep failure distinct from a successful empty result. | [FeedList](../../../../apps/web/components/app/feed/FeedList.tsx) offers Retry on an error. The empty message depends on the selected feed. |
| A later page fails | Keep existing rows and the current cursor. | [Retry the failed page](rules.md#rulekeep-loaded-rows) without appending a stale response from the previous tab. |
| A write is pending | Guard repeat submission. Retain the input and object identity. | In [Settings](../../../../apps/web/components/app/settings/SettingsClient.tsx), verify pending disables the submit action and a failure allows correction. Only show saved status after success. |
| Only some dates import | Distinguish accepted dates from failed dates. | [Import](../../../../apps/web/app/%28app%29/settings/import/page.tsx) can show results and an error together. Name the dates still needing retry. A network failure without a response cannot establish which dates were accepted. |
| Usage arrives but setup fails | Keep the observed usage and identify the incomplete step. | Follow [first sync](surfaces-onboarding.md). Recheck setup without directing the user to submit the day again. |
| The viewer changes or loses access | Recheck the exact read, export or action. Clear sensitive details when access ends. | Follow [design-principles/P3](../../design-principles/SKILL.md#p3). Compare [private export](../../../../apps/web/app/api/posts/%5Bid%5D/share-image/route.tsx) with the public link. |
| A draft or delivery fails | Keep the draft with its post or recipient. Show failure on the affected item. | [PostEditor](../../../../apps/web/components/app/post/PostEditor.tsx) reads a local draft before autosave. [Messages](../../../../apps/web/components/app/messages/MessagesInbox.tsx) tracks failed delivery per message. Test switching recipients before retrying. |

Avoid promising local recovery without checking that the write completed. For independent sections verify that a failed panel leaves its neighbor usable, as in [the weekly review and share card](../../../../apps/web/app/%28app%29/recap/page.tsx).
