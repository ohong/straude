"use client";

import { useState, useCallback } from "react";
import { cn } from "@/lib/utils/cn";
import { formatCurrency, getCellColor } from "@/lib/utils/format";
import { formatDateKey } from "@/lib/utils/dates";
import { getHeatmapLegend } from "@/lib/share-assets/heatmap";
import type { ContributionDay } from "@/types";

const LEGEND = getHeatmapLegend();

const CELL_SIZE = 12;
const GAP = 3;
const STEP = CELL_SIZE + GAP;
const DAYS = 7;
const MONTH_LABEL_HEIGHT = 16;

function formatDateLabel(d: Date): string {
  return d.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

interface ContributionGraphProps {
  data: ContributionDay[];
  today: string;
  onCellClick?: (date: string) => void;
  className?: string;
}

export function ContributionGraph({ data, today, onCellClick, className }: ContributionGraphProps) {
  const [tooltip, setTooltip] = useState<{
    x: number;
    y: number;
    date: string;
    cost: number;
  } | null>(null);

  // Build lookup map from array
  const lookup = new Map<string, ContributionDay>();
  for (const entry of data) {
    lookup.set(entry.date, entry);
  }

  // Build grid for the current year: Jan 1 – Dec 31
  const year = Number(today.slice(0, 4));
  const [activeDate, setActiveDate] = useState(today);
  const jan1 = new Date(year, 0, 1);
  const dec31 = new Date(year, 11, 31);

  // Grid starts on the Sunday of the week containing Jan 1
  const gridStart = new Date(jan1);
  gridStart.setDate(jan1.getDate() - jan1.getDay());

  // Calculate total weeks needed to cover through Dec 31
  const totalDays = Math.ceil((dec31.getTime() - gridStart.getTime()) / (24 * 60 * 60 * 1000)) + 1;
  const numWeeks = Math.ceil(totalDays / 7);

  type CellData = { date: Date; key: string; weekIndex: number; dayIndex: number; inYear: boolean };
  const cells: CellData[] = [];
  const monthLabels: { label: string; x: number }[] = [];
  let lastMonth = -1;

  const cursor = new Date(gridStart);
  for (let i = 0; i < numWeeks * 7; i++) {
    const weekIndex = Math.floor(i / 7);
    const dayIndex = i % 7;
    const inYear = cursor >= jan1 && cursor <= dec31;

    if (inYear) {
      cells.push({
        date: new Date(cursor),
        key: formatDateKey(cursor),
        weekIndex,
        dayIndex,
        inYear,
      });

      // Track month labels (first occurrence in year)
      const month = cursor.getMonth();
      if (month !== lastMonth) {
        monthLabels.push({
          label: SHORT_MONTHS[month]!,
          x: weekIndex * STEP,
        });
        lastMonth = month;
      }
    }

    cursor.setDate(cursor.getDate() + 1);
  }

  const svgWidth = numWeeks * STEP;
  const svgHeight = DAYS * STEP + MONTH_LABEL_HEIGHT;

  const inspectDay = useCallback(
    (e: React.SyntheticEvent<SVGRectElement>, dateLabel: string, cost: number) => {
      const rect = e.currentTarget.getBoundingClientRect();
      setTooltip({
        x: rect.left + rect.width / 2,
        y: rect.top,
        date: dateLabel,
        cost,
      });
    },
    [],
  );

  const handleMouseLeave = useCallback(() => setTooltip(null), []);

  return (
    <div className={cn("relative", className)}>
      <div className="mb-2 flex items-center justify-end gap-1.5 text-[10px] text-muted">
        <span>Less</span>
        {LEGEND.map((l) => (
          <span
            key={l.label}
            className="inline-block h-[10px] w-[10px] rounded-[2px]"
            style={{ backgroundColor: l.color }}
            title={l.label}
          />
        ))}
        <span>More</span>
      </div>
      <svg
        viewBox={`0 0 ${svgWidth} ${svgHeight}`}
        className="block w-full"
        style={{ height: "auto" }}
        role="group"
        aria-label={`Contribution graph for ${year}`}
      >
        {/* Month labels */}
        {monthLabels.map((m, i) => (
          <text
            key={`${m.label}-${i}`}
            x={m.x}
            y={11}
            className="fill-muted"
            fontSize={10}
          >
            {m.label}
          </text>
        ))}

        {/* Cells */}
        {cells.map((cell, index) => {
          const entry = lookup.get(cell.key);
          const cost = entry?.cost_usd ?? 0;
          const hasPost = entry?.has_post ?? false;
          const isFuture = cell.key > today;

          const isInteractive = onCellClick && hasPost;
          const dateLabel = formatDateLabel(cell.date);

          return (
            <rect
              key={cell.key}
              x={cell.weekIndex * STEP}
              y={cell.dayIndex * STEP + MONTH_LABEL_HEIGHT}
              width={CELL_SIZE}
              height={CELL_SIZE}
              rx={2}
              fill={isFuture ? "var(--app-subtle)" : getCellColor(cost)}
              stroke={hasPost ? "var(--app-muted)" : "none"}
              strokeWidth={hasPost ? 1 : 0}
              className={cn("focus-visible:outline-2 focus-visible:outline-accent", isInteractive && "cursor-pointer")}
              tabIndex={cell.key === activeDate ? 0 : -1}
              role={isInteractive ? "button" : "img"}
              aria-label={`${dateLabel} — $${formatCurrency(cost)}`}
              onMouseEnter={(e) => inspectDay(e, dateLabel, cost)}
              onMouseLeave={handleMouseLeave}
              onFocus={(e) => {
                setActiveDate(cell.key);
                inspectDay(e, dateLabel, cost);
              }}
              onBlur={handleMouseLeave}
              onClick={(e) => {
                e.currentTarget.focus();
                inspectDay(e, dateLabel, cost);
                if (isInteractive) onCellClick(cell.key);
              }}
              onKeyDown={(e) => {
                const offsets: Record<string, number> = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 };
                const offset = offsets[e.key];
                if (offset) {
                  e.preventDefault();
                  const days = e.currentTarget.ownerSVGElement?.querySelectorAll("rect");
                  days?.[index + offset]?.focus();
                } else if (e.key === "Escape") {
                  setTooltip(null);
                } else if (isInteractive && (e.key === "Enter" || e.key === " ")) {
                  e.preventDefault();
                  onCellClick(cell.key);
                }
              }}
            />
          );
        })}
      </svg>

      {tooltip && (
        <div
          className="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-full rounded-[4px] bg-foreground px-3 py-2 text-sm text-background shadow-lg"
          style={{
            left: `clamp(6rem, ${tooltip.x}px, 100vw - 6rem)`,
            top: tooltip.y - 8,
          }}
        >
          <p className="font-normal leading-snug">{tooltip.date}</p>
          <p className="font-mono tabular-nums">
            ${formatCurrency(tooltip.cost)}
          </p>
        </div>
      )}
    </div>
  );
}
