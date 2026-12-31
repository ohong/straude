# Straude interaction rules

**Load when** reviewing the actions and states below. **Canonical owner** for these IDs is product-design. The [design principles](../../design-principles/SKILL.md) own product trade-offs and the [web UI guide](../../../../apps/web/components/ui/ui-skill.md) owns control conventions. Each rule below applies only to the named scope.

## rule/destructive-names-action

- **Scope** — Final confirmation for deleting a post, comment or account.
- **Rule** — Label the final action with a verb and the affected noun. Say what disappears, what survives when easy to confuse, and whether the action can be undone. Keep Cancel available before commitment.
- **Why** — A builder can remove the social post while keeping the synced usage. Account deletion has a different scope.
- **Exceptions** — The trigger that opens a confirmation can be shorter. Discarding unsaved edits has a different consequence. Keep the account's typed confirmation.
- **Source** — [PostEditor](../../../../apps/web/components/app/post/PostEditor.tsx), [post DELETE](../../../../apps/web/app/api/posts/%5Bid%5D/route.ts), [comment and kudos relations](../../../../supabase/migrations/20260216190154_create_initial_schema.sql), [CommentThread](../../../../apps/web/components/app/post/CommentThread.tsx), [Settings](../../../../apps/web/components/app/settings/SettingsClient.tsx), [#241](../exemplars/pr-microcopy.md).

## rule/actionable-failure

- **Scope** — A failed user action with a known next step.
- **Rule** — Name the failed operation and offer a recovery the current view supports. Keep the error by the affected action and expose it to assistive technology.
- **Why** — Repeating an expired authorization link or a denied clipboard write can fail indefinitely.
- **Exceptions** — When the cause is unknown, describe only the observed failure. When a retry button is present, its label can carry the next step.
- **Source** — [CLI authorization](../../../../apps/web/app/cli/verify/page.tsx), [profile sharing](../../../../apps/web/components/app/profile/ProfileSharePanel.tsx), [feed](../../../../apps/web/components/app/feed/FeedList.tsx).

## rule/confirm-before-handoff

- **Scope** — First-sync completion.
- **Rule** — Offer “View my usage” after confirmed setup and the survey step. Require a returned post URL for “View synced post”.
- **Why** — A receipt and a linked post are separate facts.
- **Exceptions** — People may explore the feed without syncing. That path carries no success claim.
- **Source** — [First-sync phases](surfaces-onboarding.md), [#244](../exemplars/pr-first-sync.md).

## rule/keep-loaded-rows

- **Scope** — Fetching more posts in the selected feed.
- **Rule** — Keep loaded posts when the next page fails. Place Retry after them and request the same cursor.
- **Why** — A read failure should preserve the reader's place.
- **Exceptions** — First-load failures have no rows. When the viewer or filter changes, discard responses for the old selection.
- **Source** — [FeedList](../../../../apps/web/components/app/feed/FeedList.tsx).

## rule/picker-returns-focus

- **Scope** — Keyboard use of the profile country selector.
- **Rule** — Focus search on open. Enter commits the highlighted option. Escape closes without changing the saved selection. Return focus to the trigger after either action or clearing.
- **Why** — Search replaces the trigger in the DOM. Removing a focused input can otherwise leave keyboard users at the start of the document.
- **Exceptions** — A click outside or tabbing away gives focus to the user's next target. With no matches, Enter has no selection to commit.
- **Source** — [CountryPicker and its list](../../../../apps/web/components/ui/CountryPicker/CountryPicker.md).

## rule/share-by-audience

- **Scope** — Public recap links and owner downloads.
- **Rule** — Check profile visibility before offering public link sharing. For a private profile explain the restriction and keep the permitted owner download available.
- **Why** — Seeing a personal preview does not establish that a recipient can open the URL.
- **Exceptions** — Check the actual endpoint for other exports. Never infer permission from a similar preview.
- **Source** — [Signed-in recap](../../../../apps/web/components/app/recap/RecapPage.tsx), [public read](../../../../apps/web/app/recap/%5Busername%5D/page.tsx), [design-principles/P3](../../design-principles/SKILL.md#p3).

## Examples

| Rule | Bad | Good |
| --- | --- | --- |
| destructive-names-action | “Are you sure?” → “Confirm” | “Delete this post?” Explain that comments and kudos go, synced usage stays and deletion is permanent. Offer “Cancel” and “Delete post”. |
| actionable-failure | “Something went wrong.” | “Could not copy the PNG. Try Download PNG instead.” |
| confirm-before-handoff | Celebrate when a command is copied. | Show waiting until usage arrives. Show completion after setup succeeds. |
| keep-loaded-rows | Empty the feed after a page-two error. | Keep page one and offer Retry at the end. |
| picker-returns-focus | Escape clears the selected country. | Close search, preserve the country and focus its trigger. |
| share-by-audience | Copy a private URL as if anyone can open it. | Explain the visibility requirement and offer Download PNG to the owner. |

## Coverage gaps

[Oscar's open choices](coverage-gaps.md) include cross-surface labels and how much of a destructive dialog should be shared.
