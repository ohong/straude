import Link from "next/link";
import { formatCurrency, formatTokens } from "@/lib/utils/format";
import type { PersonalWeeklyReview } from "@/lib/utils/personal-review";
import { toolLabels } from "../usage/usage-tools";

type BreakdownEntry = NonNullable<PersonalWeeklyReview["comparison"]>["tools"][number];

const receiptFormat = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});
const signedNumber = new Intl.NumberFormat("en-US", { signDisplay: "exceptZero" });

function money(value: number): string {
  return `${value < 0 ? "−" : ""}$${formatCurrency(Math.abs(value))}`;
}

function moneyChange(current: number, previous: number): string {
  const delta = current - previous;
  if (Math.abs(delta) < 0.005) return money(0);
  return `${delta > 0 ? "+" : ""}${money(delta)}`;
}

function ReviewPeriod({
  id,
  label,
  start,
  end,
  totals,
  activeDays,
  expectedDays,
}: {
  id: string;
  label: string;
  start: string;
  end: string;
  totals: PersonalWeeklyReview["current"];
  activeDays: number;
  expectedDays: number;
}) {
  const received = totals.received_days > 0;

  return (
    <section aria-labelledby={id} className="rounded border border-border p-4">
      <h3 id={id} className="text-balance text-sm font-semibold">{label}</h3>
      <p className="mt-1 text-pretty text-xs tabular-nums text-muted">
        <time dateTime={start}>{start}</time>
        {start !== end && <> to <time dateTime={end}>{end}</time></>}
      </p>
      <dl className="mt-3 space-y-2 tabular-nums">
        <div>
          <dt className="text-xs text-muted">Estimated value at API prices</dt>
          <dd className="text-2xl font-semibold [overflow-wrap:anywhere]">
            {received ? money(totals.estimated_value_usd) : "Unknown"}
          </dd>
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <div>
            <dt className="text-xs text-muted">Active days</dt>
            <dd>{received ? activeDays : "Unknown"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Output tokens</dt>
            <dd>{received ? formatTokens(totals.output_tokens) : "Unknown"}</dd>
          </div>
        </div>
      </dl>
      <p className="mt-3 text-sm tabular-nums text-muted">
        <span>{totals.received_days} of {expectedDays} days received</span>
        {!received && <span className="block">No usage received</span>}
      </p>
    </section>
  );
}

function recordedValue(value: number | null, received: boolean): string {
  if (value !== null) return money(value);
  return received ? "Unrecorded" : "No data";
}

function Breakdown({
  kind,
  entries,
  showCurrent,
  showPrevious,
  currentUnattributed,
  previousUnattributed,
}: {
  kind: "Tool" | "Model";
  entries: BreakdownEntry[];
  showCurrent: boolean;
  showPrevious: boolean;
  currentUnattributed: number;
  previousUnattributed: number;
}) {
  const labels = kind === "Tool" ? toolLabels(entries.map(({ name }) => name)) : null;
  const hasUnattributed = currentUnattributed > 0 || previousUnattributed > 0;
  const headingId = `weekly-review-${kind.toLowerCase()}s`;

  return (
    <section aria-labelledby={headingId} className="min-w-0">
      <h4 id={headingId} className="text-balance text-sm font-semibold">{kind}s</h4>
      {entries.length === 0 && !hasUnattributed ? (
        <p className="mt-2 text-pretty text-sm text-muted">No breakdown received.</p>
      ) : (
        <table aria-labelledby={headingId} className="mt-2 w-full table-fixed text-left text-sm">
          <thead className="border-b border-border text-xs text-muted">
            <tr>
              <th scope="col" className="w-2/5 py-2 pr-2 font-medium">{kind}</th>
              <th scope="col" className="py-2 pr-2 text-right font-medium">This week</th>
              <th scope="col" className="py-2 text-right font-medium">Last week</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border tabular-nums [overflow-wrap:anywhere]">
            {entries.map(({ name, current_estimated_value_usd: current, previous_estimated_value_usd: previous }) => (
              <tr key={name}>
                <th scope="row" className="py-2 pr-2 align-top font-medium">
                  {labels?.get(name) ?? name}
                </th>
                <td className="py-2 pr-2 text-right align-top">
                  <span>{recordedValue(current, showCurrent)}</span>
                  {current !== null && previous !== null && (
                    <span className="block text-xs font-normal text-muted">{moneyChange(current, previous)} change</span>
                  )}
                </td>
                <td className="py-2 text-right align-top">{recordedValue(previous, showPrevious)}</td>
              </tr>
            ))}
            {hasUnattributed && (
              <tr>
                <th scope="row" className="py-2 pr-2 align-top font-medium">Unattributed</th>
                <td className="py-2 pr-2 text-right align-top">{recordedValue(showCurrent ? currentUnattributed : null, showCurrent)}</td>
                <td className="py-2 text-right align-top">{recordedValue(showPrevious ? previousUnattributed : null, showPrevious)}</td>
              </tr>
            )}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function WeeklyReview({ review }: { review: PersonalWeeklyReview | null }) {
  const comparison = review?.comparison;
  if (!review || !comparison) {
    return <p role="alert" className="mt-3 text-pretty text-sm text-muted">Unable to load the weekly review. Refresh to try again.</p>;
  }

  const { current, previous } = review;
  const expectedDays = comparison.expected_days;
  const hasCurrent = current.received_days > 0;
  const hasPrevious = previous.received_days > 0;
  const hasGaps = current.received_days < expectedDays || previous.received_days < expectedDays;
  const lastReceived = comparison.last_received_at;
  const latestDate = comparison.latest_usage_date;

  return (
    <div className="mt-2 space-y-5">
      <p className="text-pretty text-sm text-muted">
        Your personal week starts Monday in UTC. Today’s usage is partial. Actual charges are unknown.
      </p>

      <div className="grid gap-3 @lg:grid-cols-2">
        <ReviewPeriod id="weekly-review-this-week" label="This week" start={review.start} end={review.end}
          totals={current} activeDays={comparison.current_active_days} expectedDays={expectedDays} />
        <ReviewPeriod id="weekly-review-last-week" label="Same weekdays last week" start={review.previous_start} end={review.previous_end}
          totals={previous} activeDays={comparison.previous_active_days} expectedDays={expectedDays} />
      </div>

      {hasCurrent && hasPrevious ? (
        <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <dt className="text-muted">Change in estimated value</dt>
            <dd className="font-semibold tabular-nums">{moneyChange(current.estimated_value_usd, previous.estimated_value_usd)}</dd>
          </div>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <dt className="text-muted">Change in active days</dt>
            <dd className="font-semibold tabular-nums">{signedNumber.format(comparison.current_active_days - comparison.previous_active_days)}</dd>
          </div>
        </dl>
      ) : (
        <p className="text-pretty text-sm text-muted">A comparison needs usage from both periods.</p>
      )}

      <section aria-labelledby="weekly-review-sync" className="space-y-2 border-y border-border py-4">
        <h3 id="weekly-review-sync" className="text-balance text-sm font-semibold">Sync coverage</h3>
        <dl className="grid gap-2 text-sm @lg:grid-cols-2">
          <div>
            <dt className="text-xs text-muted">Last personal usage received</dt>
            <dd className="tabular-nums">
              {lastReceived ? <time dateTime={lastReceived}>{receiptFormat.format(new Date(lastReceived))} UTC</time> : "Unknown"}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Latest recorded usage date</dt>
            <dd className="tabular-nums">{latestDate ? <time dateTime={latestDate}>{latestDate}</time> : "Unknown"}</dd>
          </div>
        </dl>
        {!lastReceived && latestDate && <p className="text-pretty text-sm text-muted">Some syncs have no recorded receipt time.</p>}
        {hasGaps && (
          <>
            <p className="text-pretty text-sm text-muted">
              Days without a submission are unknown. A submitted day can record zero usage.
              {hasCurrent && hasPrevious && " This comparison uses the days received, so changes may reflect sync gaps."}
            </p>
            <Link href="/cli" className="inline-block rounded-sm text-sm font-medium text-accent underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-accent">
              CLI setup guide
            </Link>
          </>
        )}
      </section>

      <section aria-labelledby="weekly-review-breakdown" className="space-y-2">
        <h3 id="weekly-review-breakdown" className="text-balance text-sm font-semibold">Estimated value by tool and model</h3>
        <p className="text-pretty text-sm text-muted">Unrecorded entries have no breakdown for that period. Unattributed value has no recorded tool or model.</p>
        <div className="grid gap-4 @3xl:grid-cols-2">
          <Breakdown kind="Tool" entries={comparison.tools} showCurrent={hasCurrent} showPrevious={hasPrevious}
            currentUnattributed={review.tool_unattributed_usd} previousUnattributed={comparison.previous_tool_unattributed_usd} />
          <Breakdown kind="Model" entries={comparison.models} showCurrent={hasCurrent} showPrevious={hasPrevious}
            currentUnattributed={review.model_unattributed_usd} previousUnattributed={comparison.previous_model_unattributed_usd} />
        </div>
      </section>
    </div>
  );
}
