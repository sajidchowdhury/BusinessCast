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
import AnimatedNumber from "@/components/dashboard/animated-number";
import ForecastTable from "@/components/forecast/forecast-table";

export const dynamic = "force-dynamic";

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

export default async function ForecastPage({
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
  // Festival list: DB calendar rows (global + owner overrides) win; the old
  // static-2025 + settings-2027 list is the fallback when 0007 is not run.
  const allFestivals: Festival[] = await loadDemandFestivals(supabase, settings);

  const today = new Date().toISOString().slice(0, 10);
  const requested = festivalParam
    ? nextFestivalOfKind(festivalParam as FestivalKind, today, allFestivals)
    : undefined;
  const target = requested ?? nextFestival(today, allFestivals) ?? null;

  // Selector chips: one per scored kind, dated with its next occurrence
  // from the calendar — an owner edit updates these immediately.
  const selectorKinds: Array<{ kind: FestivalKind; name: string; date: string }> = (
    ["eid_fitr", "eid_azha", "durga_puja"] as FestivalKind[]
  ).map((kind) => {
    const festival = nextFestivalOfKind(kind, today, allFestivals);
    return {
      kind,
      name: festival?.name ?? kind,
      date: festival?.date ?? "—",
    };
  });

  let products: ProductRow[] = [];
  let salesRows: SalesRow[] = [];
  let orderRows: OrderRow[] = [];
  try {
    [products, salesRows, orderRows] = await Promise.all([
      fetchAllRows<ProductRow>(
        supabase,
        "products",
        "id,name,code,pic_no,category,cp",
      ),
      fetchAllRows<SalesRow>(
        supabase,
        "sales_rows",
        "product_id,month,qty,stockout,stock_on_hand,opening_stock,stock_received,closing_stock,data_quality",
      ),
      fetchAllRows<OrderRow>(
        supabase,
        "order_rows",
        "product_id,kind,month,qty",
      ),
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

  // "Opening stock now": the latest stock snapshot per product (migration
  // 0006). When the table is not migrated yet, fall back to the old order-file
  // 'actual' snapshot below — the page never blocks on the new table.
  const snapshotQty = new Map<string, number>();
  try {
    const snapshotRows = await fetchAllRows<{ product_id: string; qty: number | string }>(
      supabase,
      "stock_snapshots",
      "product_id,qty",
    );
    for (const row of snapshotRows) {
      snapshotQty.set(row.product_id, Number(row.qty) || 0);
    }
  } catch {
    // 0006 not applied yet — the order_rows fallback still works.
  }

  // China purchase orders (migration 0008): the in-transit source. When the
  // table is not migrated yet, arriving stock falls back to the old order-file
  // will_receive column below — the page never blocks on the new table.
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
          Add a future festival date in Settings to forecast the next season.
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

  const currentMonth = today.slice(0, 7);
  const targetMonth = target.date.slice(0, 7);

  // In-transit per product from purchase orders (migration 0008). Open POs
  // (ordered/shipped) with an ETA on or before the festival date count as
  // arriving; received POs are already inside the current-stock snapshot.
  const poArriving = arrivingBefore(purchaseOrders, target.date);
  const poByProduct = new Set(purchaseOrders.map((po) => po.productId));
  const poUndated = openWithoutEta(purchaseOrders);
  const undatedUnits = [...poUndated.values()].reduce((t, q) => t + q, 0);

  // Histories first, so the pooled month-type ratios can be computed once
  // across all products (Phase 4: censored months are estimated from similar
  // clean months; products with thin own evidence borrow the pooled shape).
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
  // Phase 5: pooled festival-kind uplift across all products (audit D-7), so
  // products with fewer than 2 usable own festival windows still borrow real
  // evidence instead of a neutral 1.0×.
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
    // Prefer the dated stock snapshot ("opening stock now"); fall back to the
    // old order-file 'actual' snapshot, then zero.
    const snapshot = snapshotQty.get(product.id);
    const currentStock =
      snapshot !== undefined
        ? snapshot
        : latestActual
          ? Number(latestActual.qty) || 0
          : 0;

    // Arriving stock: purchase orders when the product has any (open or
    // received); the old order-file will_receive column otherwise. The China
    // order list's projected column is never used (audit D-7).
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

  const active = results.filter((r) => r.baseDemand > 0);
  const totalForecast = sum(results.map((r) => r.forecast));
  const totalOrder = sum(results.map((r) => r.orderQty));
  const totalInvestment = sum(results.map((r) => r.investment ?? 0));
  // Measured MAPE only: windows that were fully observed and predicted without
  // pooled evidence. `mapePooled` is reported separately because it is an
  // upper bound on skill, not an accuracy.
  const mapes = results.map((r) => r.mape).filter((m): m is number => m !== null);
  const avgMape = mapes.length ? mapes.reduce((t, m) => t + m, 0) / mapes.length : null;
  const pooledOnly = results.filter((r) => r.mape === null && r.mapePooled !== null).length;
  const high = results.filter((r) => r.confidence === "High").length;
  const medium = results.filter((r) => r.confidence === "Medium").length;
  const low = results.filter((r) => r.confidence === "Low").length;
  const noStock = results.filter((r) => r.currentStock + r.arrivingStock === 0).length;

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

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-4 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-teal-700">
            Window demand
          </p>
          <AnimatedNumber value={totalForecast} className="mt-1 block text-3xl font-extrabold text-teal-700" />
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Order quantity
          </p>
          <AnimatedNumber value={totalOrder} className="mt-1 block text-3xl font-extrabold" />
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Investment
          </p>
          <AnimatedNumber value={totalInvestment} className="mt-1 block text-3xl font-extrabold" />
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Backtest MAPE
          </p>
          <p className="mt-1 text-3xl font-extrabold tabular-nums">
            {avgMape === null ? "—" : `${avgMape.toFixed(1)}%`}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-400">
            {avgMape === null
              ? "not measured yet"
              : "fully observed windows only, no pooled evidence"}
            {pooledOnly > 0 ? ` · ${pooledOnly} product${pooledOnly === 1 ? "" : "s"} shown as ≈*` : ""}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-400">
            {high} high · {medium} medium · {low} low confidence
          </p>
        </div>
      </section>

      {noStock > 0 && (
        <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
          {noStock} product{noStock === 1 ? "" : "s"} have no stock or arriving data, so
          the order quantity assumes zero on hand. Fill the Current Stock sheet in the
          template, or add purchase orders in Settings, for a tighter plan.
        </p>
      )}

      {undatedUnits > 0 && (
        <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
          {undatedUnits.toLocaleString()} unit{undatedUnits === 1 ? " is" : "s are"} on open
          purchase orders with no expected arrival date, so not counted as arriving. Add
          the ETA in Settings → Purchase orders to include them.
        </p>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Products</h2>
          <p className="text-xs text-slate-500">
            {results.length} products · {active.length} with sales history · sorted by
            order quantity
          </p>
        </div>
        <ForecastTable
          results={results}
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
            available before each one; MAPE is the mean absolute percentage error.
          </p>
        </div>
      </details>
    </div>
  );
}
