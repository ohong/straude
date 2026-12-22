// Callers must order by a unique key before applying the range.
export async function loadAllPages<T>(
  page: (start: number, end: number) => PromiseLike<{
    data: T[] | null;
    error: { message: string } | null;
  }>,
) {
  const rows: T[] = [];
  while (true) {
    const { data, error } = await page(rows.length, rows.length + 999);
    if (error) return { data: null, error };
    if (!data?.length) return { data: rows, error: null };
    rows.push(...data);
  }
}
