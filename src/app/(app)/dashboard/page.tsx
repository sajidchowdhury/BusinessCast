import { createClient } from "@/lib/supabase/server";
import ImportHistory, { type ImportRecord } from "@/components/dashboard/import-history";
import DashboardClient from "@/components/dashboard/dashboard-client";
import PurchaseOrdersImport from "@/components/dashboard/purchase-orders-import";
import PurchaseOrdersCard from "@/app/(app)/settings/purchase-orders";

// The dashboard is an import hub, not a report. It used to sum every sales row
// and every order row on each request — ~30 paginated round trips for a
// 24-month catalogue — which is why it took seconds to appear. Totals live
// where they are cheap now: Products and Forecast.
export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const supabase = await createClient();

  let importRecords: ImportRecord[] = [];
  try {
    const { data, error } = await supabase
      .from("imports")
      .select("id,kind,file_name,sheets,rows_ok,rows_skipped,total_units,created_at,undone_at")
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw new Error(error.message);
    importRecords = (data ?? []) as ImportRecord[];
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
          Import hub. Bring sales, orders and stock in, then check the history below.
        </p>
      </header>

      <DashboardClient hasData={hasData} />

      <PurchaseOrdersImport />

      <PurchaseOrdersCard />

      <ImportHistory imports={importRecords} />

      <p className="text-center text-xs text-slate-400">
        Excel import with preview, validation and undo
      </p>
    </div>
  );
}
