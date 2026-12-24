import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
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
  qty: number | string;
}

export default async function ProductsPage() {
  const supabase = await createClient();

  let products: ProductDbRow[] = [];
  let salesRows: SalesDbRow[] = [];
  try {
    [products, salesRows] = await Promise.all([
      fetchAllRows<ProductDbRow>(supabase, "products", "id,name,code,pic_no,category"),
      fetchAllRows<SalesDbRow>(supabase, "sales_rows", "product_id,qty"),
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

  const sorted: ProductRow[] = products
    .map((product) => {
      const units = totals.get(product.id) ?? 0;
      return {
        id: product.id,
        name: product.name,
        code: product.code,
        pic: product.pic_no,
        category: product.category,
        units,
        share: grandTotal > 0 ? (units / grandTotal) * 100 : 0,
        abc: "C" as const,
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
