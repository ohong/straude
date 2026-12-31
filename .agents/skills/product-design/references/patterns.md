# Combining controls

Load when choosing a composition. Check the [web UI guide](../../../../apps/web/components/ui/ui-skill.md) for the underlying parts.

## Form or dialog

Use an inline section for settings that can be reviewed together. Keep a short task launched from a list in the list's context, as in [Suggest a company](../../../../apps/web/components/app/token-rich/SuggestCompanyWidget.tsx). The form owns validation, draft and submit state. Dialog owns focus containment. On success, verify the announcement survives closing the popup.

For irreversible deletes use the existing alert-dialog pattern. Compare [post](../../../../apps/web/components/app/post/PostEditor.tsx), [comment](../../../../apps/web/components/app/post/CommentThread.tsx) and [account](../../../../apps/web/components/app/settings/SettingsClient.tsx) consequences before extracting shared behavior. Apply [the final action rule](rules.md#ruledestructive-names-action).

## Action inside a row

On the [leaderboard](../../../../apps/web/components/app/leaderboard/LeaderboardTable.tsx), desktop users can open the level explanation from a separate trigger. The linked mobile row shows a passive level. When the entire row navigates, move a second action to a sibling or the destination. Check that one tap produces one action.

## Reuse across audiences

Share a renderer when the same facts and layout need to agree. The [recap](../exemplars/pr-recap-card.md) keeps each caller's access check and preserves the signed-in region label. [ChartPills](../../../../apps/web/app/admin/components/ChartPills.tsx) accepts options and a selection. Each chart owns its range and data. Follow [product judgment](product-judgment.md) if sharing would couple failures or permissions.

## Waiting for data

Match the placeholder structure to the final row. Use [RouteLoading](../../../../apps/web/components/app/shared/RouteLoading.tsx) for a whole route. For pagination or an independent panel, keep the rest of the screen usable and place the [retry](resilience.md) where the reader was waiting.
