const MAX_USAGE_BODY_BYTES = 256 * 1024;

export function exceedsUsageLimit(request: object): boolean {
  return Buffer.byteLength(JSON.stringify(request)) > MAX_USAGE_BODY_BYTES;
}

/** Keep a day indivisible. Callers report oversized singletons separately. */
export function partitionUsage<T>(request: { entries: T[] }): T[][] {
  const parts: T[][] = [];
  const overhead = Buffer.byteLength(JSON.stringify({ ...request, entries: [] }));
  let size = overhead;
  for (const entry of request.entries) {
    const bytes = Buffer.byteLength(JSON.stringify(entry));
    if (!parts.length || size + 1 + bytes > MAX_USAGE_BODY_BYTES) {
      parts.push([]);
      size = overhead;
    }
    const part = parts.at(-1)!;
    size += bytes + (part.length ? 1 : 0);
    part.push(entry);
  }
  return parts;
}
