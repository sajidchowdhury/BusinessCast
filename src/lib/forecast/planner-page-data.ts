/**
 * Phase 8: the Planner screen's data assembly, extracted verbatim from
 * src/app/(app)/planner/page.tsx so the whole §6 definition-of-done chain
 * (DB rows → history → engine → planner payload → buy-sheet rows →
 * backtest) can be integration-tested against a stub Supabase client.
 *
 * The module is pure with respect to its inputs: the client is injected,
 * `today` is passed in (defaulting to the real clock), and every branch
 * returns data instead of JSX — the page stays a thin renderer. Nothing
 * here is new logic; it is the page's loader, moved and typed.
 */
import { fetchAllRows } from "../supabase/fetch-all";
import type { createClient } from "../supabase/server";
import { settingsFromRow, type BusinessSettings } from "../settings";
import {
  DEFAULT_CALENDAR_EVENTS,
  loadCalendarEvents,
  loadDemandFestivals,
  nextFestival,
  nextFestivalOfKind,
  shutdownWindows,
  type Festival,
  type FestivalKind,
} from "../festivals";
import {
  buildPooledFestivalRatios,
  computeForecast,
  type SalesPoint,
} from "./engine";
import { arrivingBefore, type PurchaseOrderLite } from "./in-transit";
import { buildPooledMonthRatios, classifyMonths } from "./imputation";
import {
  buildPlannerPayload,
  plannerRisk,
  type PlannerPayload,
  type PlannerRow,
} from "./planner";
import { buildTimeline, type ShutdownWindow, type TimelinePlan } from "../timeline";
import { runBacktest, type BacktestReport } from "./backtest";
import {
  cacheIsFresh,
  latestSalesImportId,
  plannerExtrasFromHistories,
  readBacktest,
  readCacheAll,
  readCacheMeta,
  settingsKey,
  writeBacktest,
  writeCache,
  type PlannerExtrasMap,
} from "./cache";
import { todayISO } from "../dates";

type Client = Awaited<ReturnType<typeof createClient>>;

type AbcClass = "A" | "B" | "C";

export interface ProductRow {
  id: string;
  name: string;
  code: string | null;
  category: string | null;
  cp: string | number | null;
}

export interface SalesRow {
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

export interface OrderRow {
  product_id: string;
  kind: string;
  month: string;
  qty: number | string;
}

export interface PurchaseOrderRow {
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

export type PlannerPageOutcome =
  | { status: "settings-error"; missing: boolean; message: string }
  | { status: "data-error"; message: string }
  | { status: "no-target" }
  | { status: "ready"; data: PlannerPageData };

export interface PlannerPageData {
  today: string;
  target: Festival;
  selectorKinds: Array<{ kind: FestivalKind; name: string; date: string }>;
  /** true when migration 0007 has not been run (page shows the fallback note). */
  calendarMissing: boolean;
  settings: BusinessSettings;
  stockAsOf: string | null;
  timeline: TimelinePlan;
  payload: PlannerPayload;
  rows: PlannerRow[];
  backtest: BacktestReport;
  productCount: number;
  allMonths: number;
  allCensored: number;
  overallCensoredShare: number;
  livePooled: number;
  activeCount: number;
  abcACount: number;
}

export async function loadPlannerPage(
  client: Client,
  options: { festivalParam?: string; today?: string } = {},
): Promise<PlannerPageOutcome> {
  const { festivalParam } = options;
  const today = options.today ?? todayISO();

  const { data: settingsRow, error: settingsError } = await client
    .from("business_settings")
    .select("*")
    .maybeSingle();

  if (settingsError) {
    const missing = /relation .* does not exist|42P01|42703/i.test(settingsError.message);
    return {
      status: "settings-error",
      missing,
      message: missing
        ? "The settings table is not in your database yet. Run supabase/migrations/0005_settings.sql in the Supabase SQL Editor, then refresh this page."
        : settingsError.message,
    };
  }

  const settings = settingsFromRow(settingsRow);

  const calendar = await loadCalendarEvents(client);
  const events = calendar.events.length > 0 ? calendar.events : DEFAULT_CALENDAR_EVENTS;
  const allFestivals: Festival[] = await loadDemandFestivals(client, settings);
  const shutdowns: ShutdownWindow[] = shutdownWindows(events).map((e) => ({
    name: e.name,
    startDate: e.startDate,
    endDate: e.endDate,
  }));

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
    return { status: "no-target" };
  }

