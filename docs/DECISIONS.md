# Architecture & Design Decisions

## Keep authorization tied to the resource being read (2026-12-30)

Group membership exposes names and progress. Each embedded post still follows the viewer's post permissions. Profile pagination carries the owner's ID because the viewer and author can differ. Anonymous readers get a placeholder for private embeds so existing links keep rendering.

Keep public user columns explicit in grants and feed projections. A partial grant can leave fields missing, while serializing the whole row can expose later additions. Restrict privileged functions to their intended callers and pin their search paths. Notification deduplication needs a server read because authors cannot see recipients' notifications. Recaps need the same protected freeze count as profiles.

Store only accepted follows in the relationship table. Lock the recipient when deciding a request so a concurrent privacy change cannot grant access. Account deletion leaves a tombstone, so dependent cleanup cannot rely on cascades alone. Serialize deletion with profile updates, joins and submissions. Keep shared domain icons when deleting an individual profile.

## Preserve evidence across sync and repair (2026-12-30)

Choose the outcome for an entire date before writing its sources. Lock the inventory and check collector versions even for sources a replacement would delete. Preserve omitted sources during partial updates. Track legacy remainders separately because older totals cannot reliably be assigned to a tool. Keep v1 responses available while installed clients rely on them. Pasted imports lack the version evidence required of CLI submissions.

Take the reconciliation lock before candidate rows. A pending pair blocks both devices. Recheck the current pair after every merge because earlier merges can change the surviving device. Keep manual separation decisions through new evidence. Record before and after values under lock and undo merges in reverse order only when the chain still matches. Ignore trigger-only timestamp differences. Preserve explicit title edits even when the submitted text matches a generated title.

Keep workspace membership, source enrollment and removal under the same workspace lock. Fence public submissions for enrolled installations and their aliases. An older client can label post-consent UTC usage with an earlier local date. Write the private destination before remote enrollment and stop older automation first. A failed enrollment can delay sync but must never redirect work data to the public feed.

## Keep CLI recovery independent of diagnostics (2026-12-30)

Bind retry state to verified ownership or the exact unknown credential. Keep privacy markers across logins and leave unreadable markers in place so a later run still fails closed. A refresh from an earlier session must not overwrite a concurrent sign-in. Only interactive requests can reopen the browser. Keep request attempts and retries within one deadline.

Preserve the original failure during cleanup. A directory sync may be unsupported after a successful rename. A diagnostic write, optional note, closed output pipe or telemetry shutdown must not change the sync result. Keep an existing failure exit code when a pipe closes. Load telemetry lazily and flush before short commands exit. Send allowlisted error labels and status codes with a fresh error object because nested exceptions can contain paths and collector output. Keep source maps outside the published package.

## Keep browser identity and optional setup separate (2026-12-30)

Consume an anonymous identity once, before an account switch. Share SDK initialization and gate retries on current consent. On withdrawal, discard pending work and avoid recreating an identity. A later opt-in starts fresh. Server milestones require consent on that request. Deduplicate repeated delivery by insertion identity.

Let users reach sync before optional profile enrichment completes. Only the request that transitions the onboarding flag starts follow-up work. Keep older survey responses readable as arrays. Follow a referrer in one direction because the referrer has not agreed to a reciprocal follow. Exclude self-interactions from social rewards.

## Keep public reads bounded and date-correct (2026-12-30)

Order activity by usage date because backfills create many posts at once. Interpret calendar dates in local time to avoid moving a day backward west of UTC. Apply the user's timezone before streak grace and freezes. Start independent reads together and enrich the feed without waiting for pending posts. Keep privacy lookups request-scoped.

Page through uniquely ordered results using the actual response length. A requested range can exceed PostgREST's cap. Recheck boundary groups and day versions when sync can change data during pagination. Derive related counts from the same cohort. Accumulate disjoint spending buckets before showing cumulative shares. Keep chart colors stable across windows and identify unpriced models without inventing a price.

Publish refreshed snapshots atomically. Count a refresh as successful only once the public reader can retrieve it. Show a placeholder when no public snapshot is available and revalidate the age display hourly. The profile radar has a separate live fallback that shares sorted distributions across requests to bound repeated work.

## Bound image decoding and preserve interaction semantics (2026-12-30)

Validate remote image destinations before connecting and retain the original hostname for TLS. Bound time and bytes even when the declared length is missing or wrong. Sniff image bytes before passing them to Satori because an unsupported format can fail the entire card. Fall back to a layout without the image. Use SVG gradient definitions for embeds.

Browsers can report HEIC as generic binary data. Check the file signature, load the decoder only when needed and keep compressed uploads below the platform body limit. Preserve animated GIFs. Derive team icons on the server and prevent a slow failure from replacing a successful lookup.

Keep nested mention links independently usable inside clickable cards. Load a saved draft before autosave starts. Bridge every missing message page before joining incoming history, accounting for concurrent older-page reads. Update search URLs without issuing a duplicate server query.

## Isolate real-service tests and release artifacts (2026-12-30)

Run suites that truncate shared tables serially. Use Auth to initialize fixtures and reconcile ambiguous timeouts before retrying creation. Populate the environment before importing routes that capture configuration. Join deferred work before teardown. Restrict destructive fixtures to loopback, isolate CLI homes and restore global snapshots and caches after the test.

Exercise consent with the real SDK and a local transport. Account for browser automation filtering and observe a full retry interval after withdrawal. Keep production request checks active. Measure real pages after hydration and fail missing paint measurements. Test the packaged CLI bytes intended for publication, including the native launcher. Check registry integrity before retrying a publish because an absent version can produce JSON error output.

## Move pull request checks off GitHub Actions (2026-12-25)

**Decision:** Use Vercel preview builds and `bun run ci` on the owner's Mac mini for pull requests. Keep release publishing and other non-CI workflows on GitHub Actions.

**Alternatives considered:** Keep GitHub-hosted Actions or register the Mac mini as a self-hosted Actions runner.

**Why:** Vercel already builds the web app. Running the same command as the pre-push hook on the Mac mini avoids hosted runner usage and the work of maintaining a self-hosted runner.

**Trade-off:** PRs lose the automatic Linux and Windows packaged-CLI matrix. Database integration and browser tests also lose automatic coverage. Run them on demand with the local Supabase stack.

## Retire community prompts (2026-12-22)

**Decision:** Remove the submission widget, `/prompts` page, admin inbox, and related APIs. Keep kudos and comments unchanged.

**Why:** Straude is narrowing its social features to focus on teams. Hiding the widget alone would still allow submissions through the API.

Deleting submission data was not approved, so we kept the `prompt_submissions` table and its 25 rows. Account deletion still covers the table.

## Split saved CLI usage by day before submission (2026-12-21)

**Decision:** Partition personal usage by the serialized request size, including the envelope, and save all parts atomically before sending any. Keep each day intact. Only a confirmed predecessor unlocks the next part for advancing sync progress or completing migration. Until then, store progress separately from the version-1 fields that older schedulers act on.

The first saved migration fixes the last date eligible for authoritative corrections. A rolling end date would let a rejected day disable regression checks on newer usage. An oversized snapshot remains recoverable after it leaves the scan window, when it no longer holds migration open.

**Why:** Retrying an unchanged request over 256 KiB fails every time. Splitting only in memory loses retry progress after a crash. Splitting a day would turn a complete daily snapshot into partial updates, so an oversized day stays saved while other dates sync.

## Keep stored usage during automatic catch-up (2026-12-11)

A smaller snapshot can block every subsequent seven-day sync when the local logs no longer cover a past date. Overwriting the stored day would risk losing usage. Retrying the same snapshot indefinitely would hold back later days.

During incremental sync and collector upgrades, the CLI advances past a historical `usage_regression_rejected` with a warning. The server still rejects the whole date, so the CLI excludes it from totals and only records a successful submission if another date succeeded. Explicit pushes stay strict so users can verify recovery after restoring their logs.

## Rank only verified usage (2026-12-21)

All four leaderboard views count only daily usage with `is_verified = true`. The daily view selects each user's latest verified date within its existing window so a newer manual import cannot displace it.

Filtering in the views keeps every leaderboard reader consistent with the import page. Filtering in individual clients would leave other readers counting imports. The underlying usage rows, personal and site totals, levels and streaks stay unchanged.

## Keep prompt reads on the server and guard repair rollbacks (2026-12-21)

**Decision:** Only the server's service client reads prompt submissions. The server checks the session, filters visible prompts and omits anonymous authors from community responses. A repair rollback requires the recorded ledger count to match and the recorded results to match the current rows except for `updated_at`, which triggers refresh during restoration. Batches without a recorded count cannot be rolled back.

**Why:** A row policy cannot hide an author's identity on a visible prompt. A masking view would need extra write handling to preserve moderation and author joins. Restoring a repair snapshot unconditionally could erase a later sync or post edit.

## Keep the private weekly review independent of the recap card (2026-12-10)

The private recap page renders the review before the sharing tools. Each section loads on its own. A separate review route would split the existing recap journey. Embedding the review in Usage would add its database reads to the explorer.

The review compares matching elapsed weekdays in UTC. It uses the personal daily totals and attributes estimated value to tools and models within each day's recorded total. Missing days and unrecorded attribution stay visible. A timestamp from the submission ledger confirms that Straude received at least one day of personal usage. Older histories can fall back to the latest recorded usage date.

## Enforce codebase hygiene and safety invariants deterministically (2026-12-08)

**Decision:** Move recurring codebase rules from prose guidelines into fast deterministic checks run locally and in CI:
- Replace the `apps/web`-only `depcheck` wrapper with workspace-wide `knip` (`bun run knip`) covering unused files, exports, types, and dependencies with zero allowed findings.
- Enforce client/server import boundaries (`components/**` cannot import server-only Supabase/auth/admin/email modules) and ban legacy `SUPABASE_ANON_KEY`/`SUPABASE_SERVICE_ROLE_KEY` references in ESLint.
- Typecheck all `__tests__` directories across `@straude/shared`, `@straude/web`, and `packages/cli`.
- Run zero-mock, millisecond invariant suites covering accounting conservation, canonicalization permutation invariance, semver boundaries, SSRF/storage allowlists, open-redirect guards, CLI JWT 30-day `oiat` ceilings, CSV formula escaping, `proxy.ts` route-registry parity, and post-baseline `SECURITY DEFINER` `SET search_path` hygiene.

**Why:** Removing dead code, legacy APIs (such as unlocked `saveConfig`/`savePendingBatches`), and test-only exports shrinks the surface area that coding agents can copy incorrectly, while deterministic checks catch regressions cheaply without heavy formal tooling or brittle mocked unit tests.

## Build the personal Usage page from per-tool daily rows (2026-11-25)

**Decision:** `/usage` reads `usage_agent_daily` for the signed-in member only, through the service client after the session is verified, because that table is closed to browser roles. The server loads the last 90 days once and sends date x tool x model cells summed across devices. The 7, 30 and 90-day windows, the cost/tokens metric and the tool filter are computed in the browser from that one payload, so switching them needs no request. The window ends on today in the member's profile timezone, or on their latest stored date if a device is ahead of it.

**Accounting:** Each stored row's own totals are authoritative. Whatever its model breakdown does not account for is kept in an "Unattributed" cell, so model totals include the full stored usage. Rows synced before per-tool tracking appear as an "Earlier syncs" tool; their remainder tokens count as unattributed, not as reasoning. The model table combines unattributed remainders below half a cent with no tokens across tools and shows the combined row only when it reaches half a cent.

**Alternatives:** `daily_usage` is readable by the member directly but has no tool dimension and only model cost, so it cannot split tokens by tool or model. A SQL aggregate per window would send less data but needs a request per control change and a second implementation of the accounting rules. A charting library was already a dependency, but a layered per-tool area chart with a shared crosshair is about 300 lines of SVG and keeps the page's script small.

**Limits:** Cost by token type and cache savings are not shown: cost is stored per model, not per token type, and there is no price table. Sessions are not stored per tool, so the page counts active days. Usage is daily, so there is no hourly window. Dollar figures are API-rate estimates, not invoices.

## Compare private weekly usage with participation and coverage visible (2026-11-06)

**Decision:** Use UTC Monday-start weeks for private reports. The current week ends at today; its comparison ends on the corresponding weekday of the previous week. Explicitly label the current day and week incomplete. Count people with any received day, including a recorded zero, as contributors. Show total change alongside change for people represented in both periods and counts of new/absent contributors. This avoids implying that participation growth means every person changed behavior. The same-contributor comparison can still have unequal coverage; the report says so.

**Coverage:** Count received versus expected source days from consent through removal, including weekends, and distinguish no source, no receipt, stale receipt, and stale data dates. Retained contributions remain part of historical reports after removal. A receipt confirms locally recorded priced usage only: missing local logs and unpriced external models limit completeness. A source cannot silently replace positive token counts with smaller snapshots; restore its logs to retry. Explicit collector corrections remain separate work.

**Export:** Screen and CSV use one authorized snapshot and aggregation function with identical filters and boundaries. All dollar columns state estimated API-price value; actual billing remains unknown. Export aggregate tool/model figures and participation counts, without employee rankings. Escape spreadsheet formulas in collector labels. Personal recap improvements remain authenticated, while existing community comparisons and public recap behavior remain available.

## Keep work-only collection separate from community usage (2026-11-06)

**Decision:** Private workspaces use explicit owner/member membership and verified-email invitations. Public affiliation badges and email domains confer no access. Store private source/day tool and model aggregates separately from `daily_usage`, posts, recaps, and leaderboard inputs. Only the server can access the tables or call the transactional membership/sync RPC; each scoped operation checks current membership under the workspace lock. Removal revokes sources and outstanding invitations, denies further access, and retains past contributions. Rejoining requires a new source consent window.

**Collection alternatives:** The current collector returns daily aggregates by tool/model without account or project identity. Account filtering on a mixed device cannot reliably recover this distinction. The supported option is an explicitly designated work-only device or OS account. Start at the next UTC midnight and collect in UTC, avoiding accidental inclusion of earlier activity in a partially elapsed daily aggregate. The server rejects earlier dates, future dates, and dates outside the existing 30-day backfill window. A separate durable CLI routing marker survives credential resets and never replays the personal outbox into a workspace. Public storage triggers reject every write from enrolled current, legacy, and canonical source identities, including historical retries. An older sender's local calendar date cannot safely establish whether its aggregate contains post-consent UTC activity. Existing personal records remain stored and other personal sources remain usable.

**Observed state:** Enrollment is not a sync. Successful source/day receipts, including explicit zero records, establish first sync and freshness. No prompts or code are submitted. Stopping older installed automation at enrollment prevents it from invoking a public-only build; private automation requires a durable installed compatible CLI and its existing scheduler diagnostics. A compatible CLI must be installed before source enrollment; no release is performed by this change.

**Limits:** A work-only designation is a user assertion, not account classification. Copies of the same logs enrolled as distinct sources can still double count. The existing collector-accuracy and recovery work in PRs #162–#165 is separate and must be assessed before a release. Private contributions do not change the existing cumulative-spend north-star definition. Dollar estimates describe API-price value, not invoices or employee performance.

## Reject profile saves after account deletion (2026-11-05)

**Problem:** Account deletion omitted team affiliation fields. Clearing them alone still allowed a PATCH authenticated before deletion to restore affiliation after slow favicon discovery finished.

**Decision:** Clear both team fields and set an internal `users.deleted_at` marker in the same anonymization update. Every profile PATCH atomically requires that marker to be null when Postgres applies the write. A stale save returns 409. The migration recognizes historical deletions using both the exact per-user tombstone username and an Auth ban, and clears their team fields.

**Rollout:** Pause profile writes and drain old PATCH/DELETE workers, apply the migration, deploy the route change, then resume writes. Migration-first alone is insufficient during an overlapping rollout: an old DELETE completing after the backfill would leave an unmarked row. If old workers overlapped the migration, rerun its reconciliation UPDATE after they drain and before resuming writes. The route depends on the new column, so deploy it after the migration.

**Alternatives:** Rechecking Auth before saving leaves a race between that check and the update. A username-prefix guard could reject active users with similar names. A durable marker gives an explicit lifecycle boundary without changing normal concurrent profile saves or deleting retained rows and shared favicon assets.

**Verification:** A real Supabase regression pauses PATCH during favicon discovery, deletes the account, resumes PATCH, and checks that it returns 409 while anonymous readers see null team fields. Wrong username confirmation and ordinary team saves remain covered.

## Preserve source provenance and explicit device choices (2026-10-28)

**Decision:** Check collector provenance before every overwrite and implicit or authoritative source deletion. A known newer stored collector blocks an older incoming snapshot for the whole date. Keep-separate remains a durable user decision; token overlap updates its evidence but does not reopen or automatically merge it. Matching token totals are evidence under the existing hostname rule, not proof that two physical devices are identical.

**Pending recovery:** Recollect a below-floor durable payload using its original date and timezone intent. Require every formerly reported date and named source before atomically replacing the payload with a fresh request ID. Preserve the original on collection, pricing, persistence or coverage failure. A source with no partition identity requires manual recovery. Source presence cannot prove that every log within that source remains available; lower corrections still rely on complete source-owned snapshots.

**Alternatives:** Allowing older monotonic growth restores known overcounts. Reopening explicit choices silently changes user intent. Dropping outdated outboxes loses recoverable work. Broad historical repair remains outside the normal submission path. New upgrade batches use the existing incremental outbox mode; finish any earlier `collector_upgrade` batches before downgrading to an older client.

**Rollout:** Apply the existing accounting migrations in dependency order, then `20261028090012_usage_accounting_replay_guards.sql`. Coordinate a supported CLI release before enforcing the server floor. These source changes do not authorize production migrations or historical corrections.

## Make optional lifecycle analytics request-consented (2026-10-28)

