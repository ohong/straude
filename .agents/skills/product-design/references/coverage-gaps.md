# Open decisions for Oscar

These are questions, not new rules. Preserve the current behavior on each surface until Oscar resolves its scope. Record the answer and date with the linked evidence.

## Metric label

Should compact dollar labels use “Estimated value” everywhere, or keep shorter words with an explanation nearby? [Usage](../../../../apps/web/components/app/usage/UsageView.tsx) says “Cost”. [RecapCard](../../../../apps/web/components/app/recap/RecapCard.tsx) switches between “total spend” and “estimated value at API prices”. The underlying meaning is settled by [design-principles/P1](../../design-principles/SKILL.md#p1). Only the short label is open.

## Company navigation

Should all links to `/token-rich` say “Prometheus List”, or should visitors see “Company Rankings” until they know the name? Compare the [guest header](../../../../apps/web/components/app/shared/GuestHeader.tsx), [landing navigation](../../../../apps/web/components/landing/Navbar.tsx) and [destination](../../../../apps/web/components/app/token-rich/PrometheusTable.tsx). Keep the destination and existing labels intact pending a decision.

## Confirmation controls

Should post, comment and account deletion share a destructive Button variant, or also a common confirmation dialog? [Posts](../../../../apps/web/components/app/post/PostEditor.tsx) and [comments](../../../../apps/web/components/app/post/CommentThread.tsx) share much of their markup. [Account deletion](../../../../apps/web/components/app/settings/SettingsClient.tsx) requires a typed sentence and different focus handling. Preserve those safeguards and the [named final action](rules.md#ruledestructive-names-action) under either design.
