# What Straude kept and cut

## Coverage

On 2026-12-29 at [6401193f](https://github.com/ohong/straude/commit/6401193fc853ab668195a1c236bd69382ca0e225), compared the latest 100 reachable commits with the latest 100 by `Oscar Hong`. The union is 103 commits, including 39 merges. Reviewed messages, indexed the patches including merge diffs against first parents and inspected the deciding hunks. Counted a change and its merge once. Reproduce with `git log -100 --format=fuller -p --diff-merges=first-parent 6401193f` and again with `--author='Oscar Hong'`.

Read the [README](../../../../README.md), [project instructions](../../../../CLAUDE.md), [decisions](../../../../docs/DECISIONS.md), changelog, CLI and API contracts, incident and performance notes, and the existing email and analytics skills. No repository `AGENTS.md` was present. Checked descriptions, comments and review threads on 31 merged PRs in the sample and 16 related earlier PRs. For example, [#161](https://github.com/ohong/straude/pull/161) has an automated warning about mocked browser coverage. Neither automated review nor an author field alone establishes Oscar’s intent. These are inferences. The individual decisions cited below have narrower scope.

## P1

- [e41e319a](https://github.com/ohong/straude/commit/e41e319a4e3d96b041e8cf6430503edcd61c07e9) · `apps/web/app/admin/components/UsageValueConcentration.tsx` · [#211](https://github.com/ohong/straude/pull/211) renamed `apps/web/app/admin/components/RevenueConcentration.tsx` and moved `apps/web/app/api/admin/revenue-concentration/route.ts` to `apps/web/app/api/admin/usage-value-concentration/route.ts`. API prices cannot establish payments.
- [7c880caa](https://github.com/ohong/straude/commit/7c880caa5926c31efd315f16419e4fc04fbfddbb) · `apps/web/app/(landing)/page.tsx` · [#222](https://github.com/ohong/straude/pull/222) switched to days logged and retired a session achievement. Multiple devices can contribute to one day.
- [67011ff6](https://github.com/ohong/straude/commit/67011ff62168c9f7a96d8086e89b3cee13f48207) · `supabase/migrations/20261222090100_rank_synced_usage_only.sql` filters all four ranking views on verified usage. A plausible manual total still lacks the evidence to change rank.
- **Tension.** [2a00d3a2](https://github.com/ohong/straude/commit/2a00d3a2479fdd974234873de4d0f4dcd8788ee0) · `apps/web/lib/usage-view.ts` preserves unattributed remainders for a member. Incomplete attribution need not erase a real total. This does not establish actual billing or hours worked.

Current behavior appears in the [Usage calculations](../../../../apps/web/lib/usage-view.ts) and [ranking views](../../../../supabase/migrations/20261222090100_rank_synced_usage_only.sql).

## P2

- [b337e12e](https://github.com/ohong/straude/commit/b337e12e8adf96cd84b7759b4956361d57c84992) · `supabase/migrations/20260507000200_rollback_codex_sql_repairs.sql` reversed aggregate-based repairs. Only the local logs could distinguish billed input from cached context. Some inflated days would wait for another sync.
- [50a7fdc9](https://github.com/ohong/straude/commit/50a7fdc9c75cc463d17b74e674188b9d2cfee8e6) · `packages/cli/src/lib/sync-state.ts` · [#221](https://github.com/ohong/straude/pull/221) saves size-bounded batches before transmission and tracks their predecessors. A crash costs a retry without forfeiting the remaining days.
- [b29d722d](https://github.com/ohong/straude/commit/b29d722d7a46c2c440a452d9e3bab0be2e50037a) · `packages/cli/src/commands/push.ts` · [#225](https://github.com/ohong/straude/pull/225) collects protected dates into one warning across resumed and new work. A warning does not credit a rejected date.
- **Tension.** [af7261a7](https://github.com/ohong/straude/commit/af7261a7739ee4d02cc1e46435d618aa2320e0ee) · `apps/web/__tests__/integration/usage-submit.test.ts` · [#163](https://github.com/ohong/straude/pull/163) permits a strictly newer trusted collector to correct an overcount. For same-version regressions, [recovery rules](../../../../docs/CLI_OPERATIONS.md#snapshot-recovery) distinguish automatic historical catch-up from explicit pushes, today, first sync and migration. Never extrapolate this to an unaudited rewrite.

Compare the [client’s catch-up filter](../../../../packages/cli/src/commands/push.ts) with the [storage version checks](../../../../supabase/migrations/20261221090300_submit_active_account.sql). A server guard inside the RPC does not replace the newer [shared collector floor](../../../../packages/shared/src/usage-protocol.ts) at ingress.

## P3

- [06625552](https://github.com/ohong/straude/commit/066255527c51c172eee8958f2265547ef5c57954) · `supabase/migrations/20261121084848_explicit_profile_audiences.sql` defaults new profiles to private. A pending request does not count as an accepted follow. Existing profile choices survive.
- [45465de2](https://github.com/ohong/straude/commit/45465de2ec72415a6a5c42771a6eca6986919473) · `apps/web/app/api/posts/[id]/share-image/route.tsx` · [#219](https://github.com/ohong/straude/pull/219) limits a private image export to the owner and disables shared caching, even for an otherwise readable post.
- [165a0756](https://github.com/ohong/straude/commit/165a0756bf2a65a9235b4f06361678d0a5bc6c37) · `supabase/migrations/20261106201022_private_workspaces.sql` · [#168](https://github.com/ohong/straude/pull/168) uses explicit membership and a separate store. Enrolled work sources cannot feed public aggregates. This is a contributor implementation merged by Oscar.
- **Tension.** [194a4cdd](https://github.com/ohong/straude/commit/194a4cddfd1445f2629391bf7aedc7d84142b120) · `supabase/migrations/20261221090000_activity_summary_visibility.sql` allows accepted followers to read some private summaries. Blanket owner-only access would break the social contract. Membership removal stops future access without promising erasure of prior contributions.

Compare [private downloads](../../../../apps/web/app/api/posts/%5Bid%5D/share-image/route.tsx) with [direct activity reads](../../../../apps/web/__tests__/integration/activity-visibility.test.ts).

## P4

- [56870839](https://github.com/ohong/straude/commit/568708392f4ea9216708c9e34f921cec666e7ce7) · `apps/web/app/api/prompts/route.ts` · [#223](https://github.com/ohong/straude/pull/223) removed the [previous GET and POST route](https://github.com/ohong/straude/blob/001c75b077591278d343d9f9e8c5a5c2222ee2e0/apps/web/app/api/prompts/route.ts), discovery and moderation together to focus on teams. The table remained because deletion was outside the decision. [3b9674ae](https://github.com/ohong/straude/commit/3b9674ae47557dcfeb1e1a886816e95e82154eb3) · `apps/web/__tests__/integration/activity-visibility.test.ts` retained the privacy check.
- [b93e7e9f](https://github.com/ohong/straude/commit/b93e7e9fe6f3cb8f7941252792202f8de92991a1) · `packages/cli/src/commands/push.ts` · [#177](https://github.com/ohong/straude/pull/177) offers a skippable headline after an interactive sync. Failure leaves the sync successful and points to the editor. No extra step for scheduled runs.
- **Tension.** [80e33b6b](https://github.com/ohong/straude/commit/80e33b6bd05166fd1b70ecc5e5e78b96c4691c7b) · `apps/web/components/app/challenges/Challenges.tsx` · [#188](https://github.com/ohong/straude/pull/188) added a dedicated group surface with a distinct job. Members select builds to reach three days together. Neither a blanket ban on social pages nor a mandate for employee comparisons follows.

See the [conditional note write](../../../../apps/web/app/api/posts/%5Bid%5D/build-note/route.ts) and [challenge gallery](../../../../apps/web/components/app/challenges/Challenges.tsx).

## P5

- [6401193f](https://github.com/ohong/straude/commit/6401193fc853ab668195a1c236bd69382ca0e225) · `apps/web/components/app/recap/RecapCard.tsx` · [#232](https://github.com/ohong/straude/pull/232) reuses one card while preserving the public page’s sizing and copy and the preview’s accessible region.
- [94722831](https://github.com/ohong/straude/commit/947228317382a9d51d2d113557bf59ddea00ef2d) · `apps/web/app/admin/components/ChartPills.tsx` · [#231](https://github.com/ohong/straude/pull/231) centralizes the buttons. Each chart still owns its ranges, state and filtering.
- [db6db4e6](https://github.com/ohong/straude/commit/db6db4e6f36ac7401bb77d35a93131d12fe7832f) · `packages/shared/src/usage-protocol.ts` · [#162](https://github.com/ohong/straude/pull/162) gives CLI and server one collector floor. The submit route still distinguishes a CLI snapshot from a web import.
- **Tension.** [9013c0eb](https://github.com/ohong/straude/commit/9013c0eb99a121f8cd2f70d6ba9a0790e9022a49) · `apps/web/app/(app)/recap/page.tsx` · [#204](https://github.com/ohong/straude/pull/204) loads private comparisons and the share card independently. Reuse ends where one database failure could take down both jobs.

Compare the [shared card](../../../../apps/web/components/app/recap/RecapCard.tsx) with the [independent loaders](../../../../apps/web/app/%28app%29/recap/page.tsx).