**Decision:** Optional web capture requires the current request's accepted analytics cookie and an explicit server-helper consent input. No browser consent is inferred from CLI bearer authentication. SDK capture rechecks the live cookie; withdrawal opts out and clears persistence, while the same-origin ingest proxy also rejects queued requests without consent. Necessary authentication, referral, onboarding and usage writes continue independently.

**Identity and meaning:** Signup, first confirmed web sync and completed onboarding use the authenticated user ID and stable per-user insertion IDs. Confirmation denotes accepted usage; completion is emitted only by the successful profile completion route. Anonymous links are consumed after authentication so account switches cannot reuse them. Raw receiver deliveries and unique insertion IDs are separate counts; local receiver acceptance does not establish provider ingestion or deduplication.

**Alternatives:** Browser-only guards leave server forwarding and retry queues active. Persisting browser consent in CLI credentials would couple independent telemetry policies and make withdrawal stale. Request-local denial is simpler and preserves the documented boundary.

## Keep durable public snapshots truthful (2026-10-28)

**Decision:** Retain the scheduled snapshot design, paginate with stable ordering and exact-count checks, and calculate totals and distributions from one consistent non-seed cohort. Report success only after persistence; invalidate public pages after a successful write. Missing capture time remains unavailable, and an old capture stays visibly stale after 48 hours. Labels distinguish estimated usage cost, people, latest recorded streak days and actual percentile groups.

**Alternatives and limits:** A new database aggregation architecture adds deployment scope. The paginated repair removes the row cap and mismatched RPC exclusions, but separate page queries are not an MVCC snapshot: same-count in-place concurrent edits can still change the read. A local protected refresh proves the route and database path, not external cron scheduling or alert delivery.

## Expose sync health without changing authentication policy (2026-10-27)

**Problem:** Background sync can fail when sign-in is required. Background runs cannot sign in interactively, while `straude auto` previously showed scheduling state without the last successful submission or a recovery notice. The events do not prove that expiry caused every failure.

**Decision:** Record a confirmed submission time and a 401 recovery marker under the existing sync lease. Bind these advisory fields to the existing API/account hash. Show them in `straude auto`; clear the notice only after a confirmed submission. Persist only the opaque account key and timestamps, using an atomic file replacement. Diagnostic write failures cannot fail a successful sync.

**Alternatives:** Parsing scheduler logs would cover only scheduler-triggered pushes and depend on human-readable output. Extending credential lifetime would change authentication policy and conceal the recovery gap. Shared push-path state covers manual, scheduled, and hook-triggered submissions with one ownership rule.

**Evidence boundary:** The packed CLI passed recovery with a loopback 401, pending-request replay, account isolation, dry-run/no-data preservation, and successful notice clearing. Real OAuth, operating-system scheduler execution, publication, and production ingestion remain separate checks.

## Normalize analytics inputs and keep diagnostics bounded (2026-10-27)

**Problem:** The inspected production browser bundle contains a project token with a trailing newline. Main forwards configured server token values without trimming. Missing lifecycle events therefore need transport verification before conversion analysis.

**Decision:** Reuse server normalization from prior commit `92c948a` and apply token trimming at both browser SDK entry points. Report failed server capture through constant messages and HTTP status only. Keep existing consent gates, destinations, event names, and the property allowlist. A loopback-only receiver verifies real app event delivery with a dummy token and aliases account identifiers in its artifact.

**Alternatives:** Cleaning only the hosted environment would address one pasted value but leave the same failure reproducible. Logging provider bodies would help debugging but could expose echoed payloads. Boundary normalization and bounded diagnostics address the demonstrated input defect without adding tracking.

**Evidence boundary:** A local HTTP receiver rejected the malformed token before normalization and accepted it afterward. Local evidence does not establish PostHog ingestion or production recovery; those require deployment and observation of a real event.

## Match duplicate devices on tokens, not the full fingerprint (2026-10-08)

**Problem:** One machine can register two installation ids, and both push the same ccusage data, so `daily_usage` double counts. The hostname quarantine created an `ambiguous` candidate with empty `overlap_dates`, because overlap was only computed by the manual repair path, which required an exact fingerprint including `cost_usd` and collector. Two installations on different ccusage versions never matched, and `straude devices` showed "0 matching days".

**Decision:** At quarantine time, fingerprint the incoming day (per agent: input, output, cache creation, cache read, reasoning and total tokens) and compare it with the other device's stored rows. Identical days go to `overlap_dates`, differing days to `divergent_dates`. Two or more identical days with no differing day auto-merge through the existing `resolve_usage_device_candidate`, which now also compares tokens only. Everything else stays `ambiguous`. An explicit `kept_separate` decision remains durable (clarified 2026-10-28): new evidence is displayed, and only an explicit user merge can reconsider it.

**Alternatives:** Keep the exact fingerprint and add cost tolerance: ccusage owns pricing, so any tolerance is a guess. Compare incoming rows after writing them: blocked submits write nothing, so there is nothing to compare. Backfill candidates from existing data: out of scope, and it would rewrite user data without a decision.

**Trade-off:** Two real machines with identical token counts on two or more days and no differing day would auto-merge. Real sessions rarely match across five token fields on several days, and the cost of a wrong merge is bounded because it only occurs with the same hostname. The surviving canonical row keeps its own cost and collector, so a cost difference between versions is dropped, not summed.

## Enforce a minimum ccusage version on the server (2026-10-08)

**Problem:** Token counting and API-equivalent pricing come entirely from ccusage. Releases before 20.0.19 inflated Codex usage roughly 2x through fork/subagent replay, 20.0.21 fixed out-of-window Codex history, 20.0.23 deduped Claude requests copied across sessions, and 20.0.26 scoped requestless Claude dedupe and excluded opencode fork-copied history. The minimum was enforced only in the CLI, so old CLIs and the v1 legacy adapter could still write rows from buggy collectors.

**Decision:** Put `CCUSAGE_MIN_VERSION = "20.0.26"` and a stable-semver compare in `packages/shared/src/usage-protocol.ts`. The route rejects any `source: "cli"` submission, v1 or v2, whose collector version is missing, unparseable, a prerelease or below the floor with request-level HTTP 426 `{error, code: "collector_outdated", update_command: "npx straude@latest"}`. This reuses the shape of the existing `usage_protocol_upgrade_required` response, which old CLIs already surface as an error message. Web JSON imports (`source: "web"`) are exempt.

**Alternatives:** A per-date `permanent_error` outcome would not be parsed by old v1 clients. Enforcing only in the RPC would need a migration and still return an opaque error. Requiring a version on web imports would force users to type one, since `ccusage daily --json` output has none.

**Trade-off:** Raising the floor locks out CLIs whose bundled ccusage is older until the user runs `npx straude@latest`. Web-imported rows are unverified but still count toward `SUM(daily_usage.cost_usd)` with an unknown collector version (see ROADMAP). The RPC does not re-check the version; the route is the only gate.

## Share the dashboard request budget and parallelize live reads (2026-09-28)

**Problem:** A successful push could print `Usage synced; dashboard unavailable.` because it gave the dashboard only three seconds with no retries. Both the default and `--days` paths used this override. Four authenticated production requests took 1.84–2.96 seconds before the change.

**Decision:** Use the existing 15-second API request budget and GET retry policy for the post-sync dashboard, matching `status`. Run independent dashboard reads together after the current identity and profile checks. Read leaderboard counts and neighbors together once the user's cost is known. Keep live data and the response shape.

**Alternatives:** Raising only the CLI timeout handles slow responses but leaves serial server round trips. Optimizing only the server helps existing CLI releases but still leaves a three-second limit and no recovery from transient HTTP errors. Applying both changes reduces normal delay and gives cold or transient requests room to recover. A persistent dashboard cache would need invalidation after sync and privacy changes, so it adds unnecessary scope.

**Trade-off:** A dashboard outage can delay a completed push for up to the existing 15-second request budget. The sync still exits successfully if dashboard retrieval fails. The server change can be deployed independently; the CLI request-policy change requires a new npm release.

**Verification:** `node packages/cli/scripts/packaged-cli-e2e.mjs` exercises the installed tarball with default and `--days 1` commands against a 3.5-second dashboard response and a transient HTTP 503. It also preserves the existing explicit-date coverage. It records the terminal output and confirms one usage submission per scenario in `packages/cli/test-results/packaged-cli-e2e.json`. The published 0.2.1 tarball reproduced the warning against this harness. The fixed package passed. Both typechecks, 301 CLI tests, 766 web tests, route lint, and the production web build passed. Five authenticated HTTP comparisons against the production-build local server returned identical dashboard payloads using the live database; an unauthenticated request returned 401. One reference production request took 3.58 seconds, exceeding the old limit. Local timings do not establish deployed latency.

## Use jsdom compatible with Lambda's module restrictions (2026-09-26)

**Decision:** Pin jsdom to 26.1.0 so profile routes load when the runtime disables experimental `require(ESM)`. Keep DOMPurify, the existing SVG safety checks and direct SVG/PNG discovery with Google fallback.

**Evidence:** Production returned HTTP 500 HTML for both unauthenticated GET and PATCH requests to `/api/users/me`, while `/api/notifications` returned the expected 401 JSON. The same commit built and ran successfully locally under normal Node settings. Disabling `require(ESM)` reproduced a route-loading `ERR_REQUIRE_ESM` from jsdom 28.1.0's `html-encoding-sniffer` dependency importing `@exodus/bytes`. Production runtime logs confirmed the same exception on deployment `dpl_BdNAh58wzR69EjZLSiZVfsuuKwoV`. AWS documents the disabled feature at https://docs.aws.amazon.com/lambda/latest/dg/lambda-nodejs.html#nodejs-experimental-features.

**Alternatives:** Bundling jsdom through `transpilePackages` failed during page-data collection because Turbopack rewrote its default stylesheet path to `/ROOT/...`. jsdom 27.0.0 also failed with the feature disabled through its CSS dependencies. Pinning 26.1.0 avoids a custom bundling pipeline or requiring an experimental runtime feature. The pin trades newer DOM features for runtime compatibility. Deferring the import would restore unauthenticated responses but leave favicon updates broken, so it does not fix the complete route.

**Verification:** Run `NODE_OPTIONS=--no-experimental-require-module CI=1 bun run --cwd apps/web test:e2e e2e/team-favicon-save.spec.ts e2e/landing.spec.ts --reporter=list` against a local Supabase build to verify HTTP authentication, settings persistence, cached SVG/PNG display and the landing smoke path under the same restriction. CI now runs browser tests with the same module restriction. The signup journey uses a real email link, CLI device authorization and protocol-v2 usage submission, then verifies the acquisition source and optional detail in the database after reload. Local browser coverage passed all seven onboarding/profile/favicon checks. Production also lacked the existing `heard_about_sources` migration; apply it before hosted verification.

## Verify behavior at runtime

Exercise user journeys in Playwright and the packaged CLI. Use integration tests for database grants, concurrent writes, transport behavior, native decoding, and collection from real log fixtures. Run the full local Supabase migration chain before testing database behavior.

## Skip unpriced third-party models; fail closed on first-party ones (2026-09-22)

**Decision:** Narrow the 2026-07-23 pricing rule from "any Claude or Codex model" to "the agent's own vendor models": `claude-*` in Claude Code, and `gpt-*`, `o<digit>*` or `codex-*` in Codex. When one of those has tokens and zero cost, the push still fails with `PricingUnavailableError` and retries later. Any other model with tokens and zero cost, whether or not ccusage flags it with `missingPricing`, is left out of the push without a message: its tokens come off the agent and daily totals, and a day or agent with nothing else left is dropped. The first-party table lives in `FIRST_PARTY_MODELS` in `packages/cli/src/lib/ccusage.ts`.

**Why:** Codex and Claude Code can call third-party providers, so the agent does not tell us the model vendor. ccusage 20.0.24 marked Codex's `kimi-fast-latest` as `missingPricing`. That one model on one day blocked six days and about $1,335 of priced usage on every run. LiteLLM will likely never price such aliases, so retries cannot help. A first-party gap is different: it usually means a new model that LiteLLM prices within days, so failing closed keeps a $0 row out of cumulative spend.

**Alternatives considered:** (a) Keep failing closed for every Claude/Codex model. Rejected because it blocks all pushes until the user stops using that provider. (b) Never fail on per-model gaps and rely on the stderr fetch-failure check. Rejected because a new GPT or Claude model would then store $0 rows, and sync state would move past those dates. (c) Log unpriced models at $0 with a stderr notice. Rejected because it stores token counts with a cost we know is wrong and prints noise on every push for a model the user cannot fix.

**Limits:** The prefixes are a heuristic. A vendor model under a new prefix is skipped, not blocked, so its spend is lost until the prefix is added. A genuinely free model is also skipped, which only drops tokens, never spend. An open-weight model under a vendor prefix (for example `gpt-oss-*` on a local server) fails closed if LiteLLM has no price for that exact name.

## Discover and cache team favicons directly (2026-09-05)

**Decision:** Resolve organization favicons on the server and store only sanitized SVG or normalized PNG in the existing public `team-favicons` bucket. Prefer a usable SVG over raster candidates discovered within a finite search. The browser loads the stored image directly through `TeamBadge`, with containment inside the existing square footprint and no Next.js image optimization.

**Discovery:** Fetch `/favicon.svg` and the origin document concurrently. A usable conventional SVG cancels the remaining search. Extract HTML links with parse5-sax-parser without building a document DOM, honoring the redirected document URL, the first base URL, case-insensitive rel tokens, icon metadata and declared manifests. Ignore inert template content and stop after 2,048 start/end tags or a 100 ms parsing budget checked between 1,024-character chunks. Direct parsing failures still allow the Google fallback. Try known HTML SVG candidates before fetching manifests so a stalled manifest cannot consume their deadline. Accept the first usable SVG in this deterministic order; any mislabeled raster result remains cached while the search continues. Resolve manifest icon URLs against the final manifest URL. Prefer SVG, then default-purpose and default/light-media variants, using decoded raster dimensions to break quality ties. Preserve a usable raster while checking for SVG. If declared candidates fail, probe `/favicon.png`, `/manifest.webmanifest`, `/manifest.json` and `/app.webmanifest`; use Google's `s2/favicons?domain=<domain>&sz=128` endpoint only if direct discovery produces no usable icon. Skip declared ICO URLs and MIME types and reject ICO bodies; there is no local ICO decoder. Open Graph images describe content previews and are not favicon candidates.

**Bounds and trust:** Allow HTTP(S), default ports and no credentials. Every destination, including cross-origin redirects, must resolve entirely to public addresses. Node's request lookup connects to the checked IP while preserving the URL hostname for Host and TLS; there is no second DNS lookup. Block special/reserved ranges and cloud metadata destinations. Permit at most two concurrent downloads, 24 direct network requests including redirects, three redirects per resource, two declared manifests, and 12 ranked icons per discovery stage. Direct discovery has a five-second network budget, including DNS and streaming reads. The Google fallback has a separate two-second budget and up to three redirects under the same public-IP and streaming protections; the resolver's ten-second deadline also covers cache and Storage requests. Accept at most 512 KiB per document and 4 MiB per source image. Direct downloads share a 12 MiB cumulative body budget, charged during streaming even when a resource is rejected; Google has a separate 4 MiB allowance. The per-search cache retains normalized images, extracted document candidates or misses, never the original response buffers. Store each original byte count so reuse still respects the consuming resource's limit. Reject compressed HTTP bodies rather than expanding an unbounded payload.

**Image handling:** SAX parsing rejects SVG document types, custom entities and processing instructions, with at most 2,048 elements, 32 levels and 64 attributes per element. DOMPurify removes active/unsupported markup; CSS Tree validates permitted styling and fragment-only resource references. SVG remains vector output and never goes through sharp. Raster signatures are checked before decoding. Sharp limits inputs to 16,777,216 pixels, applies orientation, and resizes inside 128×128 using Lanczos3 without enlargement. PNG uses compression level 6 and no palette quantization: resizing removes detail, while PNG encoding preserves the normalized pixels. Output must fit the bucket's 512 KiB limit. Google responses must decode as raster images and pass the same PNG normalization and output limits.

**Cache:** The private `team_favicon_cache` table maps normalized domains to actual object paths or 15-minute retry times after both direct discovery and Google fail. Google results are stored in the same bucket and reused like direct results; browsers never request Google. Successful results do not expire. Existing `<domain>.png` objects are reused and lazily recorded; no mass refresh is needed. Negative writes cannot replace a concurrent successful entry. An unrelated settings save reads the current team fields only when a nonempty team URL is supplied and bypasses resolution when the normalized team and resolved icon are unchanged. The team input stays disabled until React has attached its handlers, preventing text entered during hydration from being reset before submission. A valid team URL still saves if discovery or Storage fails.

**Alternatives and costs:** Using Google for every lookup makes availability and image quality depend on that service. Prefer direct icons and retain Google only as a compatibility fallback. Local ICO decoding would add an unmaintained dependency (`decode-ico` last released in 2022); omit it and let the fallback cover sites whose usable icon is only ICO. Direct fetching still adds DNS, parsing, sanitizer and raster decoder maintenance. Exhaustive crawling adds latency without a reliable stopping point; this bounded search can miss icons beyond its budget. A process-local cache would disappear across serverless workers, while probing every possible Storage extension cannot remember misses. Persistent metadata handles both cases. Periodic refresh, custom uploads and domain ownership verification remain separate work.

**Verification:** Run `bun run --cwd apps/web test:favicons`, then `bun run --cwd apps/web test:integration __tests__/integration/team-favicon.test.ts` against migrated local Supabase. The integration test uses a controlled external transport and real authentication, database and Storage; the transport suite separately checks public-address validation, pinned lookup, redirects, streaming caps and cancellation with a local HTTP fixture. Run `bun run --cwd apps/web test:e2e e2e/team-favicon-save.spec.ts --reporter=list` for authenticated settings saves, actual SVG/PNG browser decoding, rectangular proportions and persistence. Tests create and remove only their own users, metadata and objects.

