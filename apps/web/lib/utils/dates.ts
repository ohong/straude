function toDate(input: string | Date): Date {
  if (input instanceof Date) return input;
  return new Date(input + "T00:00:00");
}

export function formatDateMonDay(input: string | Date): string {
  const d = toDate(input);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function formatDateKey(input: string | Date): string {
  const d = input instanceof Date ? input : toDate(input);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
