import Link from "next/link";
import type { ReactNode } from "react";
import { createClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { settingsFromRow } from "@/lib/settings";
import {
  DEFAULT_CALENDAR_EVENTS,
  loadCalendarEvents,
  loadDemandFestivals,
  nextFestival,
  nextFestivalOfKind,
  shutdownWindows,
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
  type PurchaseOrderLite,
} from "@/lib/forecast/in-transit";
import {
  buildPooledMonthRatios,
  classifyMonths,
} from "@/lib/forecast/imputation";
import {
  buildPlannerPayload,
  plannerRisk,
  type PlannerRow,
} from "@/lib/forecast/planner";
import { buildTimeline, type ModeChain, type ShutdownWindow } from "@/lib/timeline";
import {
  MODEL_LABELS,
  runBacktest,
  type BacktestModel,
  type BacktestReport,
} from "@/lib/forecast/backtest";
import { todayISO } from "@/lib/dates";
import PlannerTable from "@/components/planner/planner-table";
import CurrentStockCard from "@/components/planner/current-stock-card";
import AnimatedNumber from "@/components/dashboard/animated-number";

export const dynamic = "force-dynamic";

interface ProductRow {
  id: string;
  name: string;
  code: string | null;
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

const chainBadge: Record<ModeChain["status"], string> = {
  Late: "bg-rose-50 text-rose-700 ring-1 ring-rose-200",
  Urgent: "bg-amber-50 text-amber-700 ring-1 ring-amber-200",
  "On time": "bg-teal-50 text-teal-700 ring-1 ring-teal-200",
};

function OrderByCard({ chain }: { chain: ModeChain }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
          {chain.mode === "sea" ? "Order by sea" : "Order by air"}
        </p>
        <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${chainBadge[chain.status]}`}>
          {chain.status}
        </span>
      </div>
      <p className="mt-1 text-2xl font-extrabold tabular-nums text-slate-900">
        {chain.orderDate}
      </p>
      <p className="mt-0.5 text-[11px] text-slate-400">
        {chain.daysToOrder >= 0
          ? `${chain.daysToOrder} day${chain.daysToOrder === 1 ? "" : "s"} from today`
          : `${Math.abs(chain.daysToOrder)} day${chain.daysToOrder === -1 ? "" : "s"} overdue`}
        {chain.shutdownShiftDays > 0
          ? ` · pulled ${chain.shutdownShiftDays} days earlier — factory closure`
          : ""}
      </p>
    </div>
  );
}

function Verdict({ report }: { report: BacktestReport }) {
  const engine = report.overall.engine;
  const naive = report.overall.seasonal_naive;
  const moving = report.overall.moving_average;
  const fmt = (v: number) => Math.round(v).toLocaleString();

  const lines: string[] = [];
  if (engine && naive) {
    lines.push(
      `Across ${report.productsScored} product${report.productsScored === 1 ? "" : "s"} and ${engine.windows} festival window${engine.windows === 1 ? "" : "s"}, the engine's mean absolute error is ${fmt(engine.mae)} units per window, vs ${fmt(naive.mae)} for copying last year's window${moving ? ` and ${fmt(moving.mae)} for a 3-month moving average` : ""}.`,
    );
  } else if (engine) {
    lines.push(
      `Only the engine could be scored (${engine.windows} window${engine.windows === 1 ? "" : "s"}) — the baselines need a previous window or 3 prior months, and the history does not reach that far yet.`,
    );
  } else {
    lines.push(
      "No past window of this festival has complete data yet, so no model could be scored. The buy sheet still stands on the season + pooled evidence; the backtest will appear as windows complete.",
    );
  }
  if (report.naiveWinners.length > 0) {
    lines.push(
      `Honest verdict: copying last year was closer than the engine for ${report.naiveWinners.length} product${report.naiveWinners.length === 1 ? "" : "s"} — ${report.naiveWinners.map((p) => p.productName).join(", ")}. For those, treat the P50 as a rough guide and lean on the P90.`,
    );
  } else if (engine && naive) {
    lines.push(
      engine.mae < naive.mae
        ? "The engine beats last-year-copy for every product it could be compared against."
        : "Overall, last-year-copy matches the engine here — no product shows a clear engine win yet, because each festival has been seen too few times.",
    );
  }
  return (
    <div className="space-y-2">
      {lines.map((line) => (
        <p key={line} className="text-sm leading-relaxed text-slate-700">
          {line}
        </p>
      ))}
    </div>
  );
}

function ScoreTable({ report }: { report: BacktestReport }) {
  const models: BacktestModel[] = ["engine", "seasonal_naive", "moving_average"];
  const fmt = (v: number | null, unit = "") =>
    v === null ? "—" : `${Math.round(v).toLocaleString()}${unit}`;
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200">
      <table className="w-full min-w-[560px] text-left text-xs">
        <thead className="bg-slate-50 text-slate-500">
          <tr>
            <th className="px-3 py-2.5">Model</th>
            <th className="px-3 py-2.5 text-right" title="Mean absolute error, units per window">MAE</th>
            <th className="px-3 py-2.5 text-right" title="Weighted absolute error ÷ total actual demand">WAPE</th>
            <th className="px-3 py-2.5 text-right" title="Mean absolute percentage error, floored at max(actual, 1)">MAPE</th>
            <th className="px-3 py-2.5 text-right">Windows</th>
          </tr>
        </thead>
        <tbody>
          {models.map((m) => {
            const s = report.overall[m];
            return (
              <tr key={m} className="border-t border-slate-100">
                <td className="px-3 py-2.5 font-medium text-slate-800">{MODEL_LABELS[m]}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{fmt(s?.mae ?? null)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{s?.wape === undefined || s?.wape === null ? "—" : `${Math.round(s.wape)}%`}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{s ? `${Math.round(s.mape)}%` : "—"}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{s?.windows ?? 0}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function PerProductSkill({ report }: { report: BacktestReport }) {
  const scored = report.perProduct.filter((p) => p.winner !== null);
  if (scored.length === 0) return null;
  const fmt = (v: number | null) => (v === null ? "—" : Math.round(v).toLocaleString());
  return (
    <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200">
      <table className="w-full min-w-[640px] text-left text-xs">
        <thead className="bg-slate-50 text-slate-500">
          <tr>
            <th className="px-3 py-2.5">Product</th>
            <th className="px-3 py-2.5 text-right">Engine MAE</th>
            <th className="px-3 py-2.5 text-right">Last-year MAE</th>
            <th className="px-3 py-2.5 text-right">Moving avg MAE</th>
            <th className="px-3 py-2.5">More accurate</th>
          </tr>
        </thead>
        <tbody>
          {scored.map((p) => (
            <tr
              key={p.productId}
              className={`border-t border-slate-100 ${p.naiveWins ? "bg-amber-50/60" : ""}`}
            >
              <td className="px-3 py-2.5 font-medium text-slate-800">{p.productName}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{fmt(p.scores.engine?.mae ?? null)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{fmt(p.scores.seasonal_naive?.mae ?? null)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{fmt(p.scores.moving_average?.mae ?? null)}</td>
              <td className="px-3 py-2.5">
                {p.naiveWins ? (
                  <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-amber-200">
                    Last year&apos;s copy
                  </span>
                ) : (
                  <span className="rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-700 ring-1 ring-teal-200">
                    {p.winner === "engine" ? "Engine" : p.winner === "moving_average" ? "Moving avg" : "Last year"}
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function PlannerPage({
  searchParams,
}: {
  searchParams: Promise<{ festival?: string }>;
}) {
  const { festival: festivalParam } = await searchParams;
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
  const today = todayISO();

  const calendar = await loadCalendarEvents(supabase);
  const events = calendar.events.length > 0 ? calendar.events : DEFAULT_CALENDAR_EVENTS;
  const allFestivals: Festival[] = await loadDemandFestivals(supabase, settings);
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

  let products: ProductRow[] = [];
  let salesRows: SalesRow[] = [];
  let orderRows: OrderRow[] = [];
  try {
    [products, salesRows, orderRows] = await Promise.all([
      fetchAllRows<ProductRow>(supabase, "products", "id,name,code,category,cp"),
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

  // Current stock snapshots + the as-of date shown on the sheet.
  const snapshotQty = new Map<string, number>();
  let stockAsOf: string | null = null;
  try {
    const snapshotRows = await fetchAllRows<{
      product_id: string;
      qty: number | string;
      as_of_date: string;
    }>(supabase, "stock_snapshots", "product_id,qty,as_of_date");
    for (const row of snapshotRows) {
      snapshotQty.set(row.product_id, Number(row.qty) || 0);
      if (row.as_of_date && (!stockAsOf || row.as_of_date > stockAsOf)) {
        stockAsOf = String(row.as_of_date).slice(0, 10);
      }
    }
  } catch {
    // 0006 not applied yet — the order_rows fallback still works.
  }

  const purchaseOrders: PurchaseOrderLite[] = [];
  try {
    const poRows = await fetchAllRows<PurchaseOrderRow>(
      supabase,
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

  if (!target) {
    return (
      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <h1 className="text-lg font-bold">No upcoming festival</h1>
        <p className="mt-2 text-sm text-slate-600">
          Add a future festival date on the Calendar screen to plan the next
          season.
        </p>
      </section>
    );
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
  const totalUnits = new Map<string, number>();
  for (const row of salesRows) {
    totalUnits.set(row.product_id, (totalUnits.get(row.product_id) ?? 0) + (Number(row.qty) || 0));
  }
  const grandTotal = [...totalUnits.values()].reduce((t, v) => t + v, 0);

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
            return (
              o.kind === "will_receive" &&
              month >= currentMonth &&
              month <= targetMonth
            );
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
  const abcOf = new Map<string, "A" | "B" | "C">();
  if (grandTotal > 0) {
    const ranked = [...totalUnits.entries()].sort((a, b) => b[1] - a[1]);
    let cumulative = 0;
    for (const [id, units] of ranked) {
      cumulative += (units / grandTotal) * 100;
      abcOf.set(id, cumulative <= 80 ? "A" : cumulative <= 95 ? "B" : "C");
    }
  }

  let allMonths = 0;
  let allCensored = 0;
  const rows: PlannerRow[] = payload.items.map((item) => {
    const history = histories.get(item.productId) ?? [];
    const classified = classifyMonths(history);
    const censored = classified.filter((r) => r.monthClass === "censored").length;
    const likelyPartial = classified.filter((r) => r.monthClass === "likely-partial").length;
    const qualityFlags = history.filter((p) => p.dataQuality === "discrepancy").length;
    allMonths += classified.length;
    allCensored += censored;
    return {
      ...item,
      abc: abcOf.get(item.productId) ?? "C",
      monthsObserved: classified.length,
      censoredMonths: censored,
      likelyPartialMonths: likelyPartial,
      qualityFlags,
      censoredShare:
        classified.length > 0 ? Math.round((censored / classified.length) * 100) : 0,
      risk: plannerRisk(item),
    };
  });
  rows.sort(
    (a, b) =>
      ({ A: 0, B: 1, C: 2 })[a.abc] - ({ A: 0, B: 1, C: 2 })[b.abc] ||
      b.recommendedOrder - a.recommendedOrder,
  );
  const overallCensoredShare =
    allMonths > 0 ? Math.round((allCensored / allMonths) * 100) : 0;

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

  const livePooled = payload.items.filter((i) => i.upliftEvidence === "pooled").length;
  const active = rows.filter((r) => r.p50 > 0);
  const abcA = rows.filter((r) => r.abc === "A").length;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Planner</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-600">
            The buy sheet for <strong>{target.name}</strong> ({target.date}): how
            much of each item to order, by sea or by air, by which date, and why.
            Numbers are the engine&apos;s P50 with the P90 safety net; the
            backtest below says plainly where a simple baseline wins.
          </p>
        </div>
        <Link
          href="/settings"
          className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          Forecast &amp; lead-time settings
        </Link>
      </header>

      {calendar.missing && (
        <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
          The calendar table is not in your database yet, so the built-in dates are
          shown. Run supabase/migrations/0007_calendar_events.sql to edit them.
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {selectorKinds.map((festival) => (
          <Link
            key={festival.kind}
            href={`/planner?festival=${festival.kind}`}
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

      <section className="grid gap-3 sm:grid-cols-2">
        <OrderByCard chain={timeline.chains.sea} />
        <OrderByCard chain={timeline.chains.air} />
      </section>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            P50 window demand
          </p>
          <AnimatedNumber value={payload.totals.p50} className="mt-1 block text-3xl font-extrabold text-teal-700" />
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            P90 (zero-stockout)
          </p>
          <AnimatedNumber value={payload.totals.p90} className="mt-1 block text-3xl font-extrabold text-slate-900" />
        </div>
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-4 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-indigo-700">
            Recommended order
          </p>
          <AnimatedNumber value={payload.totals.recommendedOrder} className="mt-1 block text-3xl font-extrabold text-indigo-700" />
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Zero-stockout order
          </p>
          <AnimatedNumber value={payload.totals.zeroStockoutOrder} className="mt-1 block text-3xl font-extrabold" />
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Investment
          </p>
          <AnimatedNumber
            value={payload.totals.investment ?? 0}
            className="mt-1 block text-3xl font-extrabold"
          />
        </div>
      </section>

      {payload.notices.length > 0 && (
        <div className="space-y-2">
          {payload.notices.map((notice) => (
            <p key={notice} className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
              {notice}
            </p>
          ))}
        </div>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Buy sheet — {target.name}</h2>
          <p className="text-xs text-slate-500">
            {rows.length} products · {abcA} ABC-A · {active.length} with forecast ·
            stock counted {stockAsOf ?? "not yet"} · window {settings.festivalWindowDays} days
          </p>
        </div>
        <PlannerTable
          payload={payload}
          rows={rows}
          stockAsOf={stockAsOf}
          windowDays={settings.festivalWindowDays}
          businessName={null}
        />
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold">
          How accurate is the engine for {target.name}?
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          Leave-one-festival-out backtest: every past {target.name} window is
          predicted using only the months before it. Censored months count at
          their estimated demand; every percentage floors actual at 1 unit.
        </p>
        <div className="mt-3">
          <Verdict report={backtest} />
        </div>
        <div className="mt-4">
          <ScoreTable report={backtest} />
        </div>
        <PerProductSkill report={backtest} />
        {backtest.pooledWindows > 0 && (
          <p className="mt-3 text-xs text-slate-500">
            {backtest.pooledWindows} of the scored engine predictions used the
            pooled festival uplift (borrowed from other products) — the live
            sheet uses it for {livePooled} product{livePooled === 1 ? "" : "s"}.
          </p>
        )}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold">Confidence &amp; limitations</h2>
        <ul className="mt-3 space-y-2 text-xs leading-relaxed text-slate-600">
          <li>
            Data coverage: {allMonths.toLocaleString()} product-months of history,
            of which {allCensored.toLocaleString()} censored ({overallCensoredShare}%)
            — demand for those is estimated, never read as low sales.
            {qualityFlagCount(rows) > 0
              ? ` ${qualityFlagCount(rows)} month(s) across the list failed the stock reconciliation and are flagged on their products.`
              : ""}
          </li>
          <li>
            Backtest: {backtest.windowsScored} past window(s) scored across{" "}
            {backtest.productsScored} of {products.length} products. Pooled
            festival evidence was used in {backtest.pooledWindows} scored
            prediction(s) and {livePooled} live one(s).
          </li>
          <li>
            Evidence depth: the deepest history has seen this festival{" "}
            {backtest.maxWindowsPerProduct} time
            {backtest.maxWindowsPerProduct === 1 ? "" : "s"}. No festival in the
            data has been seen more than twice — the engine leans on pooled
            evidence and honest P50/P90 ranges instead of pretending otherwise.
          </li>
          <li>
            The order-by dates move with your Settings (production, customs,
            sea/air days) and the Calendar&apos;s China closures — check them
            there before committing money.
          </li>
        </ul>
      </section>

      <CurrentStockCard />

      <details className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <summary className="cursor-pointer text-sm font-semibold">How this screen works</summary>
        <div className="mt-3 space-y-2 text-xs leading-relaxed text-slate-600">
          <p>
            <strong>P50</strong> is the engine&apos;s median demand for the{" "}
            {settings.festivalWindowDays}-day window before the festival (base ×
            season × festival uplift × growth). <strong>P90</strong> adds the
            spread so ordering it means a ~90% chance of no stockout.
            <strong> Order</strong> = P50 + safety stock − current stock −
            in-transit; <strong>zero-stockout order</strong> replaces P50 with
            P90.
          </p>
          <p>
            <strong>Risk chips:</strong> &quot;Stockout risk&quot; means today&apos;s
            shelf plus open POs cannot even cover P50; &quot;Short of P90&quot;
            covers the median but not the safe range; &quot;Leftover risk&quot;
            means the shelf already covers P90 and any further order is likely to
            strand units after the festival.
          </p>
          <p>
            <strong>Order-by dates</strong> work backwards from the festival
            through customs, shipping and production, and are pulled earlier by
            every Chinese factory closure that collides with the production
            window — the tool will not pretend factories work through Chinese New
            Year.
          </p>
          <p>
            <strong>The export</strong> writes exactly these rows plus a totals
            row to an .xlsx file. <strong>Purchase orders are never demand</strong>
            — they only count as arriving units and notices.
          </p>
        </div>
      </details>
    </div>
  );
}

function qualityFlagCount(rows: PlannerRow[]): number {
  return rows.reduce((t, r) => t + r.qualityFlags, 0);
}
