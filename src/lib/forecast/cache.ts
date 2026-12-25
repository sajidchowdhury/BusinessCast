/**
 * Forecast cache — pure key logic plus the read/write helpers the Forecast
 * page uses.
 *
 * The screen used to compute a forecast for every product on every request.
 * Now it stores the computed results per (owner, festival, product) and
 * recomputes only when the data or the settings changed. Two things make a
 * cached row stale:
 *
 *   source_import_id  the newest sales import when the row was computed
 *   settings_key      every setting and calendar date the forecast reads
 *
 * Both are compared on read; a mismatch triggers a full recompute and rewrite.
 */
import type { ForecastResult } from "./engine";
import type { Festival } from "../festivals";
import type { BusinessSettings } from "../settings";

/**
 * A compact, order-stable description of everything that changes a forecast.
 * Compared as a string, so it needs no hashing.
 */
export function settingsKey(
  settings: Pick<
    BusinessSettings,
    "safetyStockDays" | "festivalWindowDays" | "growthPercent"
  >,
  festivals: Festival[],
): string {
  const calendar = [...festivals]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((f) => `${f.kind}:${f.date}`)
    .join(",");
  return [
    `window=${settings.festivalWindowDays}`,
    `safety=${settings.safetyStockDays}`,
    `growth=${settings.growthPercent}`,
    `calendar=${calendar}`,
  ].join("|");
}

export interface CacheMeta {
  sourceImportId: string | null;
  settingsKey: string;
}

export interface CacheRow {
  product_id: string;
  product_name: string;
  product_code: string | null;
  forecast: number | string;
  order_qty: number | string;
  investment: number | string | null;
  confidence: string;
  mape: number | string | null;
  mape_pooled: number | string | null;
  scored_windows: number | string;
  result: ForecastResult;
}

const PAGE = 1000;

type Client = {
  from: (table: string) => any;
};

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** The newest sales import id, or null when nothing has been imported. */
export async function latestSalesImportId(client: Client): Promise<string | null> {
  const { data, error } = await client
    .from("imports")
    .select("id")
    .eq("kind", "sales")
    .is("undone_at", null)
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) return null; // no table yet: treat as "nothing imported"
  const row = (data as Array<{ id: string }> | null)?.[0];
  return row?.id ?? null;
}

/** One row's metadata is enough to judge the whole festival's cache. */
export async function readCacheMeta(
  client: Client,
  kind: string,
  date: string,
): Promise<CacheMeta | null> {
  const { data, error } = await client
    .from("forecast_cache")
    .select("source_import_id,settings_key")
    .eq("festival_kind", kind)
    .eq("festival_date", date)
    .limit(1);
  if (error) return null;
  const row = (data as Array<{ source_import_id: string | null; settings_key: string }> | null)?.[0];
  if (!row) return null;
  return { sourceImportId: row.source_import_id, settingsKey: row.settings_key };
}

export function cacheIsFresh(meta: CacheMeta | null, expectedKey: string, importId: string | null): boolean {
  return !!meta && meta.settingsKey === expectedKey && meta.sourceImportId === importId;
}

/** A page of cached results, already filtered, sorted and sliced by SQL. */
export async function readCachePage(
  client: Client,
  kind: string,
  date: string,
  options: { search: string; sort: string; page: number; pageSize: number },
): Promise<{ rows: ForecastResult[]; total: number }> {
  const from = (options.page - 1) * options.pageSize;
  const to = from + options.pageSize - 1;

  let query = client
    .from("forecast_cache")
    .select("result", { count: "exact" })
    .eq("festival_kind", kind)
    .eq("festival_date", date);

  if (options.search) {
    const escaped = options.search.replace(/[%(),\\]/g, "");
    if (escaped) {
      query = query.or(
        `product_name.ilike.%${escaped}%,product_code.ilike.%${escaped}%`,
      );
    }
  }

  const orderColumn =
    options.sort === "forecast"
      ? "forecast"
      : options.sort === "mape"
        ? "mape"
        : options.sort === "name"
          ? "product_name"
          : "order_qty";
  query = query.order(orderColumn, {
    ascending: orderColumn === "product_name",
    nullsFirst: false,
  });

  const { data, count, error } = await query.range(from, to);
  if (error) throw new Error(error.message);
  return {
    rows: ((data as Array<{ result: ForecastResult }> | null) ?? []).map((r) => r.result),
    total: count ?? 0,
  };
}

