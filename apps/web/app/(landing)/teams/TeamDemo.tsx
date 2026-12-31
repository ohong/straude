"use client";

import { useState } from "react";
import { WeeklyUsage } from "./WeeklyUsage";
import { TeamActivity, useTeamActivity } from "./TeamActivity";
import { SeatCheck } from "./SeatCheck";
import { WeeklyRecap } from "./WeeklyRecap";
import { all, same, weeks, type Week } from "./demo-report";

export function TeamDemo() {
  const [view, setView] = useState<Week | "returning">("current");
  const week = view === "returning" ? "current" : view;
  const sample = view === "returning" ? same : all;
  const { report } = sample;
  const activity = useTeamActivity(week);

  return (
    <section id="sample-report" aria-labelledby="sample-heading" className="border-b border-muted/20 bg-subtle">
      <div className="mx-auto max-w-6xl px-4 pt-4 pb-8 sm:px-8 sm:pt-6">
        <div className="mb-3 grid grid-cols-[1fr_auto] items-center gap-2 sm:mb-5 sm:gap-4 md:grid-cols-[1fr_auto_auto]">
          <div className="flex items-center gap-3">
            <svg aria-hidden="true" viewBox="0 0 40 40" className="hidden size-10 rounded-lg bg-foreground text-background min-[375px]:block">
              <path fill="currentColor" d="M7 26h11V10L7 26Zm14-20v20h12L21 6ZM7 29h26l-3 4H10Z" />
            </svg>
            <div>
              <h2 id="sample-heading" className="font-semibold tracking-tight sm:text-xl">{report.workspace.name}</h2>
              <p className="text-xs text-muted">Demo team · Dec 2026 UTC</p>
            </div>
          </div>
          <div role="group" aria-label="Week in December 2026, UTC"
            className="col-span-2 row-start-2 flex rounded-md border border-muted/25 bg-background p-1 md:col-span-1 md:row-start-auto">
            {(["previous", "current"] as const).map(option => (
              <button type="button" key={option} aria-pressed={option === week} onClick={() => { if (week !== option) setView(option); }}
                className="flex-1 whitespace-nowrap rounded-(--radius-control) px-3 py-1.5 text-sm font-medium tabular-nums transition-colors hover:bg-subtle focus-visible:outline-accent aria-pressed:bg-foreground aria-pressed:text-background">
                {weeks[option]}
              </button>
            ))}
          </div>
          <WeeklyRecap week={week} report={report} activity={activity} />
        </div>
        <div className="grid items-start gap-3 sm:gap-5 min-[900px]:grid-cols-[1.35fr_1fr] min-[900px]:items-stretch">
          <WeeklyUsage week={week} sample={sample} onToggle={() => setView(view === "current" ? "returning" : "current")} />
          <TeamActivity activity={activity} />
        </div>
        <p className="mt-3 text-center text-xs leading-relaxed text-muted">
          Demo only. Tips, kudos, challenges and streaks stay in this tab. Real workspaces show shared totals, the roster and sync status.
        </p>
        <SeatCheck seats={report.coverage.active_members} contributors={report.contributors[week]} />
      </div>
    </section>
  );
}
