import Link from "next/link";
import type { ReactNode } from "react";
import { createClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { settingsFromRow } from "@/lib/settings";
import {
  loadDemandFestivals,
  nextFestival,
  nextFestivalOfKind,
  type Festival,
  type FestivalKind,
} from "@/lib/festivals";
import {
  buildPooledFestivalRatios,
  computeForecast,
  type ForecastResult,
  type SalesPoint,
} from "@/lib/forecast/engine";
import {
  arrivingBefore,
  openWithoutEta,
  type PurchaseOrderLite,
} from "@/lib/forecast/in-transit";
import { buildPooledMonthRatios } from "@/lib/forecast/imputation";
import {
  cacheIsFresh,
  isMissingCacheTable,
  latestSalesImportId,
  readCacheMeta,
  readCachePage,
  readCacheTotals,
  settingsKey,
  writeCache,
  plannerExtrasFromHistories,
} from "@/lib/forecast/cache";
import AnimatedNumber from "@/components/dashboard/animated-number";
import ForecastTable from "@/components/forecast/forecast-table";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

type SortKey = "orderQty" | "forecast" | "mape" | "name";
const SORT_KEYS: SortKey[] = ["orderQty", "forecast", "mape", "name"];

interface ProductRow {
  id: string;
  name: string;
  code: string | null;
  pic_no: string | null;
  category: string | null;
  cp: string | number | null;
}

interface SalesRow {
  product_id: string;
  month: string;
  qty: number | string;
  stockout: boolean | null;
  stock_on_hand: number | string | null;
  opening_stock: number | string | null;
  stock_received: number | string | null;
  closing_stock: number | string | null;
  data_quality: string | null;
}

interface OrderRow {
  product_id: string;
  kind: string;
  month: string;
  qty: number | string;
}

interface PurchaseOrderRow {
  product_id: string;
  ref: string | null;
  qty: number | string;
  mode: string | null;
  order_date: string | null;
  ship_date: string | null;
  eta_date: string | null;
  received_date: string | null;
  status: string;
}

interface Totals {
  forecast: number;
  order: number;
  investment: number;
  avgMape: number | null;
  pooledOnly: number;
  high: number;
  medium: number;
  low: number;
  noStock: number;
  withHistory: number;
}

function SetupNotice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
      <h1 className="text-lg font-bold text-amber-900">{title}</h1>
      <p className="mt-2 text-sm text-amber-800">{children}</p>
      <a
        href="https://supabase.com/dashboard/project/_/sql"
        target="_blank"
        rel="noreferrer"
        className="mt-4 inline-block rounded-lg bg-amber-700 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-800"
      >
        Open the Supabase SQL Editor
      </a>
    </section>
  );
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** Purchase orders, used both for in-transit stock and the undated-ETA warning. */
async function loadPurchaseOrders(
  supabase: Awaited<ReturnType<typeof createClient>>,
): Promise<PurchaseOrderLite[]> {
  const rows = await fetchAllRows<PurchaseOrderRow>(
    supabase,
    "purchase_orders",
    "product_id,ref,qty,mode,order_date,ship_date,eta_date,received_date,status",
  );
  return rows.map((row) => ({
    productId: row.product_id,
    ref: row.ref,
    qty: Number(row.qty) || 0,
    mode: row.mode === "sea" || row.mode === "air" ? row.mode : null,
    orderDate: row.order_date,
    shipDate: row.ship_date,
    etaDate: row.eta_date,
    receivedDate: row.received_date,
    status:
      row.status === "shipped" || row.status === "received" || row.status === "cancelled"
        ? row.status
        : "ordered",
  }));
}

function totalsFromResults(results: ForecastResult[]): Totals {
  const mapes = results.map((r) => r.mape).filter((m): m is number => m !== null);
  return {
    forecast: sum(results.map((r) => r.forecast)),
    order: sum(results.map((r) => r.orderQty)),
    investment: sum(results.map((r) => r.investment ?? 0)),
    avgMape: mapes.length ? sum(mapes) / mapes.length : null,
    pooledOnly: results.filter((r) => r.mape === null && r.mapePooled !== null).length,
    high: results.filter((r) => r.confidence === "High").length,
    medium: results.filter((r) => r.confidence === "Medium").length,
    low: results.filter((r) => r.confidence === "Low").length,
    noStock: results.filter((r) => r.currentStock + r.arrivingStock === 0).length,
    withHistory: results.filter((r) => r.baseDemand > 0).length,
  };
}

