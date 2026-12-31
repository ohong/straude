# Interface quality

Load for a changed control, layout, dialog or navigation path. Use the [web UI guide](../../../../apps/web/components/ui/ui-skill.md) for tokens and component APIs. The [standing UI decision](../../../../docs/DECISIONS.md#standing-constraints-baseline-ui-fixing-accessibility-fixing-metadata-2026-03-04) records the existing accessibility and metadata checks.

| Inspect | Evidence to collect |
| --- | --- |
| Reading order | Follow the page heading, primary action and outcome in DOM order. Check the [skip link](../../../../apps/web/app/layout.tsx) reaches the intended content. Give new routes a specific title. Check the description and share metadata for public pages. |
| Keyboard | Start before the control. Tab forward and back. The focus indicator must stay visible. Use Enter on a link and Space on a button. Check [return focus](rules.md#rulepicker-returns-focus) after a keyboard dismissal. |
| Forms | Verify that selecting a label focuses its field and that a screen reader can associate the error with the field. Check keyboard submission, one invalid value and a corrected retry. See [Input](../../../../apps/web/components/ui/Input/Input.md). |
| Small screens | Try a long handle, large totals and a narrow phone. The main action must remain reachable above the safe area or by scrolling. Check for clipped values and horizontal page overflow. The [leaderboard](../../../../apps/web/components/app/leaderboard/LeaderboardTable.tsx) changes markup at the breakpoint. Inspect both trees. |
| Dialogs | Inspect the title, initial focus, Tab boundary, Escape, cancel, completion and the return target. Keep actions reachable when a keyboard shortens the viewport. See [the company form](../../../../apps/web/components/app/token-rich/SuggestCompanyWidget.tsx). |
| Theme and motion | Check text, focus, disabled and error colors against the actual background in both themes. Check reduced motion with the content already readable. The [global fallback](../../../../apps/web/app/globals.css) shortens transitions. Avoid gating task completion on animation end. |

For a refactor, compare the same viewport, theme, data and focus state. A screenshot can show wrapping. It cannot verify keyboard order, a mutation or a permission check.
