import { useState } from "react";
import { workspaceReportCsv } from "@/lib/workspace-report";
import { Icon } from "./Icon";
import { all, weeks, type Sample, type Week } from "./demo-report";

function UsageChart({ sample, week }: { sample: Sample; week: Week }) {
  const [selected, setSelected] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const index = hover ?? selected;
  const day = index === null ? null : sample[week][index];
  const total = (tool: "claude" | "codex") => sample.report.tools.find(entry => entry.tool === tool)![week].estimated_value_usd;
  return (
    <figure aria-label="Estimated value at API prices by day">
      <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:text-sm">
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-xs bg-accent" />
          Claude Code <b className="font-mono font-medium tabular-nums">${day?.claude ?? total("claude")}</b>
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-xs bg-foreground" />
          Codex <b className="font-mono font-medium tabular-nums">${day?.codex ?? total("codex")}</b>
        </span>
        <span className="ml-auto font-mono text-xs text-muted">{day?.day ?? "Week"}</span>
      </figcaption>
      <div className="relative mt-5 mb-7 ml-9 h-32 font-mono text-xs text-muted">
        {[60, 40, 20, 0].map(tick => (
          <div key={tick} aria-hidden="true" style={{ bottom: `${tick / 60 * 100}%` }}
            className="absolute w-full border-b border-dashed border-muted/20">
            <span className="absolute right-full mr-3 -translate-y-1/2">${tick}</span>
          </div>
        ))}
        <div className="absolute inset-0 flex" onPointerLeave={() => setHover(null)}>
          {sample[week].map(({ day, claude, codex }, i) => (
            <button type="button" key={day}
              aria-label={`${day} · $${claude + codex} total, Claude Code $${claude}, Codex $${codex}`}
              aria-pressed={selected === i}
              onPointerEnter={event => { if (event.pointerType === "mouse") setHover(i); }}
              onClick={() => setSelected(i === selected ? null : i)}
              className={`relative flex flex-1 flex-col items-center justify-end rounded-sm focus-visible:outline-accent ${index === i ? "bg-muted/10" : ""}`}>
              <span className="w-1/2 max-w-10 rounded-t-xs bg-foreground transition-[height] duration-(--duration-panel)" style={{ height: `${codex / 60 * 100}%` }} />
              <span className="w-1/2 max-w-10 bg-accent transition-[height] duration-(--duration-panel)" style={{ height: `${claude / 60 * 100}%` }} />
              <span className="absolute top-full mt-2">{day}</span>
            </button>
          ))}
        </div>
      </div>
    </figure>
  );
}

export function WeeklyUsage({ week, sample, onToggle }: {
  week: Week; sample: Sample; onToggle: () => void;
}) {
  const [showDetails, setShowDetails] = useState(false);
  const includeNew = sample.report.contributors.new > 0;
  const { report } = sample;
  const { contributors, coverage, same_contributors: returning } = report;
  const added = all.report.contributors.new;
  const newValue = all.report.delta_estimated_value_usd - returning.delta_estimated_value_usd;
  const current = week === "current";
  return (
    <section aria-labelledby="usage-heading" className="flex flex-col gap-3 rounded-xl border border-muted/20 bg-background p-4 sm:gap-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="usage-heading" className="font-semibold tracking-tight sm:text-lg"><span className="sm:hidden">Usage</span><span className="hidden sm:inline">Weekly usage</span></h3>
        {current ? (
          <button type="button" role="switch" aria-label={`Include ${added} new contributors`} aria-checked={includeNew} onClick={onToggle}
            className="flex min-h-8 items-center gap-2 rounded-sm text-sm font-medium focus-visible:outline-accent">
            <span className={`flex h-5 w-8 items-center rounded-full p-0.5 transition-colors ${includeNew ? "bg-accent" : "bg-muted"}`}>
              <span className={`size-4 rounded-full bg-landing-text transition-transform ${includeNew ? "translate-x-3" : ""}`} />
            </span>
            <span><span className="hidden min-[380px]:inline">Include </span>{added} new contributors</span>
          </button>
        ) : (
          <button type="button" onClick={onToggle} className="flex min-h-8 items-center gap-2 text-sm font-medium hover:underline focus-visible:outline-accent">
            <span>Add {added} contributors<span className="hidden sm:inline"> next week</span></span> <Icon name="arrow" />
          </button>
        )}
      </div>
      <div aria-live="polite" aria-atomic="true">
        <dl className="grid grid-cols-2 gap-3">
          <div>
            <dt className="text-sm text-muted first-letter:uppercase"><span className="hidden min-[360px]:inline">Members </span>reporting</dt>
            <dd className="mt-1 flex items-baseline gap-1 font-mono text-3xl font-semibold tabular-nums sm:text-4xl">
              {contributors[week]}<span className="text-xl font-normal text-muted">/{coverage.active_members}</span>
            </dd>
          </div>
          <div>
            <dt className="text-sm text-muted">Est. <span className="sm:hidden">API value</span><span className="hidden sm:inline">value at API prices</span></dt>
            <dd className="mt-1 flex flex-wrap items-baseline gap-2 font-mono text-3xl font-semibold tabular-nums sm:text-4xl">
              ${report[week].estimated_value_usd}
              {current && <span className="text-sm font-medium">+${report.delta_estimated_value_usd}<span className="hidden xl:inline"> vs last week</span></span>}
            </dd>
          </div>
        </dl>
        <p className="mt-3 text-sm leading-relaxed">
          {!current ? (
            <>{contributors.previous} people shared data in week one. Usage for the other {coverage.active_members - contributors.previous} is unknown.</>
          ) : includeNew ? (
            <>{added} new contributors added <strong>${newValue}</strong>. The original {contributors.common} used <strong>${returning.delta_estimated_value_usd} more</strong>.</>
          ) : (
            <>For the same {contributors.common} people, usage rose from <strong>${returning.previous.estimated_value_usd}</strong> to <strong>${returning.current.estimated_value_usd}</strong>.</>
          )}
        </p>
      </div>
      <button type="button" className="flex min-h-8 items-center justify-between text-sm font-medium sm:hidden"
        aria-expanded={showDetails} aria-controls="daily-details" onClick={() => setShowDetails(value => !value)}>
        Daily chart &amp; CSV <Icon name="plus" className={`size-4 transition-transform ${showDetails ? "rotate-45" : ""}`} />
      </button>
      <div id="daily-details" className={`${showDetails ? "flex" : "hidden"} flex-1 flex-col gap-5 sm:flex`}>
        <UsageChart key={week} sample={sample} week={week} />
        <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-muted/20 pt-4 text-sm">
          <details className="contents">
            <summary className="cursor-pointer text-muted underline underline-offset-4 focus-visible:outline-accent">
              {coverage[week].received_source_days} of {coverage[week].expected_source_days} source days received
            </summary>
            <p className="w-full leading-relaxed text-muted">
              {weeks[week]}, 2026 (UTC). One source day is missing, so its usage is unknown. Anyone with a received day counts as a contributor, even if usage was zero. The report estimates usage at API prices and can omit unpriced models. Actual bills and time saved are unknown.
            </p>
          </details>
          <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(workspaceReportCsv(report))}`}
            download={`straude-sample-${report.period.previous_start}-to-${report.period.through}-${contributors.current}-contributors.csv`}
            className="flex items-center gap-2 font-medium hover:underline focus-visible:outline-accent">
            <Icon name="download" /> Sample CSV · both weeks
          </a>
        </div>
      </div>
    </section>
  );
}