/** Filter, sort and slice an in-memory result list — the cache-miss path. */
function paginate(
  results: ForecastResult[],
  search: string,
  sort: SortKey,
  page: number,
): { rows: ForecastResult[]; total: number; pages: number } {
  const q = search.toLowerCase();
  const filtered = q
    ? results.filter(
        (r) =>
          r.productName.toLowerCase().includes(q) ||
          (r.productCode ?? "").toLowerCase().includes(q),
      )
    : results;
  const sorted = [...filtered].sort((a, b) => {
    if (sort === "name") return a.productName.localeCompare(b.productName);
    if (sort === "forecast") return b.forecast - a.forecast;
    if (sort === "mape") return (a.mape ?? a.mapePooled ?? 999) - (b.mape ?? b.mapePooled ?? 999);
    return b.orderQty - a.orderQty;
  });
  const pages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  return {
    rows: sorted.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE),
    total: sorted.length,
    pages,
  };
}

export default async function ForecastPage({
  searchParams,
}: {
  searchParams: Promise<{ festival?: string; page?: string; q?: string; sort?: string }>;
}) {
  const { festival: festivalParam, page: pageParam, q, sort } = await searchParams;
  const supabase = await createClient();

  const { data: settingsRow, error: settingsError } = await supabase
    .from("business_settings")
    .select("*")
    .maybeSingle();

  if (settingsError) {
    const missing = /relation .* does not exist|42P01|42703/i.test(settingsError.message);
    return (
      <SetupNotice title={missing ? "One more setup step" : "Could not load settings"}>
        {missing
          ? "The settings table is not in your database yet. Run supabase/migrations/0005_settings.sql in the Supabase SQL Editor, then refresh this page."
          : settingsError.message}
      </SetupNotice>
    );
  }

  const settings = settingsFromRow(settingsRow);
  const allFestivals: Festival[] = await loadDemandFestivals(supabase, settings);

  const today = new Date().toISOString().slice(0, 10);
  const requested = festivalParam
    ? nextFestivalOfKind(festivalParam as FestivalKind, today, allFestivals)
    : undefined;
  const target = requested ?? nextFestival(today, allFestivals) ?? null;

  const selectorKinds: Array<{ kind: FestivalKind; name: string; date: string }> = (
    ["eid_fitr", "eid_azha", "durga_puja"] as FestivalKind[]
  ).map((kind) => {
    const festival = nextFestivalOfKind(kind, today, allFestivals);
    return { kind, name: festival?.name ?? kind, date: festival?.date ?? "—" };
  });

  if (!target) {
    return (
      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <h1 className="text-lg font-bold">No upcoming festival</h1>
        <p className="mt-2 text-sm text-slate-600">
          Add a future festival date in the Calendar to forecast the next season.
        </p>
      </section>
    );
  }

  // The cache is owner-scoped by RLS, so writes must carry the owner id.
  const { data: { user } } = await supabase.auth.getUser();
  const ownerId = user?.id ?? null;

  const search = (q ?? "").trim();
  const sortKey: SortKey = SORT_KEYS.includes(sort as SortKey) ? (sort as SortKey) : "orderQty";
  const requestedPage = Math.max(1, Number(pageParam) || 1);

  // ---- cache: is what we have still valid? -----------------------------
  const key = settingsKey(settings, allFestivals);
  const [meta, newestImport] = await Promise.all([
    readCacheMeta(supabase, target.kind, target.date),
    latestSalesImportId(supabase),
  ]);
  const fresh = cacheIsFresh(meta, key, newestImport);

  let rows: ForecastResult[] = [];
  let total = 0;
  let pages = 1;
  let totals: Totals;
  let cacheMissing = false;
  let purchaseOrders: PurchaseOrderLite[] = [];

  try {
    purchaseOrders = await loadPurchaseOrders(supabase);
  } catch {
    // 0008 not applied yet — the order-file will_receive fallback still works.
  }
  const undatedUnits = [...openWithoutEta(purchaseOrders).values()].reduce((t, q) => t + q, 0);

  if (fresh) {
    // ---- fast path: read one page of cached forecasts ------------------
    const [pageData, cachedTotals] = await Promise.all([
      readCachePage(supabase, target.kind, target.date, {
        search,
        sort: sortKey,
        page: requestedPage,
        pageSize: PAGE_SIZE,
      }),
      readCacheTotals(supabase, target.kind, target.date),
    ]);
    rows = pageData.rows;
    total = pageData.total;
    pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    totals = {
      forecast: cachedTotals.forecast,
      order: cachedTotals.order,
      investment: cachedTotals.investment,
      avgMape: cachedTotals.mapeCount ? cachedTotals.mapeSum / cachedTotals.mapeCount : null,
      pooledOnly: cachedTotals.pooledOnly,
      high: cachedTotals.high,
      medium: cachedTotals.medium,
      low: cachedTotals.low,
      noStock: cachedTotals.noStock,
      withHistory: cachedTotals.withHistory,
    };
  } else {
    // ---- slow path: load everything, compute, then refill the cache ----
    let products: ProductRow[] = [];
    let salesRows: SalesRow[] = [];
    let orderRows: OrderRow[] = [];
    try {
      [products, salesRows, orderRows] = await Promise.all([
        fetchAllRows<ProductRow>(supabase, "products", "id,name,code,pic_no,category,cp"),
        fetchAllRows<SalesRow>(
          supabase,
          "sales_rows",
          "product_id,month,qty,stockout,stock_on_hand,opening_stock,stock_received,closing_stock,data_quality",
        ),
        fetchAllRows<OrderRow>(supabase, "order_rows", "product_id,kind,month,qty"),
      ]);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not load your data.";
      return (
        <SetupNotice title="Import data is not ready">
          {/opening_stock|closing_stock|other_adjustments|data_quality/i.test(message)
            ? "The stock-movement columns are missing. Run supabase/migrations/0006_stock_movements.sql in the Supabase SQL Editor, then refresh this page."
            : /stock_on_hand|stockout|42703/i.test(message)
              ? "The stockout columns are missing. Run supabase/migrations/0004_stockouts.sql in the Supabase SQL Editor, then refresh this page."
              : /relation .* does not exist|42P01/i.test(message)
                ? "The import tables are not in your database yet. Run migrations 0002-0004 in the Supabase SQL Editor, then refresh this page."
                : message}
        </SetupNotice>
      );
    }

    const snapshotQty = new Map<string, number>();
    try {
      const snapshotRows = await fetchAllRows<{ product_id: string; qty: number | string }>(
        supabase,
        "stock_snapshots",
        "product_id,qty",
      );
      for (const row of snapshotRows) snapshotQty.set(row.product_id, Number(row.qty) || 0);
    } catch {
      // 0006 not applied yet — the order_rows fallback still works.
    }

    const salesByProduct = new Map<string, SalesRow[]>();
    for (const row of salesRows) {
      const list = salesByProduct.get(row.product_id) ?? [];
      list.push(row);
      salesByProduct.set(row.product_id, list);
    }
    const ordersByProduct = new Map<string, OrderRow[]>();
    for (const row of orderRows) {
      const list = ordersByProduct.get(row.product_id) ?? [];
      list.push(row);
      ordersByProduct.set(row.product_id, list);
    }

    const currentMonth = today.slice(0, 7);
    const targetMonth = target.date.slice(0, 7);
    const poArriving = arrivingBefore(purchaseOrders, target.date);
    const poByProduct = new Set(purchaseOrders.map((po) => po.productId));

    const histories = new Map<string, SalesPoint[]>();
    for (const product of products) {
      histories.set(
        product.id,
        (salesByProduct.get(product.id) ?? [])
          .map((row) => ({
            month: String(row.month).slice(0, 7),
            qty: Number(row.qty) || 0,
            stockout: Boolean(row.stockout),
            stockOnHand:
              row.stock_on_hand === null || row.stock_on_hand === undefined
                ? null
                : Number(row.stock_on_hand),
            openingStock:
              row.opening_stock === null || row.opening_stock === undefined
                ? null
                : Number(row.opening_stock),
            stockReceived:
              row.stock_received === null || row.stock_received === undefined
                ? null
                : Number(row.stock_received),
            closingStock:
              row.closing_stock === null || row.closing_stock === undefined
                ? null
                : Number(row.closing_stock),
            dataQuality: (row.data_quality as SalesPoint["dataQuality"]) ?? null,
          }))
          .sort((a, b) => a.month.localeCompare(b.month)),
      );
    }
    const pooledMonthRatios = buildPooledMonthRatios([...histories.values()]);
    const pooledFestivalRatios = buildPooledFestivalRatios(
      [...histories.values()],
      allFestivals,
      settings.festivalWindowDays,
    );

    const results: ForecastResult[] = products.map((product) => {
      const history = histories.get(product.id) ?? [];
      const orders = ordersByProduct.get(product.id) ?? [];
      const actualRows = orders
        .filter((o) => o.kind === "actual")
        .sort((a, b) => String(a.month).localeCompare(String(b.month)));
      const latestActual = actualRows[actualRows.length - 1];
      const snapshot = snapshotQty.get(product.id);
      const currentStock =
        snapshot !== undefined
          ? snapshot
          : latestActual
            ? Number(latestActual.qty) || 0
            : 0;

      const hasPurchaseOrders = poByProduct.has(product.id);
      const arrivingStock = hasPurchaseOrders
        ? poArriving.get(product.id) ?? 0
        : orders
            .filter((o) => {
              const month = String(o.month).slice(0, 7);
              return o.kind === "will_receive" && month >= currentMonth && month <= targetMonth;
            })
            .reduce((sumSoFar, o) => sumSoFar + (Number(o.qty) || 0), 0);

      return computeForecast({
        productId: product.id,
        productName: product.name,
        productCode: product.code,
        history,
        festivals: allFestivals,
        target,
        settings: {
          safetyStockDays: settings.safetyStockDays,
          festivalWindowDays: settings.festivalWindowDays,
          growthPercent: settings.growthPercent,
        },
        currentStock,
        arrivingStock,
        costPrice: product.cp === null ? null : Number(product.cp),
        pooledMonthRatios,
        pooledFestivalRatios,
      });
    });

    totals = totalsFromResults(results);
    const pageData = paginate(results, search, sortKey, requestedPage);
    rows = pageData.rows;
    total = pageData.total;
    pages = pageData.pages;

    // The planner reads this cache too, so store the buy-sheet facts with it.
    const unitsSold = new Map<string, number>();
    for (const [id, history] of histories) {
      unitsSold.set(id, history.reduce((t, p) => t + p.qty, 0));
    }
    // A missing session or a failed write only costs speed: the page already
    // has its results, so it must still render.
    if (ownerId) {
      try {
        await writeCache(
          supabase,
          ownerId,
          target.kind,
          target.date,
          results,
          newestImport,
          key,
          plannerExtrasFromHistories(histories, unitsSold),
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (!isMissingCacheTable(message)) throw err;
        cacheMissing = true; // migration 0011 not run: the page still works, just slower
      }
    }
  }

  const page = Math.min(requestedPage, pages);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Forecast</h1>
          <p className="mt-1 text-sm text-slate-600">
            Demand for the {settings.festivalWindowDays}-day window before{" "}
            <strong>{target.name}</strong> ({target.date}). Every number below is
            computed by code and can be expanded with “Why?”.
          </p>
        </div>
        <Link
          href="/settings"
          className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          Forecast settings
        </Link>
      </header>

      <div className="flex flex-wrap gap-2">
        {selectorKinds.map((festival) => (
          <Link
            key={festival.kind}
            href={`/forecast?festival=${festival.kind}`}
            className={`rounded-full px-4 py-2 text-xs font-semibold transition ${
              festival.kind === target.kind
                ? "bg-teal-700 text-white"
                : "border border-slate-200 bg-white text-slate-600 hover:border-teal-300 hover:text-teal-800"
            }`}
          >
            {festival.name} · {festival.date}
          </Link>
        ))}
      </div>

      {cacheMissing ? (
        <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
          Forecasts are recomputed on every visit. Run{" "}
          supabase/migrations/0011_forecast_cache.sql in the Supabase SQL Editor to cache
          them between imports — this page opens instantly afterwards.
        </p>
      ) : null}

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-4 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-teal-700">
            Window demand
          </p>
          <AnimatedNumber value={totals.forecast} className="mt-1 block text-3xl font-extrabold text-teal-700" />
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Order quantity
          </p>
          <AnimatedNumber value={totals.order} className="mt-1 block text-3xl font-extrabold" />
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Investment
          </p>
          <AnimatedNumber value={totals.investment} className="mt-1 block text-3xl font-extrabold" />
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Backtest MAPE
          </p>
          <p className="mt-1 text-3xl font-extrabold tabular-nums">
            {totals.avgMape === null ? "—" : `${totals.avgMape.toFixed(1)}%`}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-400">
            {totals.avgMape === null
              ? "not measured yet"
              : "fully observed windows only, no pooled evidence"}
            {totals.pooledOnly > 0
              ? ` · ${totals.pooledOnly} product${totals.pooledOnly === 1 ? "" : "s"} shown as ≈*`
              : ""}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-400">
            {totals.high} high · {totals.medium} medium · {totals.low} low confidence
          </p>
        </div>
      </section>

      {totals.noStock > 0 && (
        <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
          {totals.noStock} product{totals.noStock === 1 ? "" : "s"} have no stock or arriving
          data, so the order quantity assumes zero on hand. Fill the Current Stock sheet in the
          template, or add purchase orders in Settings, for a tighter plan.
        </p>
      )}

      {undatedUnits > 0 && (
        <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
          {undatedUnits.toLocaleString()} unit{undatedUnits === 1 ? " is" : "s are"} on open
          purchase orders with no expected arrival date, so not counted as arriving. Add the
          ETA in Settings → Purchase orders to include them.
        </p>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Products</h2>
          <p className="text-xs text-slate-500">
            {total.toLocaleString()} products · {totals.withHistory.toLocaleString()} with sales
            history
          </p>
        </div>
        <ForecastTable
          results={rows}
          total={total}
          page={page}
          pages={pages}
          search={search}
          sort={sortKey}
          targetName={target.name}
          targetDate={target.date}
          windowDays={settings.festivalWindowDays}
        />
      </section>

      <details className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <summary className="cursor-pointer text-sm font-semibold">How the forecast works</summary>
        <div className="mt-3 space-y-2 text-xs leading-relaxed text-slate-600">
          <p>
            <strong>Base demand</strong> is the median of the last 12 months. Censored
            months (stockout, zero closing stock, or a missing month) contribute an
            estimated demand — computed from similar clean months of the same product,
            or pooled across all products — never their observed sales, and observed
            sales rows are never modified.
          </p>
          <p>
            <strong>Season</strong> is a month-of-year index, shrunk toward 1 by
            evidence, learned from clean months only — festival and stockout months
            never inform it. When the history cannot support the separation (fewer
            than 2 clean months per window month type and no pooled evidence), the
            engine says so and falls back to the combined festival index.
          </p>
          <p>
            <strong>Uplift</strong> is the festival effect measured within-season:
            past pre-festival windows of the same festival compared against their own
            season-expected demand, shrunk toward 1 and clamped to 0.5-3, so a
            festival moving between seasons transfers only the festival effect.
            Products with thin own evidence borrow the pooled uplift from all
            products, marked <em>pooled</em>. A learned, damped trend is applied when
            2+ years of clean history exist; otherwise your manual growth setting is
            used.
          </p>
          <p>
            <strong>P50</strong> = base × season × uplift × (1 + growth) over the
            window. <strong>P90</strong> = P50 × (1 + spread), spread floored at
            25% — the zero-stockout quantity. <strong>Order</strong> = P50 + safety
            stock − current stock − arriving stock.
          </p>
          <p>
            <strong>Backtest</strong> replays past festival windows using only the data
            available before each one; MAPE is the mean absolute percentage error. A
            window only counts when it was fully observed and predicted without pooled
            evidence, so “not measured yet” means exactly that — not that the number is
            zero.
          </p>
        </div>
      </details>
    </div>
  );
}
