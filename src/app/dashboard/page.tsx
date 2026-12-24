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
  let total = 0;
  let from = 0;
  for (;;) {
    const { data, error } = await supabase
      .from(table)
      .select("qty")
      .range(from, from + 4999);
    if (error) return total;
    for (const row of data ?? []) total += Number(row.qty) || 0;
    if (!data || data.length < 5000) break;
    from += 5000;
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
  const [{ data: imports }, { count: productCount }, salesTotal, ordersTotal, { count: orderRowCount }] =
    await Promise.all([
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

  const importRecords = (imports ?? []) as ImportRecord[];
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