/** Column sums for the summary cards, over every cached row of this festival. */
export async function readCacheTotals(
  client: Client,
  kind: string,
  date: string,
): Promise<{
  forecast: number;
  order: number;
  investment: number;
  mapeSum: number;
  mapeCount: number;
  pooledOnly: number;
  high: number;
  medium: number;
  low: number;
  noStock: number;
  withHistory: number;
}> {
  const out = {
    forecast: 0,
    order: 0,
    investment: 0,
    mapeSum: 0,
    mapeCount: 0,
    pooledOnly: 0,
    high: 0,
    medium: 0,
    low: 0,
    noStock: 0,
    withHistory: 0,
  };
  let from = 0;
  // One page is enough for a few thousand products; loop to be safe.
  for (let guard = 0; guard < 50; guard += 1) {
    const { data, error } = await client
      .from("forecast_cache")
      .select(
        "forecast,order_qty,investment,mape,mape_pooled,confidence,base_demand,result",
      )
      .eq("festival_kind", kind)
      .eq("festival_date", date)
      .order("product_id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = (data as Array<Record<string, unknown>> | null) ?? [];
    if (rows.length === 0) break;
    for (const row of rows) {
      out.forecast += num(row.forecast);
      out.order += num(row.order_qty);
      out.investment += num(row.investment);
      if (row.mape !== null && row.mape !== undefined) {
        out.mapeSum += num(row.mape);
        out.mapeCount += 1;
      } else if (row.mape_pooled !== null && row.mape_pooled !== undefined) {
        out.pooledOnly += 1;
      }
      if (row.confidence === "High") out.high += 1;
      else if (row.confidence === "Medium") out.medium += 1;
      else out.low += 1;
      if (num(row.base_demand) > 0) out.withHistory += 1;
      const result = row.result as { currentStock?: number; arrivingStock?: number };
      if (num(result?.currentStock) + num(result?.arrivingStock) === 0) out.noStock += 1;
    }
    from += rows.length;
    if (rows.length < PAGE) break;
  }
  return out;
}

/**
 * Replace the cached rows for one festival. Deletes first so a product that
 * no longer exists cannot linger, then inserts in chunks.
 */
export async function writeCache(
  client: Client,
  kind: string,
  date: string,
  results: ForecastResult[],
  sourceImportId: string | null,
  key: string,
): Promise<void> {
  const { error: deleteError } = await client
    .from("forecast_cache")
    .delete()
    .eq("festival_kind", kind)
    .eq("festival_date", date);
  if (deleteError) throw new Error(deleteError.message);

  const rows = results.map((r) => ({
    festival_kind: kind,
    festival_date: date,
    product_id: r.productId,
    product_name: r.productName,
    product_code: r.productCode,
    base_demand: r.baseDemand,
    forecast: r.forecast,
    low: r.low,
    high: r.high,
    order_qty: r.orderQty,
    investment: r.investment,
    confidence: r.confidence,
    mape: r.mape,
    mape_pooled: r.mapePooled,
    scored_windows: r.scoredWindows,
    history_months: r.historyMonths,
    censored_months: r.censoredMonths,
    result: r,
    source_import_id: sourceImportId,
    settings_key: key,
    computed_at: new Date().toISOString(),
  }));

  for (let i = 0; i < rows.length; i += 250) {
    const { error } = await client.from("forecast_cache").insert(rows.slice(i, i + 250));
    if (error) throw new Error(error.message);
  }
}

/** True when the error means "the cache table does not exist yet". */
export function isMissingCacheTable(message: string): boolean {
  return /relation .* does not exist|42P01/i.test(message);
}
