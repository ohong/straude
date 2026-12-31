# Who would pay for Straude Teams?

An engineering manager, CTO or technical founder at a startup with roughly 5–100 engineers is about to renew Claude Code or Codex seats. Finance wants a reason to renew. The team knows which workflows help, but those stories live in scattered conversations. Our hypothesis is that the buyer will pay for a ten-minute weekly review that connects the two.

The lead can see how widely the tools are used, check gaps before drawing conclusions and ask which habit is worth teaching. Engineers get a reason to show up, too. A teammate can try their debugging technique and give them credit. The team's goal is to spread a useful habit. Spending more tokens earns nothing.

## What the demo shows

Open [the interactive example](/apps/web/app/%28landing%29/teams/page.tsx) at `/teams`. The first screen asks the renewal question and shows a fictional team. No account or workspace read is needed.

- **Is adoption widening?** Harbor Workshop has ten members. Six reported in the first week and eight in the second. Estimated value at API prices rises from $180 to $240. Exclude the two newcomers and it rises to $200. That explains $40 of the increase through participation alone. The [report builder and CSV export](/apps/web/lib/workspace-report.ts) use the same [fictional days](/apps/web/app/%28landing%29/teams/demo-report.ts).
- **What would cover the bill?** At an illustrative $100 per AI seat per month and $100 per engineering hour, ten seats cost the equivalent of ten hours a month. Split evenly among eight contributors, that takes 75 minutes saved each. With six, it takes 100. The calculator uses the buyer's assumptions. API estimates never enter that calculation.
- **What could the team try?** Mina asks Codex for a failing test before a fix. Give her kudos and mark the tip as tried. That completes the five-person challenge. A second tip from the same visitor adds no extra participant. The downloadable recap celebrates participation, a tip-sharing streak and kudos.

A contributor has at least one received day, which may report zero usage. A missing day is unknown. Neither participation nor API value proves productivity, an invoice amount or realized ROI. Ask for a concrete outcome and check quality and rework before crediting saved time.

## What we borrow

| Product | What the buyer or participant gets | Straude’s choice |
| --- | --- | --- |
| [Weave](https://weaveos.com/ai-resources/how-to-track-ai-adoption-metrics-with-weave) | Connects AI usage and spend to pull requests and delivery. Its [Teams plan](https://weaveos.com/pricing) is free to start, with custom enterprise terms. | Let a lead answer one renewal question before connecting anything. Show the difference between a changing group and changing usage. |
| [DX](https://getdx.com/ai-measurement/), [part of Atlassian](https://www.atlassian.com/blog/announcements/the-next-chapter-for-compass) | Gives R&D leaders a broad view of AI investment and delivery. [Core 4](https://getdx.com/dx-core-4/) combines delivery and experience measures. Its public [sales path](https://getdx.com/demo/) starts with a demo. | Start with one team and one recurring review. A team that needs causal analysis or enterprise benchmarking will need more evidence than this report provides. |
| Strava | [Kudos](https://support.strava.com/en-us/articles/15402054-what-is-kudos), [private group challenges](https://support.strava.com/en-us/articles/15401736-how-do-group-challenges-work-on-strava) and [weekly streaks](https://support.strava.com/en-us/articles/15401580-streaks-on-strava) make consistency social. | Recognize the colleague who shared a useful technique. Track a shared goal and the team's own past, with voluntary participation and no employee leaderboard. |

## What a pilot includes

**Start a team pilot** opens [Workspaces](/apps/web/app/%28private%29/workspaces/page.tsx). The owner sends email-specific invite links. Joining alone shares nothing. Each participant can connect a work-only device or OS account, with collection starting the following UTC day. The [sharing disclosure](/apps/web/components/app/workspaces/SharingDisclosure.tsx) explains mixed-device limits, retention and access.

Members see aggregate reports, the roster and source sync status. Prompts and code stay off Straude. Workspace usage stays out of public feeds, profiles, recaps and leaderboards. The activity feed, kudos, challenge, streak, PNG and break-even calculator are local demo features. In a pilot the team can exchange tips in its usual meeting or chat. No automated outcome inference is implied.

## January 2027 price test

Keep personal use and the two-week pilot free. Test **$12 per engineer per month** for Teams, or $120 for a team of ten. That is a proposed fee for Straude, separate from the AI seats in the calculator. At $100 per hour, the review would need to save the team 72 minutes a month in reporting or rework to cover that fee.

Weave already lets teams start free. DX asks buyers to talk to sales. Test a self-serve price inside the proposed $8–15 range against what a sponsor will approve for the review itself. There is no checkout or automatic conversion.

1. **Recruit two teams in early January.** Approach one small founder-led team and one larger team with an engineering manager, both with an upcoming seat decision and work-only sources. Share `/teams`. After ten seconds, ask who it serves and what decision they could make. Offer the sample CSV and copyable proposal for internal approval. Confirm a sponsor and two review dates via the existing [contact channel](https://straude.com/contact). A workspace creation alone does not count as a pilot.
2. **Run two reviews per team.** Allow for the first collection day and compare two complete UTC weeks. Check coverage and the same contributors. Each week invite one voluntary tip and ask who tried it and what changed. Record only team-level feedback with permission.
3. **Ask for a decision by January 31.** Can each sponsor name a renewal, training or workflow decision the review changed? Did a second engineer try a tip? Ask who would approve the exact monthly amount for their team. Count an explicit commitment at that price separately from interest. If neither team would continue, investigate the missing evidence or trust barrier before building billing.
