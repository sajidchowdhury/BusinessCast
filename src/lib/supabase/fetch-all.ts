import type { createClient } from "./server";

type Client = Awaited<ReturnType<typeof createClient>>;

/**
 * Fetch every row of a table in 1,000-row pages. Supabase truncates a larger
 * range silently, so the loop uses the exact count and advances by the number
 * of rows actually returned.
 */
export async function fetchAllRows<T>(
  client: Client,
  table: string,
  select: string,
): Promise<T[]> {
  const PAGE = 1000;
  const { count, error: countError } = await client
    .from(table)
    .select("id", { count: "exact", head: true });
  if (countError) throw new Error(countError.message);
  const expected = count ?? 0;

  const rows: T[] = [];
  let from = 0;
  while (from < expected) {
    const { data, error } = await client
      .from(table)
      .select(select)
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const got = data?.length ?? 0;
    if (got === 0) break;
    rows.push(...((data ?? []) as T[]));
    from += got;
  }
  return rows;
}
