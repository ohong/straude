"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { fromMicrodollars, toMicrodollars, type UsageDayTotals, type UsageMetric } from "@/lib/usage-view";
import { toolLabel } from "./usage-tools";

const VIEW_WIDTH = 960;
const VIEW_HEIGHT = 260;
const TICK_COUNT = 4;
const PLOT_TOP = 8;

const dayFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

export function formatUsageDay(date: string): string {
  return dayFormat.format(new Date(`${date}T00:00:00Z`));
}

interface Point {
  x: number;
  y: number;
}

interface CurveSegment {
  from: Point;
  c1: Point;
  c2: Point;
  to: Point;
}

function monotoneTangents(points: readonly Point[]): readonly number[] {
  const count = points.length;
  if (count < 2) return [0];

  const slopes: number[] = [];
  for (let index = 0; index < count - 1; index += 1) {
    const dx = (points[index + 1]?.x ?? 0) - (points[index]?.x ?? 0);
    const dy = (points[index + 1]?.y ?? 0) - (points[index]?.y ?? 0);
    slopes.push(dx === 0 ? 0 : dy / dx);
  }

  const tangents: number[] = Array.from({ length: count }, () => 0);
  tangents[0] = slopes[0] ?? 0;
  tangents[count - 1] = slopes[count - 2] ?? 0;
  for (let index = 1; index < count - 1; index += 1) {
    const previous = slopes[index - 1] ?? 0;
    const next = slopes[index] ?? 0;
    tangents[index] = previous * next <= 0 ? 0 : (previous + next) / 2;
  }

  for (let index = 0; index < count - 1; index += 1) {
    const slope = slopes[index] ?? 0;
    if (slope === 0) {
      tangents[index] = 0;
      tangents[index + 1] = 0;
      continue;
    }
    const a = (tangents[index] ?? 0) / slope;
    const b = (tangents[index + 1] ?? 0) / slope;
    const magnitude = a * a + b * b;
    if (magnitude > 9) {
      const scale = 3 / Math.sqrt(magnitude);
      tangents[index] = scale * a * slope;
      tangents[index + 1] = scale * b * slope;
    }
  }

  return tangents;
}

function smoothCurve(points: readonly Point[]): readonly CurveSegment[] {
  if (points.length < 2) return [];
  const tangents = monotoneTangents(points);
  const segments: CurveSegment[] = [];

  for (let index = 0; index < points.length - 1; index += 1) {
    const from = points[index];
    const to = points[index + 1];
    if (from === undefined || to === undefined) continue;
    const dx = to.x - from.x;
    segments.push({
      from,
      c1: { x: from.x + dx / 3, y: from.y + ((tangents[index] ?? 0) * dx) / 3 },
      c2: { x: to.x - dx / 3, y: to.y - ((tangents[index + 1] ?? 0) * dx) / 3 },
      to,
    });
  }
  return segments;
}

function curvePath(segments: readonly CurveSegment[]): string {
  const first = segments[0];
  if (first === undefined) return "";
  let path = `M${first.from.x.toFixed(2)},${first.from.y.toFixed(2)}`;
  for (const segment of segments) {
    path += ` C${segment.c1.x.toFixed(2)},${segment.c1.y.toFixed(2)} ${segment.c2.x.toFixed(2)},${segment.c2.y.toFixed(2)} ${segment.to.x.toFixed(2)},${segment.to.y.toFixed(2)}`;
  }
  return path;
}

function areaPath(line: string) {
  return line === "" ? "" : `${line} L${VIEW_WIDTH},${VIEW_HEIGHT} L0,${VIEW_HEIGHT} Z`;
}

function niceScale(peak: number, count: number): { max: number; ticks: readonly number[] } {
  if (peak <= 0) return { max: 0, ticks: [0] };

  const rawStep = peak / count;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const normalized = rawStep / magnitude;
  const step = (normalized > 5 ? 10 : normalized > 2 ? 5 : normalized > 1 ? 2 : 1) * magnitude;

  const max = Math.ceil(peak / step) * step;
  const ticks: number[] = [];
  for (let value = 0; value <= max + step * 1e-6; value += step) ticks.push(value);
  return { max, ticks };
}

