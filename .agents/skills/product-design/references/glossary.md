# Straude names

Load when naming a destination, metric, audience or file. Use the local label in instructions that point at a specific control.

| Term | Meaning and boundary | Source |
| --- | --- | --- |
| Straude | Product name in prose. Preserve lowercase `straude` in a terminal command. | [Onboarding](../../../../apps/web/app/%28onboarding%29/onboarding/page.tsx) |
| Feed, Leaderboard, Usage | Feed shows posts. Leaderboard ranks eligible verified usage. Usage shows the builder's personal history. The mobile “Home” tab opens Feed. | [Header](../../../../apps/web/components/app/shared/TopHeader.tsx), [mobile nav](../../../../apps/web/components/app/shared/MobileNav.tsx), [import](../../../../apps/web/app/%28app%29/settings/import/page.tsx) |
| Weekly review, Recap | “Weekly review” opens the private comparison. The share card and its public route have separate audience checks. | [Usage](../../../../apps/web/components/app/usage/UsageView.tsx), [recap page](../../../../apps/web/app/%28app%29/recap/page.tsx) |
| Estimated value at API prices | The estimate in a weekly review. Actual billed charges are unknown. See [open labels](coverage-gaps.md#metric-label). | [WeeklyReview](../../../../apps/web/components/app/recap/WeeklyReview.tsx) |
| Sync, Import usage | The CLI syncs local usage. The web import accepts daily JSON. Manual imports are unverified and excluded from Leaderboard. | [Import Usage Data](../../../../apps/web/app/%28app%29/settings/import/page.tsx) |
| Post, comment, kudo, kudos | A post can refer to a synced day. Its discussion and reactions belong to the post. Use “1 kudo” and “2 kudos”. | [ActivityCard](../../../../apps/web/components/app/feed/ActivityCard.tsx), [post editor](../../../../apps/web/components/app/post/PostEditor.tsx) |
| Team, Workspaces | A Team link identifies an affiliation. A workspace has explicit membership and a separate choice to connect a work source. | [Settings](../../../../apps/web/components/app/settings/SettingsClient.tsx), [sharing disclosure](../../../../apps/web/components/app/workspaces/SharingDisclosure.tsx) |
| The Prometheus List | Page title for `/token-rich`. Navigation currently varies by entry point. | [Company table](../../../../apps/web/components/app/token-rich/PrometheusTable.tsx), [open label](coverage-gaps.md#company-navigation) |
