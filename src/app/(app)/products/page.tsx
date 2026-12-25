import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { classifyMonths } from "@/lib/forecast/imputation";
import type { SalesPoint } from "@/lib/forecast/engine";
import ProductTable, { type ProductRow } from "./product-table";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

interface ProductDbRow {
  id: string;
  name: string;
  code: string | null;
  pic_no: string | null;
  category: string | null;
  units_sold: number | string | null;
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

/**
 * Sales rows for a set of products only. The Products screen used to load
 * every sales row in the database to rank the catalogue; now it loads the
 * rows behind the visible page (~50 products x 24 months = 2 round trips).
 */
async function fetchSalesFor(
  supabase: Awaited<ReturnType<typeof createClient>>,
  ids: string[],
): Promise<SalesDbRow[]> {
  if (ids.length === 0) return [];
  const PAGE = 1000;
  const { count, error: countError } = await supabase
    .from("sales_rows")
    .select("id", { count: "exact", head: true })
    .in("product_id", ids);
  if (countError) throw new Error(countError.message);

  const out: SalesDbRow[] = [];
  let from = 0;
  while (from < (count ?? 0)) {
    const { data, error } = await supabase
      .from("sales_rows")
      .select(
        "product_id,month,qty,stockout,stock_on_hand,stock_received,closing_stock,data_quality",
      )
      .in("product_id", ids)
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const got = data?.length ?? 0;
    if (got === 0) break;
    out.push(...(data as SalesDbRow[]));
    from += got;
  }
  return out;
}

function setupNotice(title: string, body: string) {
  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
      <h1 className="text-lg font-bold text-amber-900">{title}</h1>
      <p className="mt-2 text-sm text-amber-800">{body}</p>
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

export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; q?: string; sort?: string }>;
}) {
  const { page: pageParam, q, sort } = await searchParams;
  const supabase = await createClient();

  const search = (q ?? "").trim().toLowerCase();
  const sortKey = sort === "name" ? "name" : "units";
  const requestedPage = Math.max(1, Number(pageParam) || 1);

  // 1. The catalogue with its unit totals — one query. products is small
  //    (hundreds of rows); it was the 12k sales rows that made this slow.
  let products: ProductDbRow[] = [];
  try {
    const { data, error } = await supabase
      .from("products")
      .select("id,name,code,pic_no,category,units_sold")
      .order("units_sold", { ascending: false, nullsFirst: false })
      .order("name", { ascending: true });
    if (error) throw error;
    products = (data ?? []) as ProductDbRow[];
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not load products.";
    if (/units_sold|42703/i.test(message)) {
      return setupNotice(
        "One more setup step",
        "Product totals need migration 0010_product_units.sql. Run it in the Supabase SQL Editor, then refresh — the Products screen loads in two queries instead of paging through every sales row.",
      );
    }
    return setupNotice("Could not load products", message);
  }

  const grandTotal = products.reduce((t, p) => t + (Number(p.units_sold) || 0), 0);

  // ABC by cumulative share of units, over the whole catalogue and in unit
  // order — so a product's class does not change as you page.
  let cumulative = 0;
  const all: ProductRow[] = products.map((p) => {
    const units = Number(p.units_sold) || 0;
    const share = grandTotal > 0 ? (units / grandTotal) * 100 : 0;
    cumulative += share;
    return {
      id: p.id,
      name: p.name,
      code: p.code,
      pic: p.pic_no,
      category: p.category,
      units,
      share,
      abc: grandTotal > 0 ? (cumulative <= 80 ? "A" : cumulative <= 95 ? "B" : "C") : "C",
      monthsObserved: 0,
      censoredMonths: 0,
      censoredShare: 0,
      likelyPartialMonths: 0,
    };
  });

  const filtered = search
    ? all.filter(
        (r) =>
          r.name.toLowerCase().includes(search) ||
          (r.code ?? "").toLowerCase().includes(search) ||
          (r.category ?? "").toLowerCase().includes(search),
      )
    : all;

  if (sortKey === "name") filtered.sort((a, b) => a.name.localeCompare(b.name));

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const page = Math.min(requestedPage, pages);
  const slice = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  // 2. Censoring stats for the visible page only.
  let salesRows: SalesDbRow[] = [];
  try {
    salesRows = await fetchSalesFor(
      supabase,
      slice.map((r) => r.id),
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not load sales rows.";
    if (/relation .* does not exist|42P01/i.test(message)) {
      return setupNotice(
        "Import data is not ready",
        "The import tables are not in your database yet. Run migrations 0002-0004 in the Supabase SQL Editor, then refresh this page.",
      );
    }
    return setupNotice("Could not load sales rows", message);
  }

  const salesByProduct = new Map<string, SalesDbRow[]>();
  for (const row of salesRows) {
    const list = salesByProduct.get(row.product_id) ?? [];
    list.push(row);
    salesByProduct.set(row.product_id, list);
  }

  let allMonths = 0;
  let allCensored = 0;
  for (const row of slice) {
    const history: SalesPoint[] = (salesByProduct.get(row.id) ?? []).map((r) => ({
      month: String(r.month).slice(0, 7),
      qty: Number(r.qty) || 0,
      stockout: Boolean(r.stockout),
      stockOnHand:
        r.stock_on_hand === null || r.stock_on_hand === undefined
          ? null
          : Number(r.stock_on_hand),
      stockReceived:
        r.stock_received === null || r.stock_received === undefined
          ? null
          : Number(r.stock_received),
      closingStock:
        r.closing_stock === null || r.closing_stock === undefined
          ? null
          : Number(r.closing_stock),
      dataQuality: (r.data_quality as SalesPoint["dataQuality"]) ?? null,
    }));
    const classified = classifyMonths(history);
    const censored = classified.filter((r) => r.monthClass === "censored").length;
    row.monthsObserved = classified.length;
    row.censoredMonths = censored;
    row.censoredShare =
      classified.length > 0 ? Math.round((censored / classified.length) * 100) : 0;
    row.likelyPartialMonths = classified.filter((r) => r.monthClass === "likely-partial").length;
    allMonths += classified.length;
    allCensored += censored;
  }
  const overallShare = allMonths > 0 ? Math.round((allCensored / allMonths) * 100) : 0;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Products</h1>
          <p className="mt-1 text-sm text-slate-600">
            {all.length.toLocaleString()} products · {grandTotal.toLocaleString()} units sold ·
            ABC ranking by units (A = top 80%, B = next 15%, C = last 5%).
            {allMonths > 0
              ? ` Censoring on this page: ${allCensored} of ${allMonths.toLocaleString()} product-months (${overallShare}%) — demand for those months is estimated, never read as low sales.`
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
        <ProductTable
          rows={slice}
          grandTotal={grandTotal}
          total={filtered.length}
          page={page}
          pages={pages}
          search={search}
          sort={sortKey}
        />
      </section>
    </div>
  );
}