function valueToY(value: number, max: number) {
  return max === 0 ? VIEW_HEIGHT : VIEW_HEIGHT - (value / max) * (VIEW_HEIGHT - PLOT_TOP);
}

interface ChartColumn {
  date: string;
  values: ReadonlyMap<string, number>;
  total: number;
}

interface ChartSeries {
  tool: string;
  total: number;
  points: readonly Point[];
  line: string;
  area: string;
}

export function UsageChart({
  days,
  tools,
  colors,
  labels,
  metric,
  formatValue,
}: {
  days: readonly UsageDayTotals[];
  tools: readonly string[];
  colors: ReadonlyMap<string, string>;
  labels: ReadonlyMap<string, string>;
  metric: UsageMetric;
  formatValue: (value: number) => string;
}) {
  const periods = days.map((day) => day.date);
  const byDate = new Map(days.map((day) => [day.date, day]));
  const valueFor = (day: UsageDayTotals | undefined, tool: string) => {
    const entry = day?.byTool.get(tool);
    if (!entry) return 0;
    return metric === "cost" ? entry.cost : entry.totalTokens;
  };

  // Layered series each start at zero; summing peaks would waste plot height.
  const peak = tools.reduce(
    (max, tool) =>
      days.reduce((inner, day) => Math.max(inner, valueFor(day, tool)), max),
    0,
  );
  const scale = niceScale(peak, TICK_COUNT);
  const stepX = periods.length < 2 ? 0 : VIEW_WIDTH / (periods.length - 1);
  const pointX = (index: number) =>
    periods.length < 2 ? VIEW_WIDTH / 2 : index * stepX;

  const columns: ChartColumn[] = periods.map((date) => {
    const day = byDate.get(date);
    const values = new Map<string, number>();
    let total = 0;
    for (const tool of tools) {
      const value = valueFor(day, tool);
      values.set(tool, value);
      total += metric === "cost" ? toMicrodollars(value) : value;
    }
    return { date, values, total: metric === "cost" ? fromMicrodollars(total) : total };
  });

  const series: ChartSeries[] = tools
    .map((tool) => {
      const points = columns.map((column, index) => ({
        x: pointX(index),
        y: valueToY(column.values.get(tool) ?? 0, scale.max),
      }));
      const line = curvePath(smoothCurve(points));
      return {
        tool,
        total: columns.reduce(
          (sum, column) => sum + (column.values.get(tool) ?? 0),
          0,
        ),
        points,
        line,
        area: areaPath(line),
      };
    })
    .sort((a, b) => b.total - a.total);

  const toY = (value: number) => valueToY(value, scale.max);
  const singleDay = periods.length === 1;
  const metricLabel = metric === "cost" ? "cost" : "processed tokens";
  let range = periods.length > 0 ? `, ${formatUsageDay(periods[0]!)}` : "";
  if (periods.length > 1) range += ` to ${formatUsageDay(periods[periods.length - 1]!)}`;

  return (
    <div
      role="group"
      aria-label={`Daily ${metricLabel} by tool${range}`}
      className="flex flex-col gap-1"
    >
      <div className="flex gap-2">
        <div aria-hidden className="relative h-56 w-14 shrink-0">
          {scale.ticks.map((tick) => (
            <span
              key={tick}
              className="absolute right-0 -translate-y-1/2 text-[10px] text-muted tabular-nums"
              style={{ top: `${(toY(tick) / VIEW_HEIGHT) * 100}%` }}
            >
              {tick === 0 ? "0" : formatValue(tick)}
            </span>
          ))}
        </div>

        <UsageChartPlot
          periods={periods}
          columns={columns}
          stepX={stepX}
          tools={tools}
          colors={colors}
          labels={labels}
          formatValue={formatValue}
        >
          {scale.ticks.map((tick) => {
            const y = toY(tick);
            return (
              <line
                key={tick}
                x1={0}
                x2={VIEW_WIDTH}
                y1={y}
                y2={y}
                stroke="currentColor"
                strokeWidth={1}
                className="text-border"
                vectorEffect="non-scaling-stroke"
              />
            );
          })}

          {series.map(({ tool, area }) => (
            <path
              key={tool}
              d={area}
              fill={colors.get(tool) ?? "var(--color-foreground)"}
              fillOpacity={0.12}
            />
          ))}
          {series.map(({ tool, line }) => (
            <path
              key={tool}
              d={line}
              fill="none"
              stroke={colors.get(tool) ?? "var(--color-foreground)"}
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {singleDay
            ? series.map(({ tool, points }) => {
                const point = points[0];
                if (!point) return null;
                return (
                  <circle
                    key={tool}
                    cx={point.x}
                    cy={point.y}
                    r={4}
                    fill={colors.get(tool) ?? "var(--color-foreground)"}
                  />
                );
              })
            : null}
        </UsageChartPlot>
      </div>

      {singleDay ? (
        <div aria-hidden className="pl-16 text-center text-[10px] text-muted uppercase">
          {formatUsageDay(periods[0]!)}
        </div>
      ) : (
        <div
          aria-hidden
          className="flex justify-between pl-16 text-[10px] text-muted uppercase"
        >
          <span>{periods[0] === undefined ? "" : formatUsageDay(periods[0])}</span>
          <span>
            {periods[Math.floor(periods.length / 2)] === undefined
              ? ""
              : formatUsageDay(periods[Math.floor(periods.length / 2)] ?? "")}
          </span>
          <span>
            {periods[periods.length - 1] === undefined
              ? ""
              : formatUsageDay(periods[periods.length - 1] ?? "")}
          </span>
        </div>
      )}
    </div>
  );
}

function UsageChartPlot({
  periods,
  columns,
  stepX,
  tools,
  colors,
  labels,
  formatValue,
  children,
}: {
  periods: readonly string[];
  columns: readonly ChartColumn[];
  stepX: number;
  tools: readonly string[];
  colors: ReadonlyMap<string, string>;
  labels: ReadonlyMap<string, string>;
  formatValue: (value: number) => string;
  children: React.ReactNode;
}) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const plotRef = useRef<HTMLDivElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const hoverPositionRef = useRef<{ x: number; y: number } | null>(null);

  const positionTooltip = useCallback(() => {
    const plot = plotRef.current;
    const tooltip = tooltipRef.current;
    const hoverPosition = hoverPositionRef.current;
    if (plot === null || tooltip === null || hoverPosition === null) return;

    const gap = 12;
    const tooltipWidth = tooltip.offsetWidth;
    const tooltipHeight = tooltip.offsetHeight;
    const plotWidth = plot.clientWidth;
    const plotHeight = plot.clientHeight;
    const preferredLeft =
      hoverPosition.x + gap + tooltipWidth <= plotWidth
        ? hoverPosition.x + gap
        : hoverPosition.x - gap - tooltipWidth;
    const preferredTop =
      hoverPosition.y + gap + tooltipHeight <= plotHeight
        ? hoverPosition.y + gap
        : hoverPosition.y - gap - tooltipHeight;
    const left = Math.min(
      Math.max(0, preferredLeft),
      Math.max(0, plotWidth - tooltipWidth),
    );
    const top = Math.min(
      Math.max(0, preferredTop),
      Math.max(0, plotHeight - tooltipHeight),
    );
    plot.style.setProperty("--usage-tooltip-left", `${left}px`);
    plot.style.setProperty("--usage-tooltip-top", `${top}px`);
  }, []);

  useLayoutEffect(() => {
    if (hoverIndex === null) return;
    positionTooltip();

    const plot = plotRef.current;
    const tooltip = tooltipRef.current;
    if (plot === null || tooltip === null) return;

    const observer = new ResizeObserver(positionTooltip);
    observer.observe(plot);
    observer.observe(tooltip);
    return () => observer.disconnect();
  }, [hoverIndex, positionTooltip]);

  const selectPointerDate = (event: React.PointerEvent<HTMLDivElement>) => {
    const plot = plotRef.current;
    if (plot === null || periods.length === 0) return;
    const bounds = plot.getBoundingClientRect();
    if (bounds.width === 0) return;
    const localX = Math.min(bounds.width, Math.max(0, event.clientX - bounds.left));
    const localY = Math.min(bounds.height, Math.max(0, event.clientY - bounds.top));
    const fraction = localX / bounds.width;
    const index = Math.round(fraction * (periods.length - 1));
    hoverPositionRef.current = { x: localX, y: localY };
    positionTooltip();
    setHoverIndex(Math.min(periods.length - 1, Math.max(0, index)));
  };

  const clearSelection = () => {
    hoverPositionRef.current = null;
    setHoverIndex(null);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const lastIndex = periods.length - 1;
    if (lastIndex < 0) return;
    let index: number;
    switch (event.key) {
      case "ArrowLeft": index = Math.max(0, (hoverIndex ?? lastIndex + 1) - 1); break;
      case "ArrowRight": index = Math.min(lastIndex, (hoverIndex ?? -1) + 1); break;
      case "Home": index = 0; break;
      case "End": index = lastIndex; break;
      case "Escape":
        if (hoverIndex === null) return;
        event.preventDefault();
        event.stopPropagation();
        clearSelection();
        return;
      default: return;
    }

    event.preventDefault();
    const plot = event.currentTarget;
    hoverPositionRef.current = {
      x: plot.clientWidth * (lastIndex === 0 ? 0.5 : index / lastIndex),
      y: plot.clientHeight / 2,
    };
    positionTooltip();
    setHoverIndex(index);
  };

  const hoveredPeriod = hoverIndex === null ? undefined : periods[hoverIndex];
  const hoveredColumn = hoverIndex === null ? undefined : columns[hoverIndex];

  return (
    <div
      ref={plotRef}
      role="group"
      aria-label="Inspect daily values by date; use Left and Right arrow keys"
      tabIndex={0}
      className="relative h-56 flex-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      onKeyDown={handleKeyDown}
      onBlur={clearSelection}
      onPointerMove={(event) => {
        if (event.pointerType !== "touch") selectPointerDate(event);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType !== "touch") clearSelection();
      }}
      onPointerDown={(event) => {
        if (event.pointerType === "touch") selectPointerDate(event);
      }}
      onPointerCancel={clearSelection}
    >
      <svg
        className="h-full w-full"
        viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
        preserveAspectRatio="none"
        aria-hidden
      >
        {children}
        {hoverIndex === null || hoveredPeriod === undefined ? null : (
          <line
            x1={periods.length < 2 ? VIEW_WIDTH / 2 : hoverIndex * stepX}
            x2={periods.length < 2 ? VIEW_WIDTH / 2 : hoverIndex * stepX}
            y1={PLOT_TOP}
            y2={VIEW_HEIGHT}
            stroke="currentColor"
            strokeWidth={1}
            className="text-muted"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>

      <div role="status">
        {hoverIndex === null || hoveredPeriod === undefined ? null : (
          <div
            ref={tooltipRef}
            className="pointer-events-none absolute z-10 min-w-36 max-w-full rounded border border-border bg-background px-2.5 py-2 text-xs shadow-lg"
            style={{
              left: "var(--usage-tooltip-left, 0px)",
              top: "var(--usage-tooltip-top, 0px)",
            }}
          >
            <div className="mb-1 text-muted">{formatUsageDay(hoveredPeriod)}</div>
            {tools.map((tool) => (
              <div key={tool} className="flex items-center justify-between gap-3">
                <span className="flex items-center gap-1.5 text-muted">
                  <span
                    aria-hidden
                    className="size-2 shrink-0 rounded-full"
                    style={{
                      backgroundColor:
                        colors.get(tool) ?? "var(--color-foreground)",
                    }}
                  />
                  {labels.get(tool) ?? toolLabel(tool)}
                </span>
                <span className="tabular-nums text-foreground">
                  {formatValue(hoveredColumn?.values.get(tool) ?? 0)}
                </span>
              </div>
            ))}
            {tools.length !== 1 ? (
              <div className="mt-1 flex items-center justify-between gap-3 border-t border-border pt-1">
                <span className="text-muted">Total</span>
                <span className="tabular-nums text-foreground">
                  {formatValue(hoveredColumn?.total ?? 0)}
                </span>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