  // ---- is the cached sheet still valid? --------------------------------
  const key = settingsKey(settings, allFestivals);
  const [meta, newestImport, backtestMeta] = await Promise.all([
    readCacheMeta(client, target.kind, target.date),
    latestSalesImportId(client),
    readBacktest(client, target.kind, target.date),
  ]);
  const fresh = cacheIsFresh(meta, key, newestImport);
  const backtestFresh =
    !!backtestMeta &&
    backtestMeta.settingsKey === key &&
    backtestMeta.sourceImportId === newestImport;

  // Purchase orders and the stock as-of date are cheap; both paths need them.
  const purchaseOrders: PurchaseOrderLite[] = [];
  try {
    const poRows = await fetchAllRows<PurchaseOrderRow>(
      client,
      "purchase_orders",
      "product_id,ref,qty,mode,order_date,ship_date,eta_date,received_date,status",
    );
    for (const row of poRows) {
      purchaseOrders.push({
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
      });
    }
  } catch {
    // 0008 not applied yet — the will_receive fallback still works.
  }

  const snapshotQty = new Map<string, number>();
  let stockAsOf: string | null = null;
  try {
    const snapshotRows = await fetchAllRows<{
      product_id: string;
      qty: number | string;
      as_of_date: string;
    }>(client, "stock_snapshots", "product_id,qty,as_of_date");
    for (const row of snapshotRows) {
      snapshotQty.set(row.product_id, Number(row.qty) || 0);
      if (row.as_of_date && (!stockAsOf || row.as_of_date > stockAsOf)) {
        stockAsOf = String(row.as_of_date).slice(0, 10);
      }
    }
  } catch {
    // 0006 not applied yet — the order_rows fallback still works.
  }

  // ---- fast path: everything the sheet needs is already cached ---------
  if (fresh && backtestFresh) {
    try {
      const cached = await readCacheAll(client, target.kind, target.date);
      if (cached.length > 0) {
        const results = cached.map((c) => c.result);
        const extras: PlannerExtrasMap = {};
        for (const c of cached) if (c.planner) extras[c.result.productId] = c.planner;
        const sheet = buildSheet({ results, extras, purchaseOrders, target, today, settings, shutdowns });
        return {
          status: "ready",
          data: sheetData({
            sheet,
            target,
            selectorKinds,
            calendarMissing: calendar.missing,
            settings,
            stockAsOf,
            backtest: backtestMeta!.report as BacktestReport,
            productCount: results.length,
          }),
        };
      }
    } catch {
      // Fall through to a full recompute.
    }
  }

