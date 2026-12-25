import { createClient } from "@/lib/supabase/server";
import AnimatedNumber from "@/components/dashboard/animated-number";
import ImportHistory, { type ImportRecord } from "@/components/dashboard/import-history";
import DashboardClient from "@/components/dashboard/dashboard-client";

// Totals are summed in code on every request — never serve from a cache.
export const dynamic = "force-dynamic";

async function sumColumn(
  supabase: Awaited<ReturnType<typeof createClient>>,
  table: string,
): Promise<number> {
  // Supabase caps one response (PostgREST max_rows, 1,000 by default) and a
  // larger range is silently truncated. Ask for the exact count first, then
  // advance by the number of rows actually returned, so the loop cannot stop
  // early and undercount the total.
  const PAGE = 1000;
  const { count, error: countError } = await supabase
    .from(table)
    .select("id", { count: "exact", head: true });
  if (countError) throw new Error(countError.message);
  const expected = count ?? 0;

  let total = 0;
  let from = 0;
  while (from < expected) {
    const { data, error } = await supabase
      .from(table)
      .select("qty")
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const got = data?.length ?? 0;
    if (got === 0) break;
    for (const row of data ?? []) total += Number(row.qty) || 0;
    from += got;
  }
  return total;
}

interface OrderSlice {
  product_id: string;
  kind: string;
  month: string;
  qty: number | string;
}

interface OrderListSplit {
  /** projected + order: what the China list says is planned or placed. */
  plannedProcurement: number;
  /** latest Actual Stock per product, summed — the on-shelf estimate. */
  stockOnHand: number;
}

/**
 * Split the order list into procurement vs stock (audit D-8). The old
 * dashboard added every kind together, which put the China projection next
 * to sales and made the numbers meaningless. projected/order are plans,
 * actual is a monthly stock snapshot per product — different things that
 * must never be added up. For stock, only the LATEST month per product
 * counts; summing every month would count the same shelf several times.
 */
async function splitOrderList(
  supabase: Awaited<ReturnType<typeof createClient>>,
): Promise<OrderListSplit> {
  const PAGE = 1000;
  const { count, error: countError } = await supabase
    .from("order_rows")
    .select("id", { count: "exact", head: true });
  if (countError) throw new Error(countError.message);
  const expected = count ?? 0;

  let plannedProcurement = 0;
  const latestActual = new Map<string, { month: string; qty: number }>();
  let from = 0;
  while (from < expected) {
    const { data, error } = await supabase
      .from("order_rows")
      .select("product_id,kind,month,qty")
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const got = data?.length ?? 0;
    if (got === 0) break;
    for (const row of data as OrderSlice[]) {
      const qty = Number(row.qty) || 0;
      if (row.kind === "projected" || row.kind === "order") {
        plannedProcurement += qty;
      } else if (row.kind === "actual") {
        const month = String(row.month).slice(0, 10);
        const current = latestActual.get(row.product_id);
        if (!current || month > current.month) {
          latestActual.set(row.product_id, { month, qty });
        }
      }
    }
    from += got;
  }
  let stockOnHand = 0;
  for (const entry of latestActual.values()) stockOnHand += entry.qty;
  return { plannedProcurement, stockOnHand };
}

export default async function DashboardPage() {
  const supabase = await createClient();

  // Everything the dashboard shows is computed by code from stored rows.
  let importRecords: ImportRecord[] = [];
  let productCount: number | null = null;
  let salesTotal = 0;
  let orderRowCount: number | null = null;
  let orderSplit: OrderListSplit = { plannedProcurement: 0, stockOnHand: 0 };

  try {
    const [
      { data: imports, error: importsError },
      { count: products, error: productsError },
      sales,
      orderList,
      { count: orderRows, error: orderRowsError },
    ] = await Promise.all([
      supabase
        .from("imports")
        .select("id,kind,file_name,sheets,rows_ok,rows_skipped,total_units,created_at,undone_at")
        .order("created_at", { ascending: false })
        .limit(50),
      supabase.from("products").select("id", { count: "exact", head: true }),
      sumColumn(supabase, "sales_rows"),
      splitOrderList(supabase),
      supabase.from("order_rows").select("id", { count: "exact", head: true }),
    ]);
    if (importsError) throw new Error(importsError.message);
    if (productsError) throw new Error(productsError.message);
    if (orderRowsError) throw new Error(orderRowsError.message);
    importRecords = (imports ?? []) as ImportRecord[];
    productCount = products;
    salesTotal = sales;
    orderSplit = orderList;
    orderRowCount = orderRows;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not load your data.";
    // Postgres code 42P01 = undefined_table: migration 0002 was not run yet.
    const missingTables = /relation .* does not exist|42P01/i.test(message);
    return (
      <section className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
        <h2 className="text-lg font-bold text-amber-900">
          {missingTables ? "One more setup step" : "Could not load your dashboard"}
        </h2>
        <p className="mt-2 text-sm text-amber-800">
          {missingTables
            ? "The import tables are not in your database yet. Run supabase/migrations/0002_imports.sql in the Supabase SQL Editor, then refresh this page."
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

  const hasData = importRecords.some((r) => !r.undone_at);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Dashboard</h1>
        <p className="mt-1 text-sm text-slate-600">
          Import hub and live totals. Everything below is computed by code.
        </p>
      </header>

      {hasData && (
        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-4 text-center shadow-sm">
            <p className="text-xs font-medium uppercase tracking-wide text-teal-700">
              Units sold (24 months)
            </p>
            <AnimatedNumber value={salesTotal} className="mt-1 block text-3xl font-extrabold text-teal-700" />
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 text-center shadow-sm">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Planned procurement
            </p>
            <AnimatedNumber value={orderSplit.plannedProcurement} className="mt-1 block text-3xl font-extrabold" />
            <p className="mt-0.5 text-[11px] text-slate-400">
              China list: projected + ordered
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 text-center shadow-sm">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Stock on hand (order file)
            </p>
            <AnimatedNumber value={orderSplit.stockOnHand} className="mt-1 block text-3xl font-extrabold" />
            <p className="mt-0.5 text-[11px] text-slate-400">
              latest Actual Stock per product
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 text-center shadow-sm">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Products
            </p>
            <AnimatedNumber value={productCount ?? 0} className="mt-1 block text-3xl font-extrabold" />
            {orderRowCount ? (
              <p className="mt-0.5 text-[11px] text-slate-400">
                {orderRowCount.toLocaleString()} order rows
              </p>
            ) : null}
          </div>
        </section>
      )}

      <DashboardClient hasData={hasData} />

      <ImportHistory imports={importRecords} />

      <p className="text-center text-xs text-slate-400">
        Excel import with preview, validation and undo · totals are always computed by code
      </p>
    </div>
  );
}
