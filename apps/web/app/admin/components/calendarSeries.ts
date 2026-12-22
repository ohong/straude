const DAY = 86_400_000;

export function calendarSeries<T extends { date: string }>(
  rows: T[],
  today: string,
  days: number,
  missing: (date: string, previous?: T) => T,
): T[] {
  if (!rows.length) return [];
  const end = Date.parse(today);
  const start = days === Infinity ? Date.parse(rows[0].date) : end - (days - 1) * DAY;
  const byDate = new Map(rows.map((row) => [row.date, row]));
  const series: T[] = [];
  let previous = rows.findLast((row) => Date.parse(row.date) < start);
  for (let time = start; time <= end; time += DAY) {
    const date = new Date(time).toISOString().slice(0, 10);
    previous = byDate.get(date) ?? missing(date, previous);
    series.push(previous);
  }
  return series;
}