**References:** https://github.com/cure53/DOMPurify, https://github.com/csstree/csstree, https://nodejs.org/api/http.html, https://github.com/whitequark/ipaddr.js, https://sharp.pixelplumbing.com/api-resize/, https://sharp.pixelplumbing.com/api-output/#png, https://www.w3.org/TR/appmanifest/#icons-member.

## Put the first sync before optional profile setup (2026-09-04)

**Problem:** Issue [#19](https://github.com/ohong/straude/issues/19) identifies the gap between signup and the first successful sync. Live status checks, three-day first-run backfill, and a CLI sign-in action already exist. However, onboarding still requires two screens before showing the command. Failed checks can appear to wait indefinitely, and login/signup discard the CLI's return destination.

**Decision:** Show the sync command on the first onboarding screen. Keep profile editing in Settings. Reuse `/api/usage/status` and the existing completion PATCH, with visible failure states and retry actions. Preserve safe local return destinations through both authentication methods and between login and signup. CLI authorization remains an explicit action.

**Alternatives:** Keeping profile fields beside the command preserves early customization but splits attention and retains availability checks before value. A separate CLI-first signup funnel could demonstrate value earlier but changes the CLI and acquisition flow. The selected web change removes the existing obstacle with a smaller scope.

**Success conditions:** A signed-in new user sees the command without editing a profile; transient failures offer a next action; real usage is required before activation; login returns a CLI user to authorization. Copying a command and browsing the feed do not count as activation. Daily usage counts are not presented as individual coding-session counts.

**Measurement:** Local tests establish these behaviors, not a conversion lift. Profile setup is optional and is no longer a required funnel step.

## Preserve Live Privacy, Rank, and Auth Checks (2026-09-04)

**Decision:** Deduplicate server identity, shell profiles, and leaderboards only within a request. Both middleware and the shared identity loader retain Supabase `getUser()`. Leaderboard listings and ranks read the existing live views, matching the CLI and profile readers.

**Alternatives considered:** (a) Keep persistent snapshot caches and add freshness validation, live visibility filtering, and invalidation for every usage and privacy mutation. This saves aggregate reads but creates more cache ownership and can still disagree with live ranks. (b) Keep live views and request-only deduplication. Chosen: the historical SQL difference was about 2.5ms, while immediate first-sync ranks and privacy changes affect user trust.

**Auth trade-off:** Local `getClaims()` verifies token signatures cheaply but does not fetch the current Auth user. The earlier version removed the server check; this revision retains main's behavior. Neither method alone promises immediate sign-out revocation for an unexpired access token. Strict revocation requires validating `session_id` against `auth.sessions`; that broader auth contract is unchanged. See [Supabase session guidance](https://supabase.com/docs/guides/auth/sessions#how-to-ensure-an-access-token-jwt-cannot-be-used-after-a-user-signs-out).

## Bound Profile Snapshot Age and Keep a Live Fallback (2026-09-04)

**Decision:** Read profile radar snapshots through the service client after the caller's existing live profile-access check. Accept snapshots at most 20 minutes old. Missing rows, unavailable migrations, and stale or invalid timestamps use the previous live calculation. Only request-level deduplication applies to snapshot reads.

**Why:** New users and stopped refresh jobs must not lose their chart. The live fallback retains main's five-minute distribution cache and fails clearly on query errors. Snapshot tables remain private, and the already-deployed migrations remain in history. User-facing leaderboard reads no longer use the leaderboard snapshot table.

**Trade-off:** Radar percentiles may lag usage by up to 20 minutes before the live fallback takes over. This is separate from rank and spend totals, which remain live. The radar-only refresh keeps the ten-minute schedule (2026-12-21). The leaderboard views read live usage, so refreshing a second copy of their rows served no reader. Stopping both refreshes would force regular full-table scans on profile requests.

## Server Initial Data, Route Loading, and Bundle Analysis (2026-07-18)

**Decision:** Render initial settings, search, card, and recap data on the server; keep subsequent interactions client-side. Give every authenticated gating route an accessible `loading.tsx` boundary. Run `@next/bundle-analyzer` only when `ANALYZE=1`, using its required webpack build while normal production builds remain on Turbopack.

**Why:** Fetch-on-mount delayed useful content and made placeholders the initial page state. Server initial data removes that waterfall, loading boundaries preserve responsive navigation, and the July analyzer run exposed a development-only Agentation import. Its historical 39 KiB gzip measurement has not been repeated for current dependencies.

**Tradeoff:** The actual useful page can become the LCP candidate, so a metric may rise from a trivial loading label even when the page is more usable. Heavy dependencies that were already correctly lazy-loaded remain unchanged.

**Search ownership:** Server rendering loads deep-link results with the same validated filter as the API. Later edits use one debounced API request and a native history update. Server-driven navigation was the alternative; it would require moving result and loading state ownership to the server. Keeping the existing client interaction avoids duplicate searches and preserves the current input behavior.

**Current-main compatibility:** The later API authorization migration remains the effective owner of streak RPC authorization and behavior. The earlier snapshot migration does not override it on deployment. Settings saves retain the browser timezone fallback when the stored timezone is missing.

## Local Performance Measurements and Post-Deploy RUM (2026-09-04)

**Decision:** Keep the production-build Playwright measurement harness and optional `perf:check` thresholds. Before recording metrics, verify the target returns success, remains on the intended route, and has an authenticated application shell. Remote Supabase projects require explicit `PERF_ALLOW_REMOTE=1`; default verification uses a local fixture.

**Evidence boundary:** The July scorecards describe the earlier claims-only authentication and persistent snapshot-cache implementation. They do not prove performance of this revision or a production p75 result. The current comparison in `docs/perf/VERIFICATION.md` uses the same runtime, seed, and browser for main and this revision. It does not establish a production percentile. PostHog web vitals remain a post-deploy check.

## Follow released ccusage source support through the unified collector (2026-09-04)

**Decision:** Raise the bundled dependency and runtime floor to ccusage 20.0.20. Keep the existing source-agnostic daily report and metadata pipeline. Its released native binary exposes 16 coding-agent sources, including Gemini CLI, Qwen, and Grok Build CLI. Antigravity and ZCode appear on upstream main but are absent from this release; Mistral Vibe remains unsupported.

**Alternatives considered:** (a) Add separate Gemini/gemistat, Qwen, and Mistral parsers as proposed in PRs #77 and #22. This could add an unsupported agent sooner, but duplicates parsing, deduplication, pricing, and maintenance. (b) Upgrade the unified collector and test its released source inventory. Chosen because Gemini and Qwen already work through this path, Grok needs only the dependency update, and the API already preserves dynamic source IDs. Mistral support should first land upstream.

**Presentation:** Join-page text and share images use "AI coding" instead of inferring Claude Code or Codex from model names. Other agents can use the same models, so that inference mislabels their usage. Reading source metadata would allow specific labels but would add data queries to a copy fix; generic wording is accurate with the existing data.

**Evidence and limits:** Native binary fixtures cover Gemini, Qwen, Grok, and a mixed day without Claude or Codex logs. They check cache buckets, reasoning totals, source metadata, and nonzero per-model prices. Grok's recorded USD ticks are checked exactly. The source inventory test compares all 16 documented IDs with installed binary help, and API tests check each ID independently. Tests run with an isolated child environment and synthetic logs. They do not prove every upstream parser or real provider billing. No database migration or extra collector is needed.

## Route sensitive mutations through the server service client (2026-08-27)

**Decision:** Publishable Supabase roles retain only the reads and narrow self-service updates the browser needs. Security-sensitive writes go through authenticated API routes, which validate ownership and input before using the server service client. `SECURITY DEFINER` functions authorize their callers or restrict execution to the service role; public read RPCs expose explicit fields, enforce ownership joins, and bound batch and pagination work.

**Why:** RLS remains defense in depth, but table grants and Storage policies let authenticated clients bypass route validation, rate limits, identity revalidation, and file-content checks. PostgreSQL also grants new functions to `PUBLIC` by default, so a definer-rights function is unsafe unless its execution grants and internal authorization are explicit.

**Alternatives considered:** (a) Keep browser mutations and duplicate every route constraint in RLS, grants, and Storage policies. Rejected because the validation would have two owners and application-only checks such as Supabase Admin user state and image signatures cannot be expressed there. (b) Keep broad RPC grants and rely on callers to supply safe identifiers and limits. Rejected because definer-rights functions bypass RLS and public callers can choose arbitrary payloads. (c) Move every read to the service client. Rejected because publishable roles still provide useful RLS enforcement for ordinary reads; only private fields and privileged operations cross the service boundary.

**Trade-offs:** Route availability now gates sensitive writes, and the service client must preserve each route's ownership predicates. Migration tests lock the grants, function signatures, public field lists, ownership joins, and work limits. Full migration behavior still requires the local Supabase integration suite or equivalent PostgreSQL validation.


## Negotiate curated Markdown through the Next.js proxy (2026-08-21)

**Decision:** The agent independently chose q-value- and specificity-aware content negotiation in the existing Next.js 16 `proxy.ts`. Markdown-preferred requests for supported public informational pages rewrite to a dedicated internal route handler; ordinary HTML, API, asset, mutation, RSC, OAuth callback, and Supabase session behavior remain on their existing paths. Curated Markdown is available for `/`, `/about`, `/contact`, `/privacy`, `/cli`, and `/open`. Unknown document paths can return a recovery-oriented Markdown 404, while an explicit registry of existing static and dynamic page patterns prevents valid HTML-only routes from becoming false 404s.

**Why:** App Router pages cannot define a `route.ts` beside `page.tsx`, so the request boundary is the narrowest place that can select a representation without replacing the existing React UI. Keeping Markdown in a route handler keeps file/content work and cache policy out of the proxy hot path. The pure Accept parser honors explicit rejections, wildcards, specificity, q-values, and client order; unsupported requests fail clearly with `406`.

**Alternatives considered:** (a) Fetch each rendered HTML page and convert it to Markdown at request time. This would cover more pages automatically, but it adds a second render, recursion and cookie hazards, conversion ambiguity, personalized-content risk, and harder cache validation. Rejected. (b) Substring-match `text/markdown` in `next.config.ts` rewrites. This is smaller but mishandles q-values and explicit `q=0`, cannot issue correct `406` responses, and makes recovery 404s difficult. Rejected. (c) Refactor every marketing component around a shared document AST. This offers the strongest copy deduplication but would expand a protocol fix into a broad visual refactor. Deferred; curated representations are intentionally reviewed as agent-facing documents.

**Trade-offs:** The route registry must be updated when a new application page is added, and curated Markdown can drift from visual copy. Tests lock the supported paths, headers, recovery links, and important product/privacy claims. Markdown and error responses emit `Vary: Accept, Accept-Encoding`; the global Next header configuration records the same invariant for rendered pages. Next.js 16's local production server replaces the rendered HTML `Vary: Accept` token with its RSC-specific list, so the deployed response must be rechecked after release even though the negotiated Markdown response is correct locally.

## Delegate all usage accounting to bundled ccusage v20 (2026-06-09)

**Reconfirmed (2026-09-04):** Keep ccusage following its speed and coding-agent support improvements, as requested during issue triage. [#99](https://github.com/ohong/straude/issues/99)'s AgentsView replacement proposal is not planned. The current native collector already accepts all sources emitted by ccusage; Straude will not revive the separate provider parsers reviewed in [#28](https://github.com/ohong/straude/issues/28).

**Decision:** All supported coding-agent ingestion runs through a single installed `ccusage` v20 dependency invoked as a native binary. The current floor is `20.0.20`; Straude's native collectors, token normalizer, source whitelist, and pricing aliases are deleted, so Straude only parses ccusage's unified daily JSON into storage rows.

**Alternatives considered:** (a) Keep the native Codex collector in parallel with ccusage Claude collection — rejected because it duplicates upstream parsing/dedupe/pricing work that ccusage now does correctly (v20 ships `metadata.agents`, archived-session dedupe, `thread_spawn` replay skipping) and was the source of two past inflation incidents. (b) Use a global `ccusage` from PATH — rejected because uncontrolled version skew can bypass the package dependency and accuracy floor.

## Accept stable ccusage releases above the accuracy floor and fail closed on paid-model pricing (2026-07-23)

**Decision:** Publish `ccusage: >=20.0.20`, accept any stable semantic version at or above that floor, and record the version actually installed. Agent and model IDs remain opaque strings. Any Claude or Codex model breakdown with nonzero tokens and zero cost is rejected with `PricingUnavailableError`; other sources may legitimately report zero-cost usage. *(Changed on 2026-09-22: only first-party models fail closed, and other zero-cost models are skipped; see "Skip unpriced third-party models; fail closed on first-party ones".)*

**Why:** ccusage owns source adapters and pricing support, so a patch or major ceiling delays new models and sources until Straude republishes. The open-ended floor lets fresh installs pick up a newer stable collector when its output still passes Straude's strict parser, accounting, and pricing invariants. Existing installs do not mutate in place; they receive the newer collector only after reinstalling or upgrading Straude.

**Verification:** The frozen lockfile keeps the normal CI gate on `20.0.20`. A separate scheduled/manual workflow installs `ccusage@latest` in isolation, runs the real GPT-5.6 fixture through the production collector/parser regardless of major, checks a bounded runtime, and proves unknown Codex pricing fails closed.

**Trade-off accepted:** The unified all-agent ccusage report benchmarked ~9.5% slower (median +152ms on a three-day mixed fixture) than the old parallel native path. Accepted: accuracy and a single owner for token accounting outweigh sub-second CLI latency. `reasoning_output_tokens` is derived as a non-negative residual `totalTokens - (input + output + cacheCreate + cacheRead)` when a source exposes reasoning outside the other reported buckets.

## Roll back SQL Codex repairs; heal only from CLI source data (2026-05-07)

**Decision:** Do not repair historical Codex usage by direct SQL rescaling. The 2026-05-06/07 repair migrations are now no-ops, and `20260507000200_rollback_codex_sql_repairs.sql` restores any environment that briefly ran them from the original `corrections_log.previous_values` snapshots. Accurate Codex healing happens only when the owning user pushes again with the fixed CLI collector.

**Why:** The SQL repair path did not have the source data needed to distinguish genuinely billed input from cached context snapshots. On real rows it produced impossible public data, for example `input_tokens = 0` and `cache_read_tokens = 0` while `total_tokens` remained hundreds of millions. It also split the UI: auto-generated post titles and card costs could disagree because the database row was rewritten after the post was created. That is worse than showing an inflated stale row because it creates silent data loss and erodes trust.

**Policy:** SQL migrations may add schema, audit tables, and server-side safeguards, but they must not heuristically overwrite user usage totals. CI guards future migrations from adding direct `daily_usage` / `device_usage` DML after the rollback migration. A trusted fixed CLI push can lower Codex spend only for entries that contain Codex usage and prove non-Codex cost is preserved. Claude accounting stays delegated to `ccusage`.

**Operational result:** Existing bad SQL-repaired rows were restored to their pre-repair values, including `cost_usd`, audited token bucket columns, `model_breakdown`, `collector_meta`, and auto-generated post titles. When the audit snapshot lacks a bucket that the repair never touched, the rollback preserves the current value instead of guessing. The rollback skips rows already written by the fixed Codex collector, so a user re-push cannot be undone by a later rollback run. Rows may still look inflated until their owner pushes again; that is intentional because the local session logs are the source of truth.

## Superseded: re-price legacy Codex inflation under inclusive-cache, don't delete (2026-05-06)

**Status:** Rolled back on 2026-05-07. This section is retained as incident history, not current policy.

**Decision:** For the 2,683 legacy `daily_usage` rows (`collector_meta IS NULL`) and 418 rows tagged with the previous native Codex collector marker (`collector_meta->>'codex' = 'straude-codex-native-v1'`) where `cache_read_tokens > input_tokens`, retroactively re-classify under "cache is a subset of input" semantics: clamp `cache_read = min(cache_read, input)`, reduce `input` by that amount, then rescale `model_breakdown[*].cost_usd` by the ratio of corrected-vs-original cost estimates per model. Preserve total tokens directionally (we don't have ground-truth raw sessions to recompute from), set `is_verified = TRUE`, and tag `collector_meta.repair` with the correction reason.

**Why:** The visible $7,821 May-4 post on `ohong`'s feed turned out to be one of many: a query for `cost_usd > 1000 OR cache_read > input_tokens * 100` returned 24+ rows totaling > $80k of obviously inflated cost, and the broader filter `cache_read > input` returned 2,683+418 rows totaling $480k — about 80% of the project's then-$515k North Star. Legacy rows were written before the native collector existed; the source raw sessions are no longer reachable. We had to choose between (1) deleting the rows, (2) leaving them inflated and gating downstream reads on `is_verified`, or (3) rescaling them under the correct convention. We picked (3) for trust.

**Alternatives considered:**

1. **Delete inflated rows entirely.** Simpler, easier to defend ("we threw out anything we couldn't verify"). Rejected because it deletes real activity (kudos, comments, streaks). The token totals are directionally real — only the *classification* is wrong — so the correction can be principled instead of nuclear.
2. **Set `is_verified = false` and exclude from leaderboards.** Soft fix. Rejected because the post still shows the inflated number on the feed; users with kudos and comments on those posts notice. The fix should be visible everywhere the cost is.
3. **Wait for users to re-upload with the fixed CLI and only fix rows tagged with the previous native Codex collector marker.** Most patient option. Rejected because (a) legacy rows have no source data to re-upload from, and (b) accuracy on the headline metric matters now, not after every user happens to update.

**Why the proportional-rescale math works:** The bug never mis-priced a bucket — `cache_read` was always priced at the cache rate, `input` at the input rate. The bug was that *both* token counts were inflated (cumulative cached drifted above cumulative input across forked / replayed sessions). So the recorded `cost_usd` matches `Σ(per-model token splits) × (correct rates)` to within rounding. The migration computes:

- `old_estimate = Σ_m (input_share_m × input_rate_m + cache_share_m × cache_read_rate_m + output_share_m × output_rate_m)` over the inflated buckets — this reproduces the recorded cost.
- `new_estimate = Σ_m (max(0, input_share_m − cache_share_m) × input_rate_m + min(input_share_m, cache_share_m) × cache_read_rate_m + output_share_m × output_rate_m)` over the inclusive-cache buckets.
- `correction_factor = new_estimate / old_estimate` — applied to both `daily_usage.cost_usd` and each `model_breakdown[*].cost_usd` so per-model proportions are preserved.

Per-model token splits aren't stored, so the migration approximates each model's input/cache/output share from its `cost_usd` share of `model_breakdown` (best available proxy without re-aggregating from device rows). For the row that prompted the investigation (April 10, $16,714) the corrected cost lands at $2,521 (factor 0.151) — still elevated for that user but plausible given their genuine usage volume. This first pass dropped Aggregate North Star from $515,225.95 to $157,264.61; the later Claude-restore migration put legitimate ccusage-derived Claude spend back, so re-pushing with the fixed Codex collector remains the authoritative path for exact Codex repair on mixed rows.

**Defaults / safeguards:**

- `correction_factor` is clamped to `[0.01, 1.0]` — repair never *increases* cost and never zeroes a row.
- `is_verified = TRUE` is set unconditionally on repaired rows so leaderboards continue to count them.
- Superseded: `collector_meta.repair` and `previous_*` fields were going to power a visible repair hint, but this was rolled back with the SQL repair path.
- A separate `corrections_log` table stores `(user_id, date, table_name, previous_values, new_values)` per affected row (5,578 entries) for full reversibility.
- The native collector repair migration preserves existing `collector_meta.codex` and `collector_meta.claude` keys (it merges instead of overwriting) so the trusted-collector overwrite path still works on user re-upload. Legacy rows have no such keys, so their `collector_meta` is built fresh.
- Both migrations are idempotent: the legacy migration's `collector_meta IS NULL` filter excludes already-repaired rows; the native collector repair migration uses an explicit `repair` tag check.
- Materialized leaderboard views are refreshed at the end of each migration (independent `DO` blocks so a single CONCURRENTLY failure doesn't abort).

## Codex collector uses a deterministic inclusive-cache clamp, not a dual-candidate inference (2026-05-06)

**Decision:** In `packages/cli/src/lib/codex-native.ts:normalizeBucket`, replace the call to the shared `normalizeTokenBuckets({source:"codex", cacheSemantics:"subset_of_input"})` (which builds two candidates — "separate cache" vs "inclusive cache" — and picks based on consistency error against `total_tokens`) with a direct, hard-coded `cache_read = min(cached, input); input = input - cache_read` clamp. Emit a `NormalizationAnomaly` with `confidence: low` when source data violates the invariant rather than silently letting cache exceed input.

**Why:** Codex's documented schema (OpenAI Responses API) says `cached_input_tokens` is a subset of `input_tokens`, full stop. There is exactly one valid interpretation; the dual-candidate logic exists for sources where semantics are genuinely ambiguous (`ccusage` for Claude). Under bucket-level summation across multi-event sessions, the dual-candidate consistency check could pick the "separate" candidate when arithmetic drift made it look more consistent — and once "separate" wins, there's no clamp, so cache_read can exceed input by orders of magnitude. At gpt-5.5's $0.50/M cache-read rate, billions of phantom cache tokens added thousands of dollars per row.

**Alternatives considered:**

1. **Add a `subset_of_input_strict` mode to `normalizeTokenBuckets` that always picks the inclusive candidate.** Cleaner separation, but it concentrates Codex-specific semantics in a generic util that doesn't otherwise know about Codex. Rejected — the codex path is short enough to inline the clamp directly, and the inline version is easier to read and harder to misuse.
2. **Keep the dual-candidate logic but tighten the tie-breaks.** Hard to verify exhaustively. The bug only surfaced because real production data tripped a tie-break path that no test fixture covered. Rejected — deterministic > correct-for-the-cases-we-tested.
3. **Move normalization to per-event instead of per-bucket aggregation.** Mathematically equivalent for an inclusive-only path (sum of per-event clamps == clamp of summed buckets when the invariant holds), and it doesn't fix the bucket-level arithmetic drift that breaks the dual-candidate logic. Rejected as unnecessary; the deterministic clamp handles drift directly.

**Update (2026-05-07): the inclusive-cache clamp wasn't the load-bearing fix.** Verifying the fixed native Codex collector against real sessions on disk revealed the actual root cause is one layer deeper. See the "Codex `total_token_usage` is per-request, not session-cumulative" decision below — that's the fix that actually drops the May-4 ohong row from $7,743 to $228 against ground truth. The cache clamp still ships (defense in depth), but the headline win comes from switching to `last_token_usage`-based per-event billing.

## Codex `total_token_usage` is per-request context, not session-cumulative (2026-05-07)

**Decision:** In `parseSessionFile`, prefer `last_token_usage` (the per-event delta Codex emits alongside `total_token_usage`) over computing a delta via `subtractRawUsage(total_now, previous_total)`. Dedupe consecutive events only when both `total_token_usage` and `last_token_usage` are identical (Codex re-emits the same event ~50% of the time on heavy-usage days). Fall back to cumulative-delta semantics only when `last_token_usage` is missing entirely.

**Why:** The original code assumed `total_token_usage.input_tokens` was a session-cumulative counter that grows monotonically. Verified against real `~/.codex/sessions/2026/05/04/*.jsonl`: it isn't. It's the *current request's context snapshot* — prompt size + cache hits + output for the request that just finished. The IDE periodically prunes the conversation context (system prompt re-anchoring, tool-call budget management, summarization), which causes the snapshot to drop. When it grows again, the legacy cumulative-delta logic added the entire regrowth on top of the pre-prune peak. On a session with 352 prune events out of 1,381 token_count emissions, this inflated the bucket sum by **70x** — and across all 9 May-4 sessions, by 18x at the day level.

The smoking-gun numbers, all from the same May-4 session file (3,691 token_count events):

| Interpretation | input | cached | output |
|---|---|---|---|
| End-of-session cumulative | 148.8M | 144.5M | 344.9k |
| Sum of `last_token_usage` (no dedup) | 525.8M | 511.0M | 1.21M |
| Sum of cumulative deltas (legacy logic) | **10,368.9M** | 10,006.8M | 29.1M |
| Sum of `last_token_usage` w/ dedup (new logic) | ≈296M | ≈296M | ≈782k |

Pricing the new-logic numbers at gpt-5.5 rates: $228.68 — matches what OpenAI actually billed.

**Alternatives considered:**

1. **Trust `total_token_usage` as cumulative + treat backwards steps as resets.** I.e., when `total < previous`, snapshot the previous as a "turn complete" amount and start a new accumulator. Mechanically possible but fragile — small prunes (200k-token shifts in a multi-megabyte context) aren't really "turn boundaries", and the heuristic would still mis-bill. Rejected.
2. **Sum `last_token_usage` without dedup.** Simpler, but in real data 51% of events are duplicate emissions of the same `last_token_usage` (verified: 2,236 of 2,240 same-`total` pairs also have same `last`). That'd over-count by 2x. Rejected.
3. **Dedup only on `total_token_usage`.** Initially tempting, but the remaining same-total/different-`last_token_usage` events are real billed requests. Rejected because billing truth lives in `last_token_usage`, not the context snapshot.

**Why the previous test suite missed it:** the synthetic fixtures all happened to satisfy *both* interpretations (last == total when only one event, only one of the two fields set, or two events with same total + same last). Regression tests now cover prune-then-regrow billing, same-total/different-`last_token_usage`, true duplicate emissions, and forked child sessions whose parent keeps running after the fork.

**Implication for the legacy / native collector SQL repair migrations:** they still scale from the (inflated) token counts that were already written to `daily_usage`. They produce a *directionally-correct* repair (May-4 ohong row went $7,821 → $1,071) but not the ground-truth value ($228 + $82 ccusage ≈ $310). The full fix requires users to re-upload with the fixed CLI so the server's trusted-collector overwrite path can replace the heuristic with the real number. The auto-trigger on `codex_native_last_token_usage_repair_completed_at` does this on the user's next `straude` run.

## CLI auto-installs `ccusage` on first interactive run (2026-05-04)

**Decision:** When `straude push` runs and `ccusage` is not on PATH, prompt the user (TTY only) and run `bun add -g ccusage` (or `npm install -g ccusage`) on consent. Non-TTY contexts continue to throw with the explicit install command.

**Why:** PostHog showed the "ccusage is not installed or not on PATH" error fired 1,627 times across 14 users in the 7 days preceding the change — 14 of the 103 total CLI users (13.6%) hit this error and many never recovered. The previous comment in `packages/cli/src/lib/ccusage.ts` explicitly said the CLI "do[es] not auto-install/execute package-runner fallbacks" "for security reasons." That stance was the right starting position but cost too much in activation: a user who runs `npx straude` and gets a hard error has no easy recovery path.

**Alternatives considered:**

1. **Bundle ccusage as a hard `dependencies` entry in `packages/cli/package.json`.** Tightest UX but inherits ccusage's release cadence and license posture. A breaking change in ccusage would force a Straude release. Rejected.
2. **Inline a usage parser so ccusage isn't needed at all.** ~500–1000 lines of new code maintaining session-format compatibility with Claude Code's evolving on-disk layout. The Codex collector (`codex-native.ts`) is already inline and is non-trivial to keep current; doubling that surface to remove a single dependency was a bad trade. Rejected.
3. **Detect and prompt with copy-pasteable instructions, but never run install ourselves.** What we had before, just with better wording. Doesn't fix the underlying activation drop — users still face a hard stop. Rejected.

**Why this is safe enough:**

- Consent is required: the prompt defaults to Yes but the user has to press Enter or `y`. Declining produces a clean error with the same install command.
- Non-TTY contexts (auto-push via launchd/cron, Claude Code hooks, CI) preserve the original throw, so non-interactive systems can never spawn an unattended `npm install -g`.
- The package name is hardcoded (`ccusage`) — there's no string interpolation that could be hijacked.
- We prefer `bun add -g` only when `bun` is already on PATH (Straude is bun-first). Users on a stock npm setup get `npm install -g`.
- Telemetry events (`ccusage_install_attempted`, `_succeeded`, `_failed`, `_declined`) make adoption and failure rates measurable, so we can roll back the trade-off if it turns out to surprise users.

## CLI session credentials use a sliding 7-day refresh, not a refresh-token endpoint (2026-05-04)

**Decision:** When the CLI sends a JWT older than 7 days (`TOKEN_REFRESH_AFTER_DAYS` in `apps/web/lib/api/cli-auth.ts`) to a CLI-authenticated endpoint, the server mints a fresh 30-day JWT via `createCliToken` and returns it in the `X-Straude-Refreshed-Token` response header. The CLI persists the new token (`saveConfig`) and uses it for the next request. On 401 — the rare case where rotation can't recover (token deleted, secret rotated, JWT expired before any request) — `apiRequest` runs a registered `AuthRefreshStrategy` that calls `loginCommand`, then retries the original request once. Auto-relogin is gated on `isInteractive()`, so auto-push and CI runs still surface the original "Session expired" message.

**Why:** "Session expired or invalid" fired 33 times across 9 users in the 7 days preceding the change. Tokens have a 30-day TTL — none of the 9 users hit organic expiry that fast. The errors were a mix of secret rotation in deploys, users with stored configs from a different `--api-url` environment, and edge cases. Either way, the right experience is "the session refreshes itself when you keep using the tool, and re-runs login transparently when refresh isn't possible."

**Alternatives considered:**

1. **Add a dedicated `/api/auth/cli/refresh` endpoint and have the CLI call it proactively.** More standard OAuth shape, but every CLI invocation would need an extra round-trip just to check freshness, and the implementation would need both client and server changes for the same outcome we get from a header. Rejected.
2. **Issue refresh tokens alongside access tokens.** Would let us shorten the access-token TTL, but the JWTs aren't an attack surface that benefits much from short TTLs in the CLI context (token theft requires read access to a 0o600 file in the user's home), and we'd be carrying two tokens through `~/.straude/config.json` for marginal value. Rejected.
3. **Lengthen the JWT TTL to 90+ days.** Pushes the cliff out but doesn't remove it; secret rotation and user-environment edge cases still hit. Rejected.

**Why header-based rotation is safe:**

- Purely additive: older CLI versions ignore unknown response headers, so the new server keeps working with `straude` 0.1.23 and earlier.
- The token is rotated only on a verified, non-expired JWT — same auth check the request already passes.
- The CLI saves over the old token at the same path with the same `0o600` mode (`saveConfig`).
- No third party sees the header — the server returns it on first-party endpoints that the CLI already calls.

**Why auto-relogin is opt-in to interactivity:** an unattended `straude push` (auto-push, CI, hook) running in 30 days should fail loudly so the user notices and runs login manually, not silently spawn a browser at 9pm. The `isInteractive()` gate matches the same TTY-detection used for the ccusage install prompt above.

## Activation tracking via `cli_first_run` marker file (2026-05-04)

**Decision:** Detect first-ever CLI invocation per machine by writing `~/.straude/.first-run` (`0o600`) on the first run and capturing a `cli_first_run` PostHog event then. The event fires before the help/version short-circuits so even `npx straude --help` counts as "user installed and tried Straude" — the canonical activation signal.

**Why a separate marker rather than piggybacking on `~/.straude/machine_id` or the config file:**

- `machine_id` is created lazily by `getMachineId()` the first time any code asks for a distinct ID. Tying first-run detection to its absence would couple two concerns, and a future refactor (e.g. eager-creating `machine_id` at install time) would silently break the funnel.
- The config file (`~/.straude/config.json`) only exists after a successful login, but most "users who never push" never even get to login — they hit the ccusage error first. We need a marker that exists from the very first invocation, before any auth.
- A dedicated `.first-run` marker is explicit, cheap, and unambiguous to read.

**On the `cli_authenticated` event:** fires on every invocation that loads a stored config for a real command (not `--help`/`--version`). Together with `cli_first_run` and the existing `usage_pushed` it gives a clean three-step funnel: install → has-stored-creds → pushed. Useful for diagnosing whether activation drops happen between install and login (ccusage / EPIPE / declined-prompt) vs. between login and push (auth / network / bug).

## `calculate_user_streak` runs as SECURITY DEFINER (2026-04-30)

**Status:** Superseded on 2026-08-27 by "Route sensitive mutations through the server service client." The function remains `SECURITY DEFINER`, but now authorizes access to the requested user's streak and ignores caller-supplied freeze allowances.

**Decision:** Promote `public.calculate_user_streak(uuid, integer)` to `SECURITY DEFINER` with a fixed `search_path = public` and grant `EXECUTE` to both `authenticated` and `anon`.

**Why:** The function reads `users.timezone` to compute "today" in the user's local zone. After migration `20260413034500_harden_users_public_columns.sql` replaced the table-wide `GRANT SELECT ON public.users` with a column-level allow-list (which does not include `timezone`, by design — it's not a public profile field), the function began failing with `42501: permission denied for table users` for any caller other than `service_role`/`postgres`. The profile page hid the regression because it uses the service-role client, but the sidebar and the public `/recap/[username]` card silently fell back to 0 / "No active streak". This is the same failure mode that took down `/leaderboard` (see CHANGELOG entry on `20260428120000`).

**Alternatives considered:**
1. **Grant `authenticated`/`anon` SELECT on `users.timezone` directly.** Would partially undo the harden migration's intent of keeping non-public profile columns private. Streak callers don't need the column value — they just need a streak number — so exposing the raw column to API roles is a wider change than the function needs.
2. **Have every caller fetch the timezone via the service client and pass it in as a parameter.** Forces every call site to know an internal implementation detail of the streak calculation, and adds an extra round-trip on the sidebar/recap hot paths. Also doesn't help anyone else who might call the RPC in the future.
3. **Make the function read the timezone via an inline `SECURITY DEFINER` helper while keeping the outer function `INVOKER`.** Adds a second function for no real benefit — the outer function is a pure read, with no caller-supplied data going to mutations, and any user_id is already public via the profile page. The minimal blast radius from making the whole thing definer-rights matched the change.

**Why definer is safe here:** The function takes only `(p_user_id uuid, p_freeze_days int)` and returns an integer streak. Every existing caller already accepts an arbitrary `p_user_id` against a public RPC, so there is no privilege escalation — the same numbers were already returnable via the profile page (which uses service-role). The function performs no writes and no `EXECUTE` on user-supplied SQL, and `SET search_path = public` blocks search-path injection.

**Secondary fix:** The recap page also wasn't passing `p_freeze_days` to the RPC (it just sent `p_user_id`), so users with non-zero `streak_freezes` would see a different streak on `/recap/...` than on `/u/...` even after the SECURITY DEFINER fix. Routed `/recap/[username]/page.tsx` through the service client to read `streak_freezes` (column-level grants hide it from the API roles for the same reason as `timezone`) and threaded the value through `getRecapData`.

## Legacy-to-Device Usage Backfill Strategy (2026-03-28)

**Decision:** When the multi-device push path encounters a `daily_usage` row with zero `device_usage` backing rows, automatically insert a sentinel `device_usage` row (device_id `00000000-...`, device_name "legacy") before aggregation.

**Why:** Early CLI versions and web pushes wrote directly to `daily_usage` with no `device_id`. When a newer CLI (with device tracking) pushed for the same date, the aggregation only read `device_usage` rows — missing the legacy data entirely — and overwrote `daily_usage` with just the new device's numbers. This caused recorded usage to decrease when a new device submitted data.

**Alternatives considered:**
1. **Read existing `daily_usage` into aggregation directly** — Would require knowing which portion of `daily_usage` came from legacy vs. devices, creating ambiguity on re-aggregation.
2. **Skip aggregation if legacy data exists** — Would prevent multi-device from ever working for dates that had legacy data.
3. **One-time migration only (no runtime backfill)** — Doesn't protect against future edge cases where data enters via the legacy path.

**Data fix:** Backfilled 382 orphaned rows across 72 users in production.

## Profile Page Performance: Inline Radar + Flattened Waterfall (2026-03-27)

**Decision:** Extract radar computation from the API route into `lib/radar.ts`, call it directly from the profile server component, cache global distributions in-memory (5-minute TTL), and merge all independent queries into a single `Promise.all`.

**Why:**
- **HTTP self-fetch was the biggest bottleneck.** The profile page called `fetch(/api/users/[username]/radar)` from a server component — a full HTTP round-trip to itself. Calling the function directly eliminates ~200ms+ of unnecessary network overhead.
- **Radar endpoint was sequential.** It ran 5 queries one after another (daily_usage, users, follows, posts, kudos) scanning entire tables. Parallelizing them with `Promise.all` cuts the wall-clock time to the slowest single query.
- **Global distributions change slowly.** The radar percentiles are computed across all users. Caching them for 5 minutes avoids re-scanning every table on every profile view. Per-user percentile computation from cached data is O(n log n) sort + scan — negligible.
- **Profile page had 5 sequential phases.** Phases 2–4 only depended on `profile.id` from phase 1, not on each other. Merging them into one `Promise.all` eliminates 2 unnecessary round-trip delays.

**Alternatives considered:**
1. **Database-level materialized view for radar.** Would be the fastest option, but adds migration complexity and a refresh schedule. The in-memory cache achieves similar results with zero schema changes.
2. **Client-side lazy load for radar.** Would unblock the page render but adds a loading flash. Since the cache makes radar fast, inline rendering is preferable.

## Supabase Migration Reconciliation: Local Directory Follows Remote History (2026-04-01)

**Decision:** Reconcile the repo’s `supabase/migrations` directory to the linked remote project’s migration history instead of repairing the remote history table to match the repo’s divergent March filenames.

**Why:**
- **Production is the source of truth.** The remote Straude database already had a consistent applied migration history; the problem was that the repo was missing several remote migration files and still carried older locally-named variants of the same changes.
- **History repair would have been riskier.** Rewriting the remote `schema_migrations` table to match the repo would create bookkeeping churn against a healthy production database for no functional gain.
- **Some remote migrations were genuinely missing locally.** This wasn’t just filename drift. The remote project had additional migrations such as Bao schema creation, email suppressions, admin model-usage RPCs, company suggestions, and token-rich companies that the repo did not contain.
- **CLI hygiene matters operationally.** Once the local directory matches remote history, normal `supabase migration list --linked` works again without scratch workdirs or manual repair steps.

**Alternatives considered:**
1. **Repair remote history to the repo’s old filenames** — rejected because it mutates production bookkeeping while the database itself is already consistent.
2. **Keep both local and remote timestamp variants in the repo** — rejected because duplicate logical migrations would keep CLI history dirty and make future pushes ambiguous.
3. **Squash or regenerate the entire migration chain** — rejected because it would lose historical fidelity and create unnecessary review risk.

## `/open` Page: Persist Daily Snapshots and Fall Back to Last Good Render (2026-04-01)

**Decision:** Move `/open` data fetching into a dedicated server helper, revalidate the page once per day, persist each successful render into a new `open_stats_snapshots` table, and fall back to the latest stored snapshot when the live Supabase queries fail or return empty data.

**Why:**
- **Zero pages were worse than stale pages.** The first version swallowed all fetch failures and rendered `$0` totals, which then got cached by ISR and made the page look broken even after the database recovered.
- **Daily cadence matches the content.** This page is for search/LLM citation and broad market context, not an operational dashboard. Daily refresh is fresh enough while reducing the number of regeneration attempts that can fail.
- **Explicit snapshot persistence makes fallback deterministic.** Relying only on the last in-memory ISR artifact is fragile across deploys. Storing the last successful payload in Supabase gives the page a durable fallback independent of the current deployment cache.
- **Empty `daily_usage` is treated as a failure.** On a project with real historical data, an empty query result is more likely to indicate a broken data path than a true zero state. Falling back to the last snapshot is safer than publishing an obviously wrong page.

**Alternatives considered:**
1. **Keep hourly ISR and just remove the catch block** — Better than caching zeros, but still loses a durable fallback across deployments and gives no way to recover if the first request after deploy fails.
2. **Return partial live data when one RPC fails** — Would mix fresh totals with stale or missing concentration/model sections, creating inconsistent commentary and structured data. A single coherent daily snapshot is easier to trust.
3. **Compute the snapshot entirely in SQL during migration** — Possible, but duplicating the page aggregation logic in SQL would be higher-maintenance than persisting the already-computed server payload.

## `/open` Page: Server Component with Full Fetch, No Client Components (2026-03-26)

**Decision:** Build the `/open` stats page as a single server component file with no client-side interactivity. All data is fetched in a single `Promise.all()` and rendered statically with ISR (1-hour revalidation).

**Why:**
- **SEO/GEO priority** — This page exists to be cited by LLMs and indexed by search engines. Server-rendered HTML with structured data (FAQPage + BreadcrumbList JSON-LD) maximizes discoverability. No hydration means the full content is in the initial HTML response.
- **Single file over component extraction** — The page has no reusable patterns worth extracting. `StatCard` is defined inline. Keeping everything in one file makes the data flow obvious and avoids prop-drilling fetched stats through component boundaries.
- **Model normalization duplicated from CLI** — The `prettifyModel()` function is ported from `packages/cli/src/components/ModelPalette.tsx` rather than shared. The CLI uses Ink (terminal) and the web uses React DOM — sharing a utility across these would require a shared package for a 20-line function. Not worth the dependency.
- **Usage value concentration via RPC** — Uses `admin_usage_value_concentration` database function rather than computing percentiles in JS. The RPC handles test-user exclusion and segment bucketing. Keeps the page component focused on presentation.

**Alternatives considered:**
1. **Client component with `useEffect` fetching** — Worse for SEO. Search engines and LLMs need the stats in the initial HTML.
2. **Separate API route + static page** — Adds a network hop. The server component can call Supabase directly.

## GitHub README Stats Card: Single Size, Dedicated Query, 2hr Cache (2026-03-25)

**Decision:** Ship a single compact card size (495x270), use a dedicated lightweight data fetcher instead of reusing `getProfileShareCardData()`, and cache cards for 2 hours.

**Why:**
- **Single size over multiple variants** — github-readme-stats proves one well-designed card is sufficient. Adding badge/compact/full variants increases maintenance for marginal gain. Users who want the full heatmap already have `/api/consistency/[username]/image`.
- **Dedicated query over reusing profile card data** — `getProfileShareCardData()` fetches 365 days of contribution data and all lifetime token rows. The GitHub card only needs 84 days (12 weeks for the mini heatmap). Since these images may get high traffic from popular GitHub profiles, the lighter query matters.
- **2-hour cache TTL** — GitHub's camo proxy respects `Cache-Control`. Too short (< 1hr) risks rate limiting on popular profiles. Too long (> 24hr) makes stats feel stale. 2 hours with `stale-while-revalidate` is the sweet spot: reasonably fresh, no cold-fetch penalty for viewers.

**Alternatives considered:**
1. **SVG instead of PNG** — GitHub sanitizes SVGs aggressively (strips styles, scripts, external refs). The existing `ImageResponse` (Satori → PNG) pipeline is proven and avoids SVG sanitization gotchas.
2. **Shields.io-style individual stat badges** — Separate badges would increase the number of maintained formats.

## CLI Scorecard Compaction: Remove Heatmap, Inline Streak (2026-03-23)

**Decision:** Removed the 28-day heatmap and standalone streak flame from the post-push scorecard. Streak is inlined into the header line. Added model breakdown palette and percentile context line instead.

**Why:** The scorecard's primary job shifted from "dashboard" to "shareable artifact." At ~31 lines, it was too tall to screenshot. The heatmap added 9 lines for information already partially conveyed by the 7-day bar chart. The model palette and percentile provide more shareable, differentiating content — users want to show *what* they're using and *where they rank*, not a 4-week calendar.

**Alternatives considered:**
1. **Keep heatmap, shrink everything** — couldn't get below ~25 lines without making each element too small to read.
2. **Toggleable modes (`--compact` / `--full`)** — adds complexity; better to pick one good default.



## Auto-Push: Two Mechanisms (2026-03-23)

**Decision:** Offer two auto-push mechanisms — OS scheduler (default) and Claude Code hooks (opt-in). Users choose via `straude --auto` (scheduler) or `straude --auto hooks`.

**Why two mechanisms:**
- **OS scheduler** (launchd/cron) is the default because it's universal (works for Claude Code and Codex users), survives reboots, and fires even on days the user doesn't code. Downside: writes outside `~/.straude/` and relies on captured PATH.
- **Claude Code hooks** (`SessionEnd`) are lighter-weight — just a JSON entry in `~/.claude/settings.json`, no background process, no system files. Fires at the natural moment (when coding ends). Available via `straude --auto hooks` for users who prefer minimal system footprint.

**Codex hooks deferred:** Codex v0.114.0 shipped hooks but only has `Stop` (per-turn), not a session-end event. Using `Stop` would fire after every model response (dozens per session), which is noisy and wasteful. We'll add Codex hook support once they ship their equivalent of `SessionEnd`.

**Alternatives rejected:**
1. **In-process daemon** (like nightshift) — dies when terminal closes. Unreliable for daily push.
2. **Opportunistic staleness check** — only fires when user runs CLI, which is the exact problem we're solving.
3. **Hooks-only (no scheduler)** — would leave Codex-only users without auto-push.

**Wrapper script design:** The OS scheduler points at `~/.straude/auto-push.sh` which captures `$PATH` at enable-time and falls back through `straude` → `bunx` → `npx`.

## CLI Visual Redesign with Ink (2026-03-22)

**Decision:** Adopt Ink (React for CLI) to render a visual post-push dashboard with bar charts, heatmap, streak flame, and leaderboard snippet. First production dependencies added to the previously zero-dep CLI.

**Alternatives considered:**
1. **chalk + raw console.log** — lower dependency footprint but manual layout math, no flexbox, harder to compose complex multi-section output.
2. **SVG/PNG generation (like slopmeter)** — produces shareable images but requires opening a file; doesn't render in-terminal for instant gratification.
3. **Ink (chosen)** — React component model with flexbox layout via Yoga, semantic color via chalk, component composition for maintainability. Used by Claude Code, GitHub Copilot CLI, Cloudflare Wrangler. One-shot `render()` for static output, with graceful fallback to plain text if Ink fails.

**Color system:** Semantic tokens (`theme.ts`) rather than hardcoded hex values, so output degrades gracefully across terminal emulators. Brand orange `#DF561F` for accent/highlights, warm heatmap gradient (ember → fire → bright fire).

**API design:** Single `/api/cli/dashboard` endpoint returns all dashboard data in one round-trip (28 days of usage, streak, level, week-over-week delta, leaderboard neighbors). Avoids N+1 API calls from the CLI.

## The Prometheus List: Static Data with Supabase Migration Path (2026-03-20)

**Decision:** Company data for The Prometheus List starts as a static TypeScript array (`apps/web/data/token-rich.ts`) rather than a Supabase table. User submissions land in a separate `company_suggestions` table for admin triage.

**Alternatives considered:**
1. **All data in Supabase from day one** — requires seeding, admin CRUD for the core list, and more complex SSR queries. Overkill for a curated list that changes infrequently.
2. **Static-only, no submission pipeline** — simpler but no path for community contributions.
3. **Static core list + Supabase suggestions table** (chosen) — the core list renders instantly with no DB dependency, while the suggestions table captures community input for manual curation. When the list grows large enough to warrant dynamic management, the static array can be replaced with a Supabase table without changing the component interface.

**Stage categorization:** Companies are classified as "Big Tech" (Nvidia, Shopify, Meta, OpenAI, Anthropic, Vercel, Polygon, GitHub) or "Startup" (all others). This is a rough heuristic based on scale and public market presence, not a strict definition.

**Route placement:** `/token-rich` sits under the `(app)` layout group alongside `/feed` and `/leaderboard`, added to `PUBLIC_PAGES` for unauthenticated access with guest header.

## Security Advisor Remediation: Pinned Search Paths and SECURITY INVOKER View (2026-03-17)

**Decision:** Fixed all SQL-level findings from Supabase Security Advisor in a single migration.

**Changes:**
1. `leaderboard_daily` view recreated with `security_invoker = true` so it runs under the querying user's permissions and respects RLS on underlying tables (`users`, `daily_usage`).
2. All 4 public functions pinned with `SET search_path = 'public'` to prevent search-path hijacking.
3. `email_suppressions` given an explicit `USING (false)` policy — service_role (which bypasses RLS) is the only intended accessor.
4. `user_levels` given a `SELECT` policy for `authenticated` — writes are service_role-only.

**Alternatives considered:**
- `SET search_path = ''` (empty) — most restrictive, but `search_companies_fuzzy` references `companies` without schema prefix and would need a full rewrite. `'public'` achieves the same pinning benefit.
- Per-role RLS policies on `email_suppressions` — unnecessary since the only accessor is service_role which bypasses RLS entirely. A blanket deny makes the intent explicit.

**Remaining:** Leaked Password Protection is a dashboard-only Auth setting, not fixable via SQL.

## Usage Levels: Sticky Best-Window Status, Not Rolling Downgrade (2026-03-16)

**Decision:** Added a `user_levels` table with `L1`-`L8` levels derived from each user's best 30-day usage window, using both spend and active-day thresholds. Levels appear on public profiles and leaderboard rows, and once earned they do not go down.

**Problem:** Straude already had rank, streak, and achievements, but no single compact identity marker users could point to or compare socially. A pure rolling level would punish quiet periods, while a lifetime level would duplicate achievements and flatten recent momentum.

**Alternatives considered:**
1. **Pure rolling current-month level** — reflects recent behavior, but users can fall backward after a quiet week. Conflicts with the product goal that levels should feel shareable and earned.
2. **Lifetime level** — simple and sticky, but overlaps too heavily with achievements and lifetime spend stats already shown on profiles.
3. **Best 30-day window, sticky** (chosen) — preserves the meaning of "recent form" while preventing status loss. Also avoids tying the feature entirely to leaderboard position.
4. **Multi-metric formula with output tokens, verification, or social stats** — richer on paper, but harder to explain and too close to achievements/reputation systems.

**Why spend + consistency:** Straude's core product and leaderboard already center spend, but requiring active days at every tier keeps the feature from feeling like a one-day whale badge.

**Why store levels:** Profiles and leaderboard rows need a cheap read path, and the no-downgrade rule is easier to preserve with explicit persisted state than with repeated ad hoc recomputation in application code.

## Golden Path E2E Tests: Unauthenticated-First, Per-Journey Files (2026-03-11)

**Decision:** Structured golden path tests as 5 separate spec files under `e2e/golden-path/`, each covering one unauthenticated user journey. Authenticated golden paths (feed interactions, settings, post editing) are deferred until an auth fixture is established.

**Alternatives considered:**
1. **Single large spec file** — simpler to create but harder to run selectively, debug failures, or parallelise. Individual journey files let Playwright distribute across workers.
2. **Auth-inclusive golden paths from day one** — requires a test user fixture (seeded credentials or Supabase test account). Adds infrastructure complexity before the unauthenticated surface is covered.
3. **Unauthenticated-first, per-journey files** (chosen) — covers the guest discovery experience (landing → signup, leaderboard, profiles, CLI verify, cross-page nav) without any auth fixtures. Each file is self-contained and independently runnable.

**Port configuration:** Changed Playwright from port 3000 to 3099 for local dev to avoid conflicts with other projects that may occupy the default port. CI still uses 3000. This also fixed 4 pre-existing broken landing tests that were silently running against the wrong server.

## Smart Sync Re-fetches last_push_date (Inclusive) (2026-03-12)

**Decision:** When the CLI computes the smart sync date range, it always includes `last_push_date` as the start of the window (not the day after). The boundary check uses `gap > MAX_BACKFILL_DAYS` (strict greater-than), so a gap of exactly 7 days still syncs from `last_push_date`. Only gaps exceeding 7 are capped.

**Alternatives considered:**
1. **Start from day after last_push_date** (previous behavior) — simpler, but loses any usage that accumulated after the last push on that day (e.g., evening sessions after a morning push).
2. **`gap >= MAX_BACKFILL_DAYS`** (PR #41's initial approach) — correctly re-fetches last_push_date for gaps 1–6, but excludes it at exactly gap=7 even though the server accepts 7-day windows.
3. **`gap > MAX_BACKFILL_DAYS`** (chosen) — includes last_push_date for any gap the server can handle (1–7 days). `--days 1` still means "today only" since it bypasses smart sync entirely.

## Preserve User-Edited Post Titles on Re-Sync (2026-03-11)

**Decision:** When a CLI re-sync triggers a post update, only overwrite the title if it still matches the auto-generated pattern (`/^[A-Z][a-z]{2} \d{1,2}( — .+)?$/`). User-customized titles are left untouched.

**Alternatives considered:**
1. **`title_user_edited` boolean column** — explicit flag set by the PATCH endpoint. Correct but requires a migration and coordinating two code paths.
2. **Never update title on re-sync** — simplest, but auto-titles would show stale cost/model info after multi-device aggregation.
3. **Pattern-match detection** (chosen) — auto-generated titles follow a strict `"Mon DD — Models, $X.XX"` format. If the existing title doesn't match, it was user-edited. No migration needed; auto-titles still refresh with updated data.

## Device Usage Guard: Skip-on-Decrease, Not Max (2026-03-11)

**Decision:** When a CLI push reports lower `cost_usd` for an existing `(user_id, date, device_id)` tuple, skip the device_usage upsert entirely rather than taking the max or merging fields. Same logic applies to the legacy (no-device) daily_usage upsert.

**Alternatives considered:**
1. **Always overwrite** (previous behavior) — simple, but ccusage log rotation can report lower numbers, silently dropping real usage.
2. **Take `MAX()` per field** — would require reading the existing row and comparing each field individually. Overly complex; fields are correlated (cost, tokens, models all come from the same ccusage snapshot).
3. **Skip entire upsert when cost decreases** (chosen) — treats cost as a monotonic high-water mark. If cost went down, the snapshot is stale/truncated, so none of its fields should be trusted. The cross-device aggregation step still runs after the skip, so multi-device sums from other devices remain correct.

## Model Family Classification in Postgres RPC (2026-03-11)

**Decision:** Model spend breakdown (Claude vs Codex) is computed server-side in the `admin_model_usage_by_day()` RPC using `LIKE` pattern matching on the `model` field inside `model_breakdown` JSONB, rather than classifying models client-side or maintaining a model-to-family lookup table.

**Alternatives considered:**
1. **Client-side classification** — send raw model_breakdown rows and classify in JS. More flexible but transfers much more data and duplicates logic if multiple consumers need the breakdown.
2. **Lookup table** — a `model_families` table mapping model names to families. Correct for complex taxonomies, but overkill when we only have two families and model names follow consistent prefixes (`claude-%`, `%-codex%`).
3. **LIKE patterns in RPC** (chosen) — simple, fast, no extra tables. Easy to extend with additional `CASE WHEN` branches if new model families appear. The `LEFT JOIN LATERAL` handles NULL `model_breakdown` rows gracefully for older data.

## Referral System: Column on Users, Not Separate Table (2026-03-07)

**Decision:** Added a single `referred_by UUID` column to `users` instead of creating a separate `referrals` table. Crew stats (count, total spend) are derived via joins.

**Alternatives considered:**
1. **Separate `referrals` table** — stores referral codes, click tracking, conversion funnels. Overkill for our needs; we only care about who referred whom.
2. **`referred_by` column** (chosen) — minimal schema change, idempotent, and crew stats are simple aggregations. Referral attribution happens server-side via a `ref` cookie (30-day expiry) set on the `/join/[username]` page.

**Attribution flow:** Join page sets cookie → user signs up via OAuth → onboarding PATCH sets `referred_by` via service client → creates mutual follows + notification + email. The service client bypass means no RLS policy changes needed for the `referred_by` column.

## Comment Threads + Reactions: Single-Level UI, Separate Reaction Table (2026-03-06)

**Decision:** Added `parent_comment_id` to `comments` and a separate `comment_reactions` table with `UNIQUE(comment_id, user_id)`. The UI renders replies as single-level threads like YouTube: replying anywhere inside a thread attaches the new reply to the thread root, while prefilling `@username` for the specific person being answered. Feed and profile previews continue to show only top-level comments.

**Problem:** Flat comments become hard to follow once multiple people start replying on the same post. A simple chronological list loses who is responding to whom, but fully general nested discussions would add a lot of UI and moderation complexity for a feature that mostly needs "fork the conversation and keep it readable."

**Alternatives considered:**
1. **Keep comments flat, add only reactions** — makes comments more expressive but does nothing to solve conversation sprawl.
2. **Arbitrary nested comment trees** — more flexible, but quickly creates deep indenting, harder mobile layouts, and more complex pagination/state updates. Overkill for Straude's current post conversations.
3. **Separate `comment_replies` table** — isolates reply rows, but duplicates comment fields, CRUD routes, and notification logic for very little gain over a self-reference.
4. **`parent_comment_id` + single-level threaded UI** (chosen) — keeps one data model, lets conversations fork cleanly, and preserves a compact mobile layout.

**Why a separate reactions table:** Comment reactions are not the same social action as post kudos. Reusing `kudos` would require polymorphic references or overloading the meaning of a post-level interaction. A dedicated `comment_reactions` table keeps the constraint and API simple: one user, one reaction per comment.

**Preview rule:** Feed and profile cards now filter previews to `parent_comment_id IS NULL`. Total `comment_count` still includes replies, but compact surfaces show only top-level comments so inline previews do not become mini thread viewers.

**Notification scope:** No new reply notification type was added. Replies still notify the post owner via the existing comment flow, and replying to a nested comment prefills `@username` so the existing mention flow can notify the specific person being addressed.

## Standing Constraints: baseline-ui, fixing-accessibility, fixing-metadata (2026-03-04)

**Decision:** Enforced three skills (`baseline-ui`, `fixing-accessibility`, `fixing-metadata`) as standing constraints in `CLAUDE.md` so they apply to every conversation, not just when explicitly invoked.

**Problem:** UI consistency and accessibility fixes were ad-hoc — violations accumulated between audits. Metadata (titles, descriptions, structured data) was missing on several app pages.

**Alternatives considered:**
1. **Run skills manually before each deploy** — relies on human discipline; easy to forget.
2. **CI linting (eslint-plugin-jsx-a11y, axe)** — catches some issues but misses design-system violations (hardcoded colors, wrong animation durations, missing JSON-LD). Complementary, not sufficient.
3. **Standing constraints in CLAUDE.md** (chosen) — zero-config enforcement on every AI-assisted coding session. The skills define the rules; CLAUDE.md ensures they're always loaded.

**What was fixed in the initial sweep:** `text-balance` on all headings, hardcoded hex colors replaced with theme tokens, hover animation durations normalized to 200ms, `aria-label` on icon-only buttons, `aria-invalid`/`aria-describedby` on form components, page metadata for settings/search/recap, canonical URL, and JSON-LD structured data (WebSite + SoftwareApplication).

## Multi-Device Usage: Hybrid Child Table (2026-03-02)

**Decision:** New `device_usage` table stores per-device usage rows keyed on `(user_id, date, device_id)`. `daily_usage` stays as the single aggregated row per `(user_id, date)`. On push with a `device_id`, the API upserts into `device_usage`, then recalculates `daily_usage` by summing all device rows for that date. Pushes without `device_id` (old CLIs) use the existing legacy upsert path unchanged.

**Problem:** `daily_usage` has a `UNIQUE(user_id, date)` constraint. The upsert replaces entirely — if two machines push for the same day, the last one wins and the other device's data is lost.

**Alternatives considered:**
1. **Per-device rows in daily_usage** — add `device_id` to the unique constraint, making daily_usage hold multiple rows per (user_id, date). Breaks every downstream query (leaderboards, feed, streaks, contributions, profile) that assumes one row per user per day. Massive migration effort.
2. **Client-side aggregation** — CLI merges data from all devices before pushing. Requires cross-device coordination (shared filesystem or API fetch), which is impractical for offline/disconnected machines.
3. **Hybrid child table** (chosen) — `device_usage` stores the raw per-device data; `daily_usage` is recalculated as the aggregate. All downstream queries remain unchanged since they only read `daily_usage`. Old CLIs work without changes.

**Device ID:** Auto-generated UUID v4 stored in `~/.straude/config.json` alongside the auth token. Generated on first push. Also stores `os.hostname()` as `device_name` for future display.

**Backwards compatibility:** Pushes without `device_id` (older CLI versions) fall through to the existing legacy upsert path, bypassing `device_usage` entirely. No breaking changes for existing users.

## CLI Perf: Async Parallel Subprocesses + PATH-Based Resolution (2026-02-28)

**Decision:** Converted ccusage and codex subprocess calls from sequential `execFileSync` to parallel async `execFile` via `Promise.all`. Replaced the `execFileSync("ccusage", ["--version"])` binary probe with a pure-fs PATH scan (`existsSync`). Pinned `@ccusage/codex` from `@latest` to `@18`.

**Alternatives considered:**
1. **Keep sync, reorder calls** — could run codex first (shorter), then ccusage, but still sequential. No parallelism gain.
2. **Worker threads** — overkill for two independent subprocesses. `Promise.all` with callback-based `execFile` achieves the same concurrency with zero overhead.
3. **Skip codex entirely if not cached** — reduces latency but loses data. Users who use both Claude and Codex would have incomplete posts.

**Why `existsSync` over `which`:** `which` spawns a subprocess (~100ms). Scanning PATH directories with `existsSync` is pure fs (~1ms). The old approach spawned `ccusage --version` with a 3s timeout — worst case for users without a global install.

**Why pin `@18` not `@latest`:** `@latest` forces a registry check on every `bunx`/`npx` invocation (~200-1000ms). Pinning to a major version lets the package runner use its local cache. Matches the existing `ccusage@17` pin pattern.

## Codex Integration: Merged Data, Not Separate Rows (2026-02-27)

**Decision:** Claude and Codex usage on the same day are merged into a single `daily_usage` row and a single post. Per-model costs are stored in a new `model_breakdown jsonb` column for percentage display.

**Alternatives considered:**
1. **Separate rows per source** — one `daily_usage` row for Claude, one for Codex. Simpler merge-free push, but doubles posts in the feed, complicates leaderboard aggregation, and splits the user's daily story.
2. **Merged row with model_breakdown** (chosen) — sum tokens/costs, union models, store per-model costs in JSONB. Single post per day. Feed card shows "75% Claude Opus, 25% GPT-5". Nullable column keeps existing rows valid.

**Silent skip design:** If `@ccusage/codex` is not installed or fails, the CLI silently proceeds with Claude data only. No error, no message. This prevents breaking existing users who don't use Codex.

## Streak Freeze: Grace Window Extension, Not Gap Bridging (2026-02-27)

**Decision:** Streak freezes extend the "is the streak still alive" check (initial grace window: `1 + freeze_days`) but do NOT bridge gaps in the middle of a streak. Freezes add extra buffer on top of the base 1-day grace.

**Alternatives considered:**
1. **Consumable freezes that fill in gap days** — more like Duolingo, but adds state tracking (which freezes were used on which days), complicates the RPC, and creates confusing UX ("did my freeze get used?"). Over-engineered for current scale.
2. **Permanent grace extension** (chosen) — simplest correct behavior. Users earn freezes by enriching posts (max 7). The grace window grows from 1 to up to 8 days. No consumption tracking needed. Incentivizes post enrichment without adding complexity.

**Achievement streak vs display streak:** Achievement checks (7-day, 30-day) use `p_freeze_days = 0` so achievements are based on actual consecutive days. Only user-facing displays (sidebar, profile, API) include freeze benefits.

## Timezone-Aware Streak Calculation (2026-02-28)

**Decision:** `calculate_user_streak` now looks up the user's `timezone` column and computes "today" as `(NOW() AT TIME ZONE user_tz)::date` instead of using UTC `CURRENT_DATE`. Falls back to UTC for users with no timezone set.

**Alternatives considered:**
1. **UTC + generous grace period (2 days)** — the previous approach. Simple but semantically wrong: a user in PST pushing at 11pm on Feb 27 gets `CURRENT_DATE` = Feb 28 (UTC), making the streak logic think they haven't pushed "today." The 2-day buffer papered over this but was fragile and confusing.
2. **User-timezone-aware calculation** (chosen) — reads the existing `users.timezone` column (IANA format, e.g., `America/Los_Angeles`). Grace reduced from 2 days to 1 day since timezone drift is no longer an issue. Date display in sidebar and feed also updated to use `daily_usage.date` instead of `posts.created_at` (UTC).

## Admin Usage Value Concentration: Non-Overlapping Segments (2026-02-27)

**Decision:** The RPC now named `admin_usage_value_concentration` returns non-overlapping segments (top_1, top_2–5, top_6–10, rest) rather than cumulative ranges. The client component accumulates segments to display cumulative percentages (Top 5 = top_1 + top_2–5).

**Alternatives considered:**
1. **Cumulative ranges in SQL** — simpler client code but overlapping data makes the stacked bar visualization incorrect (segments would sum to >100%).
2. **Non-overlapping segments** (chosen) — each user belongs to exactly one segment. Stacked bar sums to 100%. Client accumulates for the "Top 5 / Top 10" summary cards. More flexible for future visualizations.

## Admin Cohort Retention: Fixed 5-Week Window (2026-02-27)

**Decision:** Cohort retention shows weeks 0–4 (5 columns) for the last 12 signup cohorts. Fixed width keeps the heatmap readable.

**Alternatives considered:**
1. **Dynamic week columns up to current age** — older cohorts would have more columns, creating a jagged table. Harder to scan visually.
2. **Fixed 5-week window** (chosen) — consistent table shape. Null cells for cohorts too young for later weeks render as "–". Covers the critical first-month retention period.

## Auto-Title on Sync: Separate Insert/Update, Not Upsert (2026-02-27)

**Decision:** The usage submit route now uses separate insert (with auto-title) and update (without title) paths instead of a single upsert for posts. This prevents overwriting user-edited titles on re-sync.

**Alternatives considered:**
1. **Single upsert with conditional title** — Supabase upsert with `undefined` fields can still overwrite to NULL depending on column defaults. Risky.
2. **Separate insert/update** (chosen) — explicit control over which fields are set on create vs update. Slightly more code but zero ambiguity.

## Onboarding Auto-Follow: Top Weekly Spenders (2026-02-27)

**Decision:** Auto-follow the top 3 users from `leaderboard_weekly` on onboarding completion. Skip follow notifications to avoid spamming top users.

**Why weekly not all-time:** Weekly leaders are more likely to have recent posts in their feed, giving new users fresh content rather than historical posts from inactive accounts.

## Admin Dashboard: Env-Var Access Control + SECURITY DEFINER RPCs (2026-02-28)

**Decision:** Admin access is gated by an `ADMIN_USER_IDS` env var (comma-separated UUIDs) checked in the layout's server component. Data is fetched via four `SECURITY DEFINER` Postgres functions that bypass RLS, with `EXECUTE` revoked from `anon` and `authenticated` roles.

**Alternatives considered:**
1. **RLS policy with an `is_admin` column on `users`** — requires a migration, adds a privilege-escalation surface if the column is writable, and couples admin status to the database.
2. **Supabase custom claims in JWT** — requires changes to the auth flow and token generation. More correct long-term but overkill for a single-founder dashboard.
3. **Env var allowlist** (chosen) — zero-migration, easy to rotate, works with any auth provider. The layout server component checks before rendering; the RPCs are only callable by `service_role` anyway.

**Why SECURITY DEFINER RPCs:** Admin queries need to aggregate across all users (bypassing RLS). The service client already uses `SUPABASE_SECRET_KEY`, but RPCs encapsulate the query logic in Postgres and prevent ad-hoc cross-user reads from application code. Revoking `EXECUTE` from `anon`/`authenticated` ensures the functions can only be called via the service client.

**DAU/WAU/MAU:** Computed by fetching `user_id` from `daily_usage` with date filters and deduplicating in JS via `Set`. At current scale (~1k rows), this is simpler than a dedicated RPC. Revisit if `daily_usage` exceeds ~50k rows.

## Separate Email Preference for Mentions (2026-02-24)

**Decision:** Added `email_mention_notifications` (boolean, default `true`) as a separate column from `email_notifications`, giving users independent control over comment emails and mention emails.

**Alternatives considered:**
1. **Single boolean for all emails** — simpler, but users who want comment notifications but not mention spam (or vice versa) have no recourse.
2. **JSON preferences object** — a single `email_preferences` JSONB column with granular keys. More flexible but harder to query from the email-sending code paths, and overkill when there are only two notification types.
3. **Separate boolean per type** (chosen) — mirrors the existing `email_notifications` pattern. Each email-sending code path checks the relevant column. Easy to extend later by adding another boolean column.

**Email type differentiation:** The email template now has three types: `comment`, `mention` (in a comment), and `post_mention` (tagged in a post description). The in-app notification type stays `mention` for both — only the email subject/body distinguishes them.

## Mention Notification Deduplication (2026-02-25)

**Decision:** The PATCH `/api/posts/[id]` handler now (1) only runs mention notification logic when `body.description` is present in the update payload, and (2) queries existing `mention` notifications for the post before inserting, skipping users who already have one.

**Problem:** Every post save — including image reorders, title edits, or caption generation — re-inserted mention notifications for all `@username` references in the description. Users received duplicate in-app notifications on each save. Emails were deduplicated by Resend's idempotency key, but DB rows were not.

**Alternatives considered:**
1. **Diff old vs. new description to find new mentions** — more precise but requires fetching the old description before the update. Adds a read query and string-diffing logic for marginal benefit over the simpler approach.
2. **Unique constraint on `(type, post_id, user_id)` in notifications table** — prevents duplicates at the DB level but turns the insert into an upsert, and doesn't prevent the unnecessary email-sending code path from executing.
3. **Gate on `body.description` + query existing notifications** (chosen) — two simple checks that prevent both the unnecessary DB writes and the email code path. No schema migration needed.

**Supersedes:** The "Accepted as V1 tradeoff" note in the "@Mention Tagging" decision (2026-02-18) which deferred diff-based deduplication.

## Social Achievements: Separate RPC + Trigger-Based Filtering (2026-02-23)

**Decision:** Created a separate `get_social_achievement_stats` RPC (not extending the existing `get_achievement_stats`) and added a `trigger` parameter to `checkAndAwardAchievements` that filters which achievements to check and which RPCs to call.

**Alternatives considered:**
1. **Extend existing RPC** — add `kudos_received`, `kudos_sent`, `comments_received`, `comments_sent` columns to `get_achievement_stats`. Simpler migration but creates a wider query touching `daily_usage`, `kudos`, `comments`, and `posts` on every call, even when only one category is needed.
2. **No trigger filtering** — check all 33 achievements on every trigger. A single kudos toggle would fire 6 RPC calls (usage stats + streak + social stats, twice for giver + receiver). Wasteful.
3. **Separate RPC + trigger filtering** (chosen) — social triggers only call `get_social_achievement_stats`, usage triggers only call `get_achievement_stats` + `calculate_user_streak`. Each path touches only the tables it needs.

**Self-interactions:** Kudos/comments on own posts count toward achievements. The schema doesn't prevent self-kudos (only the notification is skipped), and filtering adds join complexity for negligible impact on thresholds.

**Slug convention:** Category-prefixed thresholds (`kudos-received-25`, `kudos-sent-100`, `comments-received-500`) for consistency with existing tiered achievements (`1m-output`, `10m-output`). Enables prefix-based queries and makes tier progression self-documenting in the DB.

## Achievement Stats: Supabase RPC Over Client-Side Aggregation (2026-02-24)

**Decision:** Created a `get_achievement_stats` plpgsql function that returns a single row of pre-aggregated stats (total cost, output/input/cache tokens, sessions, max daily cost, sync count, verified sync count). `checkAndAwardAchievements` now calls this RPC instead of fetching all `daily_usage` rows and reducing client-side.

**Alternatives considered:**
1. **Keep client-side aggregation** — works at current scale (~216 rows) but transfers increasingly more data as users accumulate history. Five `.reduce()` calls on the full result set.
2. **Postgres VIEW** — pre-defined but still computes on every query without caching. An RPC with `STABLE` marking gives the planner the same optimization hints.
3. **Materialized view + cron refresh** — overkill for a function called once per usage submit. Stale data risk for badges (user earns a badge but doesn't see it until next refresh).

**Why RPC:** Single network round-trip returns exactly the shape the achievement checker needs. `STABLE` lets Postgres optimize within a transaction. Granted only to `service_role` — matches the existing pattern where achievements are awarded server-side only.

**Bug fixed:** The PR's `verifiedSyncCount` incorrectly summed `session_count` for verified rows. The RPC uses `COUNT(*) FILTER (WHERE is_verified)`, which correctly counts the number of verified daily_usage rows.

## OG Font Loading: new URL() + Protocol Detection (2026-02-23)

**Decision:** Font files for OG image generation are referenced via `new URL("../assets/Inter-Bold.ttf", import.meta.url)` and loaded through a shared `lib/og-fonts.ts` module. The loader detects `file://` protocol (local dev) and uses `readFile(fileURLToPath(url))`, while production uses `fetch()`.

**Problem:** The original approach used `readFile(join(process.cwd(), "assets/..."))` which fails on Vercel because serverless functions don't bundle files referenced by `process.cwd()` paths. Switching to `fetch(new URL(...))` fixed production but broke local dev — Node.js `fetch()` doesn't support `file://` URLs.

**Alternatives considered:**
1. **`readFile` with `process.cwd()`** — doesn't work on Vercel (files not bundled into serverless function).
2. **`fetch(new URL(..., import.meta.url))` only** — works on Vercel (http:// URLs) but throws "not implemented" on local dev (file:// URLs).
3. **Protocol detection with dual loaders** (chosen) — `file://` uses `readFile`, `http(s)://` uses `fetch`. Works in both environments.

**Why `new URL()` matters:** Next.js file tracing only bundles assets referenced via `new URL("...", import.meta.url)`. This is what tells the bundler to include the .ttf files in the serverless function output.

## Landing Page: Motion for React over Custom useInView (2026-02-22)

**Decision:** Replaced the custom `useInView` hook and CSS `transition` classes with Motion for React (`motion/react`) for all landing page scroll animations. The custom `useInView` hook remains in the codebase for non-landing components (e.g. `HowItWorks.tsx`).

**What Motion enables that CSS transitions don't:**
1. **Scroll-linked parallax** — Hero background moves at 30% scroll speed, ProductShowcase cards drift at different rates. These are continuous transforms tied to scroll position, not possible with CSS `transition` + IntersectionObserver.
2. **Spring physics** — smoother, more natural entrance animations with eased cubic curves instead of CSS linear/ease-out.
3. **Custom variants with `custom` prop** — stagger delays computed per-card index without inline `style` hacks.

**Alternatives considered:**
1. **Keep custom `useInView` + CSS** — zero dependency cost but can only do binary in/out transitions, no scroll-linked continuous movement.
2. **CSS `@scroll-timeline`** — native but poor browser support as of Feb 2026.
3. **GSAP ScrollTrigger** — powerful but large bundle, commercial license for premium features.

**Why Motion:** Small bundle (tree-shakeable), React-native API (`motion.div`), first-class `useScroll`/`useTransform` for parallax, and widely adopted.

## Landing Page: No whitespace-nowrap on Mobile-Visible Text (2026-02-22)

**Decision:** Removed `whitespace-nowrap` from the CTA subtitle and replaced with `text-wrap: balance`. As a rule, no user-facing text on the landing page should use `whitespace-nowrap` unless it's within an `overflow-hidden` container or only visible on wide breakpoints.

**Why:** At 390px viewport width, the CTA subtitle ("Join motivated Claude Code builders whose work you'll love.") rendered as a 518px-wide single line, overflowing the screen. `text-wrap: balance` gives a cleaner two-line split than default wrapping.

## Recap Background: Session-Local, URL-Param Persistence (2026-02-22)

**Decision:** Background selection is session-local state (React `useState`). No DB migration. The selected background ID is encoded in the shareable URL as `?bg=03` and in the download endpoint as a query param. The OG image route reads `?bg` from the URL; defaults to `01` if not specified.

**Alternatives considered:**
1. **Store preference in user profile** — adds a column and migration for a cosmetic preference. Overkill for v1 where users pick fresh each time.
2. **Cookie/localStorage** — would persist across page loads but doesn't help with shareable links or OG images. URL params are more portable.

**Why this option:** Zero infrastructure cost, the URL is the source of truth for shared cards, and it's trivially extensible if we later add persistence.

## Achievements: Definitions in Code, Records in DB (2026-02-22)

**Decision:** Achievement badge definitions (slug, title, emoji, threshold check function) live in a typed const array in `lib/achievements.ts`. Earned records are stored in `user_achievements` (user_id, achievement_slug, earned_at). The `checkAndAwardAchievements` function runs fire-and-forget after each usage submit, fetches the user's stats, and inserts any newly earned badges.

**Alternatives considered:**
1. **Definitions in DB** — a `badge_definitions` table with thresholds. More flexible but adds a table for data that changes with code deploys, not at runtime. Thresholds are tightly coupled to the check logic.
2. **Cron-based batch check** — run a scheduled job to check all users. Unnecessary overhead when we already have the trigger point (usage submit). Users want instant feedback.
3. **Supabase database trigger on `daily_usage`** — harder to test, can't access aggregate stats cleanly in a trigger, and the project convention is API-route-based side effects.

**Why definitions in code:** Badge criteria change with feature releases, not runtime config. TypeScript gives us type-safe check functions. Adding a new badge is a single array entry — no migration needed. The DB table is just a ledger of earned records.

**RLS:** SELECT-only for all users (achievements are public). No INSERT grant for `authenticated` — awards are inserted server-side via service client to prevent users from granting themselves badges.

## Multiple CLI Syncs Per Day: Upsert Over Reject (2026-02-21)

**Decision:** Removed the client-side "already synced today" guard in `sync.ts`. When `last_push_date >= today`, the CLI now re-pushes today's data (`days: 1`) instead of returning early. The server already uses upserts on both `daily_usage` (on `user_id,date`) and `posts` (on `daily_usage_id`), so re-submitting correctly updates the data. Added a pre-upsert existence check on the server to return `action: "created" | "updated"` in the response.

**Alternatives considered:**
1. **Keep the guard but add a `--force` flag** — adds CLI surface area for what should be the default behavior. Users expect later runs to have more accurate totals.
2. **Detect data changes client-side and skip if unchanged** — unnecessary complexity. The upsert is cheap and the server is the source of truth.

## Shareable Recap Cards: Shared Utility + OG Image Pattern (2026-02-21)

**Decision:** Recap data computation lives in a shared utility (`lib/utils/recap.ts`) used by both the API route and OG image generator. The OG image card JSX is a separate shared component (`lib/utils/recap-image.tsx`) reused across the landscape OG route and square download endpoint. The public recap page at `/recap/[username]` is outside the `(app)` route group so it doesn't require auth, while the card preview page at `/(app)/recap` is inside the auth-protected group.

**Alternatives considered:**
1. **Inline all stats computation in each route** — leads to duplicated date math and model resolution logic across 3+ files.
2. **Single API route that generates both data and images** — OG images need to be on a specific file convention path (`opengraph-image.tsx`), so they need their own route regardless.
3. **Canvas-based image generation (Puppeteer, Playwright)** — heavyweight dependency. `next/og` ImageResponse is already proven in this codebase and requires no extra infra.

**Why service client for OG image:** The OG image route is hit by crawlers (Twitter, LinkedIn) without user auth cookies. Using the service client (`getServiceClient()`) allows fetching the public user's data without requiring a session.

## Image Gallery: 5-Image Preview Limit, No External Carousel (2026-02-21)

**Decision:** The feed grid shows at most 5 images with a "+N" overlay for the remainder. The lightbox is a custom component using `createPortal`, not an external carousel library.

**Alternatives considered:**
1. **Show all images in the grid** — clutters the feed card, especially with 10 images. Strava caps at 5 visible.
2. **External carousel library (Swiper, Embla)** — adds a dependency for a feature that only needs prev/next navigation and swipe. The custom lightbox is ~100 lines with keyboard, touch, and a11y support built in.
3. **CSS scroll-snap gallery** — inline scrolling doesn't provide the full-screen immersive experience users expect from image lightboxes.

**Why 5:** Mirrors Strava's pattern. The 5-image layout (tall left + 2x2 right) is visually balanced. The "+N" overlay creates curiosity to click through — good for engagement.

## Email Notifications: React Email + Idempotency Keys (2026-02-21)

**Decision:** Upgraded email templates from raw HTML strings to React Email components (`@react-email/components`). Extended notifications to cover both comments and @mentions. Added idempotency keys (`comment-notif/{commentId}`, `mention-notif/{commentId}/{userId}`, `mention-post/{postId}/{userId}`) and Resend tags for tracking. Using Resend's `react` parameter which auto-generates both HTML and plain text.

**Why React Email over raw HTML:** Component-based, Tailwind-styled emails with `pixelBasedPreset` (rem→px). Resend SDK auto-generates plain text from the React tree — no manual `text` field needed. Easier to maintain and extend to new notification types.

## Email Notifications: Fire-and-Forget with Stateless Unsubscribe (2026-02-20)

**Decision:** Send notification emails directly from API routes via Resend, fire-and-forget (non-blocking). Unsubscribe tokens use HMAC-signed stateless tokens (no database lookup for verification).

**Alternatives considered:**
1. **Database-backed unsubscribe tokens** — requires a new table, token cleanup jobs, and lookup on every unsubscribe. Overkill for an idempotent toggle.
2. **Email queue (BullMQ, Inngest)** — adds infrastructure for a feature that sends at most one email per comment. Deferred until volume justifies it.
3. **Supabase database trigger** — harder to debug, can't access auth.users email easily, and the project convention is API-route-based notifications (per DECISIONS.md).

**Token approach:** `base64url(userId).HMAC-SHA256(userId, UNSUBSCRIBE_SECRET)` — mirrors the CLI auth token pattern in `lib/api/cli-auth.ts`. No expiry needed because unsubscribe is idempotent and non-destructive.

## @Mention Tagging: Any User Mentionable, Autocomplete for Followed (2026-02-18)

**Decision:** Any valid `@username` creates a mention notification. The autocomplete dropdown only suggests followed users (convenience, not enforcement).

**Alternatives considered:**
1. **Only followed users can be mentioned** — too restrictive, prevents cross-community interaction.
2. **Global user search in autocomplete** — privacy concern (leaks usernames), heavier query load. Deferred to V2 if needed.
3. **Diff old-vs-new mentions on description re-save** — prevents duplicate notifications on re-save but adds complexity. Accepted as V1 tradeoff.

**De-duplication rule:** When a user comments on someone's post and also @mentions the post owner, the post owner gets only the "comment" notification (not a redundant "mention").

## Supabase Security Hardening: Defense-in-Depth Grants (2026-02-18)

**Decision:** Revoked all excess table-level grants from `anon` and `authenticated` roles. `anon` is now SELECT-only on every table. `authenticated` gets only the specific privileges its RLS policies actually allow (e.g., `users` gets SELECT+UPDATE, `posts` gets SELECT+INSERT+UPDATE+DELETE).

**Problem:** Supabase's default schema grants `ALL PRIVILEGES` to `anon` and `authenticated` on every table, relying entirely on RLS policies for access control. This is a single layer of defense — one misconfigured or accidentally dropped policy exposes full CRUD access to the entire table.

**Alternatives considered:**
1. **Leave defaults, trust RLS** — works until it doesn't. The Moltbook breach (1.5M credentials exposed) was exactly this: Supabase defaults + missing RLS.
2. **Restrict grants to match RLS policies** (chosen) — defense-in-depth. Even if a policy is dropped, the grant prevents unauthorized operations.

**Also fixed:** Revoked EXECUTE on all SECURITY DEFINER functions from `anon`/`authenticated`. `lookup_user_id_by_email` was callable by unauthenticated users, allowing email-to-UUID enumeration via the `auth.users` table.

## Leaderboard: Regular Views Over Materialized Views (2026-02-18)

**Decision:** Converted all four leaderboard materialized views to regular Postgres views and removed the `pg_cron` refresh jobs.

**Problem:** Leaderboard data was up to 15 minutes stale. Users who pushed a session wouldn't see their rank update immediately — bad for a product built around dopamine feedback loops.

**Alternatives considered:**
1. **Increase refresh frequency (e.g., every 1 minute)** — still not real-time, adds unnecessary cron load.
2. **Supabase Realtime subscriptions** — over-engineered for current scale; requires client-side state management.
3. **Regular views** (chosen) — queries compute on every request, but the dataset is small (~36 users, ~93 daily_usage rows). The JOIN + GROUP BY + SUM runs in under 1ms.

**When to revisit:** If `daily_usage` exceeds ~100k rows or query time exceeds ~50ms, switch back to materialized views with a shorter refresh interval.

## ccusage npx Fallback (2026-02-18)

**Decision:** When the `ccusage` binary isn't found on PATH or in well-known directories, the CLI falls back to `npx --yes ccusage` before erroring.

**Problem:** Users running `npx straude@latest` for the first time don't have `ccusage` installed globally. The CLI errored with "ccusage is not installed" — a poor first-run experience.

**Tradeoff:** The npx fallback is slower on first run (~5-10s to download ccusage) and subsequent runs still have npx overhead (~200-300ms). Users who install ccusage globally get the fast path automatically.

## ccusage Binary Resolution and Error Diagnostics (2026-02-18)

**Decision:** The CLI now resolves the `ccusage` binary via `which` first, then probes well-known global bin directories as a fallback. Error messages include diagnostic metadata (resolved path, error code, exit status, signal, PATH snippet).

**Problem:** Users reported "ccusage failed: unknown error" even with ccusage installed globally. Root cause: `execFileSync` without a shell throws `ENOENT` (a Node `SystemError` with `code: "ENOENT"`) when the binary isn't found — it does NOT set `status: 127` or populate `stderr`. The old error handler only checked `status === 127` and `stderr.includes("not found")`, so ENOENT errors fell through to the generic `error.stderr ?? "unknown error"` path. Since ENOENT errors have no `stderr`, the user saw "unknown error" with no actionable information.

**Secondary cause:** `execFileSync` inherits the Node process's PATH, which may not include directories added by nvm/volta/fnm/Homebrew in the user's shell profile (`.zshrc`). The binary exists but the CLI can't find it.

**Alternatives considered:**
1. **Spawn with `shell: true`** — would use the user's shell and source their profile, but introduces shell injection risk and portability issues.
2. **Require users to pass `--ccusage-path`** — bad UX; most users expect global installs to just work.
3. **`which` + fallback probe** (chosen) — `which` covers the common case; the probe list handles nvm/volta/fnm/Homebrew/bun/pnpm global installs.

**Error detection now covers:** `ENOENT` code, exit status 127, stderr "not found", ENOENT in message string, `EACCES` (permission denied), timeout (`killed`/`SIGTERM`). Diagnostic context is appended to every error so users can paste the full output in bug reports.

## Feed Tabs — Client-Side Switching (2026-02-18)

**Decision:** Tab switching fetches data client-side via `/api/feed?type=X` and uses `router.replace` to update the URL, rather than triggering a full server-side page reload.

**Alternatives considered:**
1. **Server-side only (router.push with `?tab=`)** — simpler, but causes a full page reload on every tab switch, making the UX feel sluggish.
2. **Client-side fetch + router.replace** (chosen) — instant tab switch with no page reload. URL still updates for shareability. SSR provides the correct initial data on direct navigation.

**Global as default:** New users previously saw an empty feed with a "find users to follow" prompt — a poor first experience. The global feed (all public users' posts) is now the default, ensuring every user sees content immediately.

## Security Headers in next.config.ts (2026-02-18)

**Decision:** Added `X-Content-Type-Options`, `X-Frame-Options`, `Strict-Transport-Security`, `Referrer-Policy`, and `Permissions-Policy` headers to all routes via `next.config.ts`.

**Why no CSP yet:** A strict Content-Security-Policy requires auditing all inline scripts, style sources, and third-party origins (Supabase, Vercel Analytics, any CDN images). Adding a CSP that's too restrictive breaks the app; adding one that's too permissive (`unsafe-inline`) provides little value. Deferred to a follow-up where each source can be inventoried and nonce-based CSP applied.

**Alternatives considered:**
1. **Custom proxy.ts headers** — ties security to auth middleware; headers should apply to all routes unconditionally.
2. **Vercel vercel.json headers** — platform-specific; `next.config.ts` is portable.
3. **next.config.ts `headers()`** (chosen) — standard Next.js approach, applies at build time, works on all deploy targets.

## Open Redirect Prevention in Auth Callback (2026-02-18)

**Decision:** The `next` query parameter in `/callback` is validated to ensure it starts with `/` and does not contain `//` before use in a redirect.

**Problem:** `NextResponse.redirect(\`${origin}${next}\`)` with an unvalidated `next` parameter allows an attacker to craft `?next=//evil.com`, which some browsers interpret as a protocol-relative URL redirect.

**Fix:** Simple allowlist check — must start with `/` and must not start with `//`. Falls back to `/feed` on failure.

## SSRF Prevention: Image URL Allowlisting (2026-02-18)

**Decision:** The `/api/ai/generate-caption` endpoint validates that all image URLs belong to the project's Supabase storage origin before passing them to the Anthropic API.

**Problem:** The endpoint accepted arbitrary URLs from the client and forwarded them to Anthropic's vision API. An attacker could pass internal network URLs or attacker-controlled hosts, using the server as a proxy (SSRF).

**Why allowlist over blocklist:** Blocklists (e.g., blocking `localhost`, `169.254.x.x`) are easily bypassed via DNS rebinding, IPv6, or URL encoding tricks. Allowlisting the known Supabase storage domain is the only reliable defense.

## Next.js 16: proxy.ts Not middleware.ts (2026-02-18)

**Decision:** This project uses `proxy.ts` for request interception, not `middleware.ts`. Next.js 16 introduced the proxy file convention; having both files causes a hard build failure.

**Implication:** Any auth guards, redirects, or request transforms must be added to `apps/web/proxy.ts`. Never create a `middleware.ts` file.

## Deterministic Render Data for SSR Components (2026-02-17)

**Decision:** Landing page components that need varied visual data (e.g., contribution graphs) use hardcoded static arrays instead of `Math.random()`.

**Problem:** `ProfileMockup` generated contribution graph cells with `Math.random()`, producing different values on server and client. React logged hydration mismatch errors for every cell.

**Alternatives considered:**
1. **`suppressHydrationWarning`** — hides the error but leaves visual flicker on hydration.
2. **Client-only rendering via `useEffect`** — delays the graph until after hydration, causing a visible pop-in.
3. **Deterministic static data** (chosen) — a `CONTRIBUTION_CELLS` constant provides the same values on server and client.

**Why option 3:** Zero runtime cost, no visual flicker, no suppressed warnings. The data is decorative — it doesn't need to be dynamic.

## Landing Page Voice: Athletic/Endurance Theme (2026-02-17)

**Decision:** All landing page copy follows an "endurance athlete meets Claude Code power user" voice. Language evokes training logs, sessions, streaks, pace, and discipline.

**Why:** Straude is positioned as "Strava for Claude Code." The copy should reinforce that analogy throughout — not just in the tagline. Generic SaaS language ("Get Started", "Features", "Social proof") was replaced with athletic vocabulary ("Start Logging", "Built for the daily grind", "Locked in.").

**Design research:** Studied superpower.com (by Daybreak Studio), tryflint.com, and slope.agency for patterns. Key takeaways applied: single accent color for CTAs only, outcome-first hierarchy, restraint as a design signal, never label a section "Social proof", typography carries hierarchy over color.

## E2E Tests with Playwright (2026-02-17)

**Decision:** Added Playwright alongside Vitest. Vitest handles unit/component tests; Playwright handles full-page browser tests.

**Why:** The hydration error was only reproducible in a real browser — JSDOM doesn't run React's hydration reconciliation. Playwright catches console errors that unit tests miss.

**Config:** Uses `reuseExistingServer: true` locally (avoids port conflicts with running dev servers) and spins up its own server in CI.

## Strava-Inspired Layout: Top Header + Profile Sidebar (2026-02-17)

**Decision:** Replaced the left navigation sidebar with a Strava-style user profile card. Navigation moved to a new sticky top header bar (hidden on mobile, where the bottom nav handles it).

**Alternatives considered:**
1. **Keep nav sidebar, add header on top** — cluttered, duplicates navigation.
2. **Merge nav into mobile-style bottom bar for all viewports** — loses the profile card real estate on desktop.
3. **Top header for nav, left column for profile card** (chosen) — mirrors Strava's dashboard layout, gives each concern its own space.

**Why option 3:** Users see their own profile/stats at a glance (streak, follower counts, latest activity) without navigating away from the feed. The top header is a well-understood pattern for site-wide navigation. Mobile stays unchanged (bottom nav).

**Data fetching:** Sidebar data (follower/following counts, streak, latest post) is fetched in `Promise.all` in the app layout alongside the existing profile query, keeping server-side data loading parallel.

## Streak RPC: UTC Date Fallback (2026-02-17)

**Decision:** `calculate_user_streak` checks `CURRENT_DATE` first; if no usage exists, falls back to `CURRENT_DATE - 1` before returning 0.

**Problem:** Supabase runs in UTC. A user in UTC-8 who logged activity at 10pm local time (6am UTC next day) would have no usage for the current UTC date until their next session. The streak function returned 0 despite 8 consecutive days of data.

**Alternatives considered:**
1. **Pass user timezone to the RPC** — more accurate but adds complexity and requires the client to always supply timezone.
2. **Check yesterday as fallback** (chosen) — simple, handles the common case where the user hasn't pushed yet today.

**Why option 2:** The one-day grace period covers the UTC offset gap for all timezones (max offset is UTC+14/UTC-12). No client changes needed. If the user truly hasn't logged in 2+ days, it correctly returns 0.

## Notifications: Table + API Route Pattern (2026-02-17)

**Decision:** Notifications are inserted from existing API routes (follow, kudos, comments) rather than using database triggers.

**Alternatives considered:**
1. **Database triggers** — auto-insert on `follows`/`kudos`/`comments` insert. Decoupled but harder to debug, can't skip self-notifications cleanly.
2. **Application-level inserts in API routes** (chosen) — explicit, easy to add conditions (skip self-notifications), fire-and-forget.

**Why option 2:** The API routes already have the auth context needed to determine actor and target. Self-notification skipping is a simple `if` check. Notification inserts are non-blocking (fire-and-forget) so they don't slow down the primary operation. Triggers would require plpgsql logic for the self-notification check and are harder to test.

## CLI Default Command: Smart Sync (2026-02-17)

**Decision:** Running `npx straude@latest` with no arguments triggers a "sync" flow that authenticates if needed, then pushes only new stats since the last push.

**Alternatives considered:**
1. **Always push today only** — simple but forces users to manually backfill gaps.
2. **Server-side diff** — query the API for existing dates, push missing ones. More accurate but adds a network round-trip and requires a new API endpoint.
3. **Local `last_push_date` tracking** (chosen) — store the last successful push date in `~/.straude/config.json`, compute the diff client-side.

**Why option 3:** Zero server changes, no extra network call, works offline for date computation. The trade-off is that if a user pushes from a different machine, the local state won't know — but this is an acceptable edge case for v1. The `push` command with `--days` remains available for manual backfill.

## Incremental Push Date Tracking

**Decision:** `last_push_date` is persisted in `~/.straude/config.json` alongside auth credentials. Updated after every successful push (both explicit `push` and default `sync`).

**Behavior:**
- No `last_push_date` (first push): push today only.
- `last_push_date` < today: push from `last_push_date` to today (gap days), capped at `MAX_BACKFILL_DAYS` (7).
- `last_push_date` >= today: print "Already synced today" and exit.

**Why local over server:** Avoids coupling the CLI default flow to a server endpoint that doesn't exist yet (`/api/users/me/status` GET handler is unimplemented). Keeps the CLI self-contained.

## Date Arithmetic: String-Based Local Parsing

**Decision:** `daysBetween()` in `sync.ts` parses date strings as local dates (`new Date(year, month-1, day)`) rather than using `new Date("YYYY-MM-DD")`.

**Why:** `new Date("2026-02-14")` parses as UTC midnight, while `new Date()` returns local time. In timezones west of UTC, this causes an off-by-one error (e.g., 3 days ago computes as 4). Parsing components explicitly into local dates eliminates this class of bug.

## Subcommands Remain Available

**Decision:** `login`, `push`, `status` remain as explicit subcommands. The default (no subcommand) is additive, not a replacement.

**Why:** Power users and CI workflows may need explicit control (e.g., `push --days 7 --dry-run`). The default sync command is sugar for the common case.

## `pushCommand` Accepts Optional Config Override

**Decision:** `pushCommand(options, configOverride?)` accepts an optional config parameter so the sync command can pass in the config it already loaded (or obtained post-login) without calling `requireAuth()` again.

**Why:** The sync flow loads config to check auth state, then optionally runs login. Passing the config avoids a redundant file read and prevents `requireAuth()` from `process.exit(1)` in a context where we already handled the unauthenticated case.

## `--api-url` Overrides Stored Config (2026-02-17)

**Decision:** When `--api-url` is passed, it overrides the `api_url` in stored config for the current invocation — without mutating the persisted config file.

**Bug:** A user who ran `straude login --api-url http://localhost:3000` had `api_url: "http://localhost:3000"` saved in config. When they later ran `straude --api-url http://localhost:3001`, the push still hit port 3000 because the stored config took precedence.

**Fix:** Both `syncCommand` and `index.ts` (for direct `push`) merge the override into a copy of the config before passing it to `pushCommand`. The persisted config is not mutated.

## Integration Flow Tests (2026-02-17)

**Decision:** Added `__tests__/flows/cli-sync-flow.test.ts` that mocks only at boundaries (fetch, fs, child_process) rather than at module boundaries.

**Why:** The existing unit tests mock `apiRequest`, `requireAuth`, etc. — which means they never exercise the actual HTTP URL construction, header assembly, or config-to-API wiring. The flow tests caught the `--api-url` override bug and verify exact endpoint paths, preventing silent 404s.

## "Already Synced" Stats Preview (2026-02-18)

**Decision:** When the user has already synced today, the CLI still runs `ccusage` and prints today's stats before showing "Already synced today."

**Why:** Users run `bunx straude` to see their stats as much as to push them. Silently exiting with just a message gives no feedback on current usage. Showing the stats makes the CLI useful as a dashboard command even when there's nothing new to push. The ccusage call is best-effort — failures are silently caught so the "already synced" message always appears.

## npm Publish: `main` Field Required for ESM Bin Packages (2026-02-18)

**Decision:** Added `"main": "dist/index.js"` to `package.json` alongside the `bin` entry.

**Bug:** npm 11 silently strips the `bin` entry during publish for ESM packages (`"type": "module"`) that lack a `main` field, with the warning `"bin[straude]" script name was invalid and removed`. The published package had no binary, so `npx straude` failed.

**Fix:** Adding `main` pointing to the same entrypoint satisfies npm's validation. The `main` field is redundant for a CLI-only package but harmless.

---
**Decision (2026-07-04):** Activation funnel events are captured exclusively server-side; the browser posthog-js duplicate capture in `trackActivationEvent` was removed.

**Updated 2026-10-28:** The request-consented lifecycle decision above supersedes this entry's consent exemption. Server-side ownership remains; sanitized properties do not exempt optional analytics from consent.

**Alternatives considered:** (1) Browser capture as canonical — rejected: it only covers consented users, dropping pre-consent top-of-funnel data. (2) Keep both and filter by a `source` property in funnels — rejected: the two paths use different distinct-id graphs (Supabase user id / activation cookie server-side vs. PostHog device id client-side), so identity fragments and anonymous→signed-up conversion math stays wrong even after filtering.

**Why server-side:** it fires unconditionally (consent-exempt because properties are allowlist-sanitized: no prompts, paths, emails, or raw usage), and it owns `$identify` anonymous→user stitching via the `straude_activation_id` cookie.

---
**Decision (2026-07-04):** `first_sync_confirmed` is gated on the user's *earliest* `daily_usage.created_at` being <24h old, with a per-user `$insert_id`, instead of a row-count check or a persisted flag.

**Alternatives considered:** `count === 1` gate — rejected because a default first sync backfills 3 days (up to 30 with `--days 30`), creating multiple rows at once and missing most genuine first syncs. Persisted `first_sync_confirmed` flag — rejected as a schema migration for something the earliest-row query answers for free. `$insert_id` dedup alone — rejected because PostHog's dedup window is best-effort over days, not a lifetime guarantee; it serves as a backstop inside the 24h window only.

## ccusage Owns Sources and Current Model Pricing (2026-07-09)

**Decision:** Require stable `ccusage >=20.0.20`, run unified reports with online LiteLLM pricing by default, and accept every non-empty source ID ccusage emits. Preserve each daily row's `metadata.agents` in the normalized entry and collector metadata. Claude and Codex retain explicit collector markers only for their existing repair semantics; other sources use the generic ccusage run metadata.

**Alternatives considered:**

1. **Keep a Straude source whitelist** — rejected because it already caused valid OpenCode, Gemini CLI, and other unified rows to be discarded, and it would drift every time ccusage adds a source or a configured pi-format store.
2. **Keep offline pricing as the default** — rejected because the `20.0.16` embedded snapshot prices the bare `gpt-5.6` label differently from the current LiteLLM row, while `--no-offline` refreshes it correctly. Straude's cumulative spend metric values accuracy above the small pricing-fetch latency.
3. **Reimplement GPT-5.6 prices in Straude** — rejected because duplicate model tables create another source of drift and lose ccusage's request-level long-context handling.

**Why this option:** ccusage is already the authoritative local parser and pricing adapter. Straude should validate its output shape, preserve source provenance, and test the resulting totals, not maintain a parallel catalog. A real Codex JSONL fixture exercises the installed native ccusage binary against all four GPT-5.6 variants and locks both token buckets and the LiteLLM-priced total.

## Acquisition Sources Are a Separate Array Column (2026-09-20)

**Decision:** Store the onboarding survey answer as `users.heard_about_sources TEXT[]` and keep `heard_about` as the optional free-text detail behind the "Other" option. Reuse the existing `HEARD_ABOUT_OPTION_KEYS` catalog values as the stored keys, and validate them in `PATCH /api/users/me`.

**Alternatives considered:**

1. **Encode the selection inside the existing `heard_about` text column** — rejected because it mixes a closed set with free text in one field. Every count would need parsing, and "Other" could not be stored without a second convention inside the same string.
2. **One boolean column per option** — rejected because the option list changes, and each change would need a migration plus a code change in three places.
3. **A join table (`user_heard_about`)** — rejected as more machinery than the data needs. There is no per-row attribute to store, and Postgres arrays aggregate with `unnest` when analysis needs counts.

**Why arrays plus a catalog:** the keys are stable machine values, so labels can change without a data migration, and analytics can group by key. Unknown keys are rejected rather than coerced, so a stale client cannot write a value the catalog does not describe.

## The Survey Closes Onboarding Instead of Gating It (2026-09-20)

**Decision:** Show the survey as the final step of the existing `/onboarding` page, after the first sync succeeds. Keep the `onboarding_completed` save where it is, so it still fires as soon as usage arrives.

**Alternatives considered:**

1. **A separate `/onboarding/heard-about` route after the sync step** — rejected because `onboarding_completed` would have to move to the last step. That delays the welcome email, and it would skip the server-side `activation_completed` event for anyone who syncs and then abandons the survey, corrupting the activation funnel this project measures.
2. **A blocking step before the sync command** — rejected because it puts a survey in front of the activation action, which the first-sync conversion work set out to shorten.

**Why the inline step:** onboarding still completes on confirmed usage, so no funnel event changes meaning. The survey is the last thing a new user sees before entering the app, and Skip leaves the database untouched.

## A Newer Collector Version Is the Source of Truth for Stored Rows (2026-10-08)

**Decision:** `submit_usage_day_v2` lets a trusted partitioned snapshot replace an existing `usage_agent_daily` row, in either direction, when the snapshot's `collector.version` is strictly newer (semver) than the stored row's `collector.version`. Same-version snapshots keep the monotonic guard. Older collectors are rejected before either overwriting or deleting newer source rows. A stored row with a missing or unparseable version counts as older. The CLI persists `ccusage_version_pushed` and re-submits the existing 30-day backfill window when the installed ccusage is newer.

**Alternatives considered:**

1. **Send `authoritative_correction` on every upgrade** — rejected because the flag is a per-migration server switch (`ccusage-by-agent-v2`) that also deletes agent rows missing from the snapshot. Reusing it for each ccusage release would make that broad override routine.
2. **Repair stored rows with SQL** — rejected because direct rewrites of usage totals are banned by the migration-safety test and cannot recompute from source logs. Only the user's machine has the logs.
3. **Drop the regression guard for trusted snapshots** — rejected because a machine that lost its local logs would then silently overwrite good history with smaller numbers.

**Why a version comparison:** it states the actual reason a decrease is safe, which is that a newer collector computes the numbers, not that the numbers are bigger. The monotonic guard remains for equal versions; the collector-provenance fence rejects older versions before any source mutation. Cost: a CLI that moves to a buggy newer ccusage can lower history too, so the ccusage floor and release checks are still the control for collector quality.