  // ---- slow path: load everything, compute, refill the cache -----------
  let products: ProductRow[] = [];
  let salesRows: SalesRow[] = [];
  let orderRows: OrderRow[] = [];
  try {
    [products, salesRows, orderRows] = await Promise.all([
      fetchAllRows<ProductRow>(client, "products", "id,name,code,category,cp"),
      fetchAllRows<SalesRow>(
        client,
        "sales_rows",
        "product_id,month,qty,stockout,stock_on_hand,opening_stock,stock_received,closing_stock,data_quality",
      ),
      fetchAllRows<OrderRow>(client, "order_rows", "product_id,kind,month,qty"),
    ]);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not load your data.";
    return {
      status: "data-error",
      message: /opening_stock|closing_stock|other_adjustments|data_quality/i.test(message)
        ? "The stock-movement columns are missing. Run supabase/migrations/0006_stock_movements.sql in the Supabase SQL Editor, then refresh this page."
        : /stock_on_hand|stockout|42703/i.test(message)
          ? "The stockout columns are missing. Run supabase/migrations/0004_stockouts.sql in the Supabase SQL Editor, then refresh this page."
          : /relation .* does not exist|42P01/i.test(message)
            ? "The import tables are not in your database yet. Run migrations 0002-0004 in the Supabase SQL Editor, then refresh this page."
            : message,
    };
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

  const results = products.map((product) => {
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
          .reduce((total, o) => total + (Number(o.qty) || 0), 0);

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

  const unitsSold = new Map<string, number>();
  for (const [id, history] of histories) {
    unitsSold.set(id, history.reduce((t, p) => t + p.qty, 0));
  }
  const extras = plannerExtrasFromHistories(histories, unitsSold);
  const sheet = buildSheet({ results, extras, purchaseOrders, target, today, settings, shutdowns });

  // The honest-accuracy report behind the sheet (leave-one-festival-out).
  const backtest = runBacktest({
    products: products.map((p) => ({
      productId: p.id,
      productName: p.name,
      productCode: p.code,
      history: histories.get(p.id) ?? [],
    })),
    festivals: allFestivals,
    targetKind: target.kind,
    windowDays: settings.festivalWindowDays,
    settings: {
      festivalWindowDays: settings.festivalWindowDays,
      growthPercent: settings.growthPercent,
    },
    cutoffDate: today,
    pooledMonthRatios,
  });

  // Refill both caches so the next visit is a read. A failure here (for
  // example migration 0012 not run yet) only means the page stays slow.
  try {
    const { data } = await client.auth.getUser();
    const ownerId = data.user?.id;
    if (!ownerId) throw new Error("Not signed in.");
    await writeCache(
      client,
      ownerId,
      target.kind,
      target.date,
      results,
      newestImport,
      key,
      extras,
    );
    await writeBacktest(client, ownerId, target.kind, target.date, backtest, newestImport, key);
  } catch {
    // The sheet is already built; the cache is an optimisation.
  }

  return {
    status: "ready",
    data: sheetData({
      sheet,
      target,
      selectorKinds,
      calendarMissing: calendar.missing,
      settings,
      stockAsOf,
      backtest,
      productCount: products.length,
    }),
  };
}

/** Everything the buy sheet shows, from already-computed results. */
function buildSheet({
  results,
  extras,
  purchaseOrders,
  target,
  today,
  settings,
  shutdowns,
}: {
  results: ReturnType<typeof computeForecast>[];
  extras: PlannerExtrasMap;
  purchaseOrders: PurchaseOrderLite[];
  target: Festival;
  today: string;
  settings: BusinessSettings;
  shutdowns: ShutdownWindow[];
}): {
  timeline: TimelinePlan;
  payload: PlannerPayload;
  rows: PlannerRow[];
  allMonths: number;
  allCensored: number;
  overallCensoredShare: number;
} {
  const timeline = buildTimeline(target.date, today, settings, shutdowns);
  const payload = buildPlannerPayload({
    festival: target,
    today,
    results,
    purchaseOrders,
    timeline,
  });

  // ABC rank by total units sold (same rule as the Products screen), then
  // ABC-A first, biggest recommended order first — the shop-floor order.
  const abcOf = new Map<string, AbcClass>();
  const ranked = Object.entries(extras)
    .map(([id, e]) => [id, e.unitsSold] as const)
    .sort((a, b) => b[1] - a[1]);
  const grandTotal = ranked.reduce((t, [, units]) => t + units, 0);
  if (grandTotal > 0) {
    let cumulative = 0;
    for (const [id, units] of ranked) {
      cumulative += (units / grandTotal) * 100;
      abcOf.set(id, cumulative <= 80 ? "A" : cumulative <= 95 ? "B" : "C");
    }
  }

  let allMonths = 0;
  let allCensored = 0;
  const rows: PlannerRow[] = payload.items.map((item) => {
    const e = extras[item.productId];
    const monthsObserved = e?.monthsObserved ?? 0;
    const censored = e?.censoredMonths ?? 0;
    allMonths += monthsObserved;
    allCensored += censored;
    return {
      ...item,
      abc: abcOf.get(item.productId) ?? "C",
      monthsObserved,
      censoredMonths: censored,
      likelyPartialMonths: e?.likelyPartialMonths ?? 0,
      qualityFlags: e?.qualityFlags ?? 0,
      censoredShare:
        monthsObserved > 0 ? Math.round((censored / monthsObserved) * 100) : 0,
      risk: plannerRisk(item),
    };
  });
  rows.sort(
    (a, b) =>
      ({ A: 0, B: 1, C: 2 })[a.abc] - ({ A: 0, B: 1, C: 2 })[b.abc] ||
      b.recommendedOrder - a.recommendedOrder,
  );

  return {
    timeline,
    payload,
    rows,
    allMonths,
    allCensored,
    overallCensoredShare: allMonths > 0 ? Math.round((allCensored / allMonths) * 100) : 0,
  };
}

function sheetData({
  sheet,
  target,
  selectorKinds,
  calendarMissing,
  settings,
  stockAsOf,
  backtest,
  productCount,
}: {
  sheet: ReturnType<typeof buildSheet>;
  target: Festival;
  selectorKinds: Array<{ kind: FestivalKind; name: string; date: string }>;
  calendarMissing: boolean;
  settings: BusinessSettings;
  stockAsOf: string | null;
  backtest: BacktestReport;
  productCount: number;
}): PlannerPageData {
  return {
    today: todayISO(),
    target,
    selectorKinds,
    calendarMissing,
    settings,
    stockAsOf,
    timeline: sheet.timeline,
    payload: sheet.payload,
    rows: sheet.rows,
    backtest,
    productCount,
    allMonths: sheet.allMonths,
    allCensored: sheet.allCensored,
    overallCensoredShare: sheet.overallCensoredShare,
    livePooled: sheet.payload.items.filter((i) => i.upliftEvidence === "pooled").length,
    activeCount: sheet.rows.filter((r) => r.p50 > 0).length,
    abcACount: sheet.rows.filter((r) => r.abc === "A").length,
  };
}
