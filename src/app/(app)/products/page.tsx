import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { classifyMonths } from "@/lib/forecast/imputation";
import type { SalesPoint } from "@/lib/forecast/engine";
import ProductTable, { type ProductRow } from "./product-table";

export const dynamic = "force-dynamic";

interface ProductDbRow {
  id: string;
  name: string;
  code: string | null;
  pic_no: string | null;
  category: string | null;
}

interface SalesDbRow {
  product_id: string;
  month: string;
  qty: number | string;
  stockout: boolean | null;
  stock_on_hand: number | string | null;
  stock_received: number | string | null;
  closing_stock: number | string | null;
  data_quality: string | null;
}

export default async function ProductsPage() {
  const supabase = await createClient();

  let products: ProductDbRow[] = [];
  let salesRows: SalesDbRow[] = [];
  try {
    [products, salesRows] = await Promise.all([
      fetchAllRows<ProductDbRow>(supabase, "products", "id,name,code,pic_no,category"),
      fetchAllRows<SalesDbRow>(
        supabase,
        "sales_rows",
        "product_id,month,qty,stockout,stock_on_hand,stock_received,closing_stock,data_quality",
      ),
    ]);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not load your data.";
    return (
      <section className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
        <h1 className="text-lg font-bold text-amber-900">Import data is not ready</h1>
        <p className="mt-2 text-sm text-amber-800">
          {/relation .* does not exist|42P01/i.test(message)
            ? "The import tables are not in your database yet. Run migrations 0002-0004 in the Supabase SQL Editor, then refresh this page."
            : message}
        </p>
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

  const totals = new Map<string, number>();
  for (const row of salesRows) {
    totals.set(row.product_id, (totals.get(row.product_id) ?? 0) + (Number(row.qty) || 0));
  }
  const grandTotal = [...totals.values()].reduce((total, value) => total + value, 0);

  // Censoring report per product (Phase 4): how many of the product's months
  // were censored (stockout flag, zero closing stock, zero stock on hand, or
  // a continuity-filled missing month) and how many look only likely partial.
  const salesByProduct = new Map<string, SalesDbRow[]>();
  for (const row of salesRows) {
    const list = salesByProduct.get(row.product_id) ?? [];
    list.push(row);
    salesByProduct.set(row.product_id, list);
  }
  const censorStats = new Map<
    string,
    { monthsObserved: number; censored: number; likelyPartial: number }
  >();
  let allMonths = 0;
  let allCensored = 0;
  for (const product of products) {
    const history: SalesPoint[] = (salesByProduct.get(product.id) ?? []).map((row) => ({
      month: String(row.month).slice(0, 7),
      qty: Number(row.qty) || 0,
      stockout: Boolean(row.stockout),
      stockOnHand:
        row.stock_on_hand === null || row.stock_on_hand === undefined
          ? null
          : Number(row.stock_on_hand),
      stockReceived:
        row.stock_received === null || row.stock_received === undefined
          ? null
          : Number(row.stock_received),
      closingStock:
        row.closing_stock === null || row.closing_stock === undefined
          ? null
          : Number(row.closing_stock),
      dataQuality: (row.data_quality as SalesPoint["dataQuality"]) ?? null,
    }));
    const classified = classifyMonths(history);
    const censored = classified.filter((r) => r.monthClass === "censored").length;
    const likelyPartial = classified.filter((r) => r.monthClass === "likely-partial").length;
    censorStats.set(product.id, {
      monthsObserved: classified.length,
      censored,
      likelyPartial,
    });
    allMonths += classified.length;
    allCensored += censored;
  }
  const overallShare =
    allMonths > 0 ? Math.round((allCensored / allMonths) * 100) : 0;

  const sorted: ProductRow[] = products
    .map((product) => {
      const units = totals.get(product.id) ?? 0;
      const stats = censorStats.get(product.id) ?? {
        monthsObserved: 0,
        censored: 0,
        likelyPartial: 0,
      };
      return {
        id: product.id,
        name: product.name,
        code: product.code,
        pic: product.pic_no,
        category: product.category,
        units,
        share: grandTotal > 0 ? (units / grandTotal) * 100 : 0,
        abc: "C" as const,
        monthsObserved: stats.monthsObserved,
        censoredMonths: stats.censored,
        censoredShare:
          stats.monthsObserved > 0
            ? Math.round((stats.censored / stats.monthsObserved) * 100)
            : 0,
        likelyPartialMonths: stats.likelyPartial,
      };
    })
    .sort((a, b) => b.units - a.units);

  let cumulative = 0;
  const rows: ProductRow[] = sorted.map((row) => {
    if (grandTotal === 0) return row;
    cumulative += row.share;
    return {
      ...row,
      abc: cumulative <= 80 ? "A" : cumulative <= 95 ? "B" : "C",
    };
  });

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Products</h1>
          <p className="mt-1 text-sm text-slate-600">
            {products.length} products · {grandTotal.toLocaleString()} units sold · ABC
            ranking by units (A = top 80%, B = next 15%, C = last 5%).
            {allMonths > 0
              ? ` Censoring report: ${allCensored} of ${allMonths.toLocaleString()} product-months censored (${overallShare}%) — demand for those months is estimated, never read as low sales.`
              : ""}
          </p>
        </div>
        <Link
          href="/forecast"
          className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
        >
          Open forecast
        </Link>
      </header>

      {grandTotal === 0 && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
          No sales rows yet. Import the sales file or the clean template from the
          dashboard to rank products.
        </p>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <ProductTable rows={rows} grandTotal={grandTotal} />
      </section>
    </div>
  );
}
