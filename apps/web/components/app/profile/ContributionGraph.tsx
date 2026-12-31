"use client";

import { memo, useState, useCallback, useMemo } from "react";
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

const DATE_LABEL_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "long",
  day: "numeric",
  year: "numeric",
});

function formatDateLabel(d: Date): string {
  return DATE_LABEL_FORMATTER.format(d);
}

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const KEY_OFFSETS: Record<string, number> = {
  ArrowLeft: -7,
  ArrowRight: 7,
  ArrowUp: -1,
  ArrowDown: 1,
};
const RECT_BASE_CLASS = "focus-visible:outline-2 focus-visible:outline-accent";
const RECT_INTERACTIVE_CLASS = "focus-visible:outline-2 focus-visible:outline-accent cursor-pointer";

interface PreparedCell {
  key: string;
  x: number;
  y: number;
  dateLabel: string;
  cost: number;
  formattedCost: string;
  hasPost: boolean;
  isFuture: boolean;
  fill: string;
  ariaLabel: string;
}

interface MonthLabel {
  label: string;
  x: number;
}

function getCellFromTarget(
  target: EventTarget | null,
  cells: PreparedCell[],
): { index: number; cell: PreparedCell; el: SVGRectElement } | null {
  if (!(target instanceof Element)) return null;
  const raw = target.getAttribute("data-index");
  if (raw === null) return null;
  const index = Number(raw);
  const cell = cells[index];
  if (!cell) return null;
  return { index, cell, el: target as SVGRectElement };
}

interface ContributionGridProps {
  cells: PreparedCell[];
  monthLabels: MonthLabel[];
  svgWidth: number;
  svgHeight: number;
  year: number;
  today: string;
  onCellClick?: (date: string) => void;
  onInspect: (rectEl: Element, cell: PreparedCell) => void;
  onDismiss: () => void;
}

