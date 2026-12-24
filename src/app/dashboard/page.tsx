import { redirect } from "next/navigation";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";
import SignOutButton from "@/components/sign-out-button";
import AnimatedNumber from "@/components/dashboard/animated-number";
import ImportHistory, { type ImportRecord } from "@/components/dashboard/import-history";
import DashboardClient from "@/components/dashboard/dashboard-client";
import type { Business } from "@/lib/types";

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

export default async function DashboardPage() {
  if (!isSupabaseConfigured) {
    return (
      <main className="flex min-h-screen items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <h1 className="text-xl font-bold tracking-tight">
            Supabase is not configured
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            See <code className="rounded bg-slate-100 px-1">docs/SUPABASE_SETUP.md</code>{" "}
            and add your keys to{" "}
            <code className="rounded bg-slate-100 px-1">.env.local</code>.
          </p>
        </div>
      </main>
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: business } = await supabase
    .from("businesses")
    .select("*")
    .eq("owner_id", user.id)
    .maybeSingle();
  if (!business) redirect("/business-setup");
  const b = business as Business;

  // Everything the dashboard shows is computed by code from stored rows.
  let importRecords: ImportRecord[] = [];
  let productCount: number | null = null;
  let salesTotal = 0;
  let ordersTotal = 0;
  let orderRowCount: number | null = null;

  try {
    const [
      { data: imports, error: importsError },
      { count: products, error: productsError },
      sales,
      orders,
      { count: orderRows, error: orderRowsError },
    ] = await Promise.all([
      supabase
        .from("imports")
        .select("id,kind,file_name,sheets,rows_ok,rows_skipped,total_units,created_at,undone_at")
        .order("created_at", { ascending: false })
        .limit(50),
      supabase.from("products").select("id", { count: "exact", head: true }),
      sumColumn(supabase, "sales_rows"),
      sumColumn(supabase, "order_rows"),
      supabase.from("order_rows").select("id", { count: "exact", head: true }),
    ]);
    if (importsError) throw new Error(importsError.message);
    if (productsError) throw new Error(productsError.message);
    if (orderRowsError) throw new Error(orderRowsError.message);
    importRecords = (imports ?? []) as ImportRecord[];
    productCount = products;
    salesTotal = sales;
    ordersTotal = orders;
    orderRowCount = orderRows;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not load your data.";
    // Postgres code 42P01 = undefined_table: migration 0002 was not run yet.
    const missingTables = /relation .* does not exist|42P01/i.test(message);
    return (
      <main className="mx-auto max-w-3xl p-4 sm:p-6">
        <header className="flex items-center justify-between py-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{b.name}</h1>
            <p className="text-sm text-slate-600">
              Import hub · signed in as {user.email}
            </p>
          </div>
          <SignOutButton />
        </header>
        <section className="mt-8 rounded-2xl border border-amber-200 bg-amber-50 p-6">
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
      </main>
    );
  }

  const hasData = importRecords.some((r) => !r.undone_at);

  return (
    <main className="mx-auto max-w-3xl p-4 sm:p-6">
      <header className="flex items-center justify-between py-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{b.name}</h1>
          <p className="text-sm text-slate-600">
            Import hub · signed in as {user.email}
          </p>
        </div>
        <SignOutButton />
      </header>

      {hasData && (
        <section className="mt-2 grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-4 text-center shadow-sm">
            <p className="text-xs font-medium uppercase tracking-wide text-teal-700">
              Units sold (24 months)
            </p>
            <AnimatedNumber value={salesTotal} className="mt-1 block text-3xl font-extrabold text-teal-700" />
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 text-center shadow-sm">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Products
            </p>
            <AnimatedNumber value={productCount ?? 0} className="mt-1 block text-3xl font-extrabold" />
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 text-center shadow-sm">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Order-list units
            </p>
            <AnimatedNumber value={ordersTotal} className="mt-1 block text-3xl font-extrabold" />
            {orderRowCount ? (
              <p className="mt-0.5 text-[11px] text-slate-400">
                {orderRowCount.toLocaleString()} rows
              </p>
            ) : null}
          </div>
        </section>
      )}

      <DashboardClient hasData={hasData} />

      <ImportHistory imports={importRecords} />

      <p className="mt-6 text-center text-xs text-slate-400">
        Step 2 of the build guide · Excel import with preview, validation and undo ·
        totals are always computed by code
      </p>
    </main>
  );
}