const ContributionGrid = memo(function ContributionGrid({
  cells,
  monthLabels,
  svgWidth,
  svgHeight,
  year,
  today,
  onCellClick,
  onInspect,
  onDismiss,
}: ContributionGridProps) {
  const [activeDate, setActiveDate] = useState(today);

  const handleMouseOver = useCallback(
    (e: React.MouseEvent<SVGSVGElement>) => {
      const hit = getCellFromTarget(e.target, cells);
      if (hit) {
        onInspect(hit.el, hit.cell);
      } else {
        onDismiss();
      }
    },
    [cells, onInspect, onDismiss],
  );

  const handleFocus = useCallback(
    (e: React.FocusEvent<SVGSVGElement>) => {
      const hit = getCellFromTarget(e.target, cells);
      if (hit) {
        setActiveDate(hit.cell.key);
        onInspect(hit.el, hit.cell);
      }
    },
    [cells, onInspect],
  );

  const handleClick = useCallback(
    (e: React.MouseEvent<SVGSVGElement>) => {
      const hit = getCellFromTarget(e.target, cells);
      if (!hit) return;
      hit.el.focus();
      onInspect(hit.el, hit.cell);
      if (onCellClick && hit.cell.hasPost) {
        onCellClick(hit.cell.key);
      }
    },
    [cells, onInspect, onCellClick],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<SVGSVGElement>) => {
      const hit = getCellFromTarget(e.target, cells);
      if (!hit) return;
      const offset = KEY_OFFSETS[e.key];
      if (offset) {
        e.preventDefault();
        const days = e.currentTarget.querySelectorAll("rect");
        (days[hit.index + offset] as SVGRectElement | undefined)?.focus();
      } else if (e.key === "Escape") {
        onDismiss();
      } else if (onCellClick && hit.cell.hasPost && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        onCellClick(hit.cell.key);
      }
    },
    [cells, onDismiss, onCellClick],
  );

  return (
    <svg
      viewBox={`0 0 ${svgWidth} ${svgHeight}`}
      className="block w-full"
      style={{ height: "auto" }}
      role="group"
      aria-label={`Contribution graph for ${year}`}
      onMouseOver={handleMouseOver}
      onMouseLeave={onDismiss}
      onFocus={handleFocus}
      onBlur={onDismiss}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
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
        const isInteractive = Boolean(onCellClick && cell.hasPost);

        return (
          <rect
            key={cell.key}
            data-index={index}
            x={cell.x}
            y={cell.y}
            width={CELL_SIZE}
            height={CELL_SIZE}
            rx={2}
            fill={cell.fill}
            stroke={cell.hasPost ? "var(--app-muted)" : "none"}
            strokeWidth={cell.hasPost ? 1 : 0}
            className={isInteractive ? RECT_INTERACTIVE_CLASS : RECT_BASE_CLASS}
            tabIndex={cell.key === activeDate ? 0 : -1}
            role={isInteractive ? "button" : "img"}
            aria-label={cell.ariaLabel}
          />
        );
      })}
    </svg>
  );
});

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
    formattedCost: string;
  } | null>(null);

  const grid = useMemo(() => {
    // Build lookup map from array
    const lookup = new Map<string, ContributionDay>();
    for (const entry of data) {
      lookup.set(entry.date, entry);
    }

    // Build grid for the current year: Jan 1 – Dec 31
    const year = Number(today.slice(0, 4));
    const jan1 = new Date(year, 0, 1);
    const dec31 = new Date(year, 11, 31);

    // Grid starts on the Sunday of the week containing Jan 1
    const gridStart = new Date(jan1);
    gridStart.setDate(jan1.getDate() - jan1.getDay());

    // Calculate total weeks needed to cover through Dec 31
    const totalDays = Math.ceil((dec31.getTime() - gridStart.getTime()) / (24 * 60 * 60 * 1000)) + 1;
    const numWeeks = Math.ceil(totalDays / 7);

    const cells: PreparedCell[] = [];
    const monthLabels: MonthLabel[] = [];
    let lastMonth = -1;

    const cursor = new Date(gridStart);
    for (let i = 0; i < numWeeks * 7; i++) {
      const weekIndex = Math.floor(i / 7);
      const dayIndex = i % 7;
      const inYear = cursor >= jan1 && cursor <= dec31;

      if (inYear) {
        const key = formatDateKey(cursor);
        const entry = lookup.get(key);
        const cost = entry?.cost_usd ?? 0;
        const formattedCost = formatCurrency(cost);
        const hasPost = entry?.has_post ?? false;
        const isFuture = key > today;
        const dateLabel = formatDateLabel(cursor);

        cells.push({
          key,
          x: weekIndex * STEP,
          y: dayIndex * STEP + MONTH_LABEL_HEIGHT,
          dateLabel,
          cost,
          formattedCost,
          hasPost,
          isFuture,
          fill: isFuture ? "var(--app-subtle)" : getCellColor(cost),
          ariaLabel: `${dateLabel} — $${formattedCost}`,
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

    return {
      cells,
      monthLabels,
      svgWidth: numWeeks * STEP,
      svgHeight: DAYS * STEP + MONTH_LABEL_HEIGHT,
      year,
    };
  }, [data, today]);

  const inspectCell = useCallback((rectEl: Element, cell: PreparedCell) => {
    const rect = rectEl.getBoundingClientRect();
    setTooltip({
      x: rect.left + rect.width / 2,
      y: rect.top,
      date: cell.dateLabel,
      formattedCost: cell.formattedCost,
    });
  }, []);

  const dismissTooltip = useCallback(() => setTooltip(null), []);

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
      <ContributionGrid
        cells={grid.cells}
        monthLabels={grid.monthLabels}
        svgWidth={grid.svgWidth}
        svgHeight={grid.svgHeight}
        year={grid.year}
        today={today}
        onCellClick={onCellClick}
        onInspect={inspectCell}
        onDismiss={dismissTooltip}
      />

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
            ${tooltip.formattedCost}
          </p>
        </div>
      )}
    </div>
  );
}
