import { createClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { settingsFromRow } from "@/lib/settings";
import { leadTimeReport, type PurchaseOrderLite } from "@/lib/forecast/in-transit";
import type { PurchaseMode } from "@/lib/import/purchase-parser";
import SettingsForm from "./settings-form";
import PurchaseOrdersCard from "./purchase-orders";
import Link from "next/link";

export const dynamic = "force-dynamic";

interface PORow {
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

function ModeReportBlock({ mode, report }: { mode: PurchaseMode; report: ReturnType<typeof leadTimeReport>["sea"] }) {
  const label = mode === "sea" ? "Sea" : "Air";
  return (
    <div className="rounded-lg border border-slate-200 p-3">
      <p className="text-sm font-semibold text-slate-700">{label}</p>
      {report.avgDays === null ? (
        <p className="mt-1 text-xs text-slate-500">
          No completed {mode} orders yet. The setting assumes{" "}
          <strong>{report.settingDays} days</strong> — the report learns from your orders and
          only shows what they say; it never changes the setting.
        </p>
      ) : (
        <>
          <p className="mt-1 text-xs text-slate-600">
            Your last {report.samples.length} completed {mode} order
            {report.samples.length === 1 ? "" : "s"} averaged{" "}
            <strong className="text-teal-700">{Math.round(report.avgDays)} days</strong>{" "}
            from order to arrival (setting: {report.settingDays}).
            {report.avgDays > report.settingDays && (
              <span className="text-amber-700"> Your orders run later than assumed.</span>
            )}
            {report.avgDays < report.settingDays * 0.8 && (
              <span className="text-teal-700"> Your orders run earlier than assumed.</span>
            )}
          </p>
          <ul className="mt-2 space-y-0.5 text-[11px] text-slate-500">
            {report.samples.map((s, i) => (
              <li key={i}>
                {s.ref ?? "(no ref)"}: {s.orderDate} → {s.receivedDate} ({s.days} days)
              </li>
            ))}
          </ul>
        </>
      )}
      {report.skippedInvalid > 0 && (
        <p className="mt-1 text-[11px] text-amber-700">
          {report.skippedInvalid} order{report.skippedInvalid === 1 ? "" : "s"} skipped —
          received before ordered (data entry error).
        </p>
      )}
    </div>
  );
}

export default async function SettingsPage() {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("business_settings")
    .select("*")
    .maybeSingle();

  if (error) {
    const missing = /relation .* does not exist|42P01|42703/i.test(error.message);
    return (
      <section className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
        <h1 className="text-lg font-bold text-amber-900">
          {missing ? "One more setup step" : "Could not load settings"}
        </h1>
        <p className="mt-2 text-sm text-amber-800">
          {missing
            ? "The settings table is not in your database yet. Run supabase/migrations/0005_settings.sql in the Supabase SQL Editor, then refresh this page."
            : error.message}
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

  const settings = settingsFromRow(data);

  // Lead-time learning report (Phase 2): completed purchase orders vs the
  // Settings days. Report-only — it never overwrites the user's numbers.
  let poRows: PORow[] = [];
  let poUnavailable = false;
  try {
    poRows = await fetchAllRows<PORow>(
      supabase,
      "purchase_orders",
      "product_id,ref,qty,mode,order_date,ship_date,eta_date,received_date,status",
    );
  } catch {
    poUnavailable = true; // 0008 not applied yet — the card explains it.
  }
  const pos: PurchaseOrderLite[] = poRows.map((row) => ({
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
  }));
  const leadTimes = leadTimeReport(pos, {
    seaShippingDays: settings.seaShippingDays,
    airShippingDays: settings.airShippingDays,
  });
  const hasPOs = pos.length > 0;

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <p className="mt-1 text-sm text-slate-600">
          Forecast assumptions, festival dates and the order timeline. Changes apply to
          every forecast immediately.
        </p>
      </header>

      <SettingsForm initial={settings} />

      {hasPOs && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold">Lead times your orders actually took</h2>
          <p className="mt-1 text-xs text-slate-500">
            From completed purchase orders. The report only shows the numbers — your
            settings stay exactly as you set them.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <ModeReportBlock mode="sea" report={leadTimes.sea} />
            <ModeReportBlock mode="air" report={leadTimes.air} />
          </div>
        </section>
      )}

      <PurchaseOrdersCard />
      {poUnavailable && (
        <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
          Saving purchase orders needs one more migration. Run
          supabase/migrations/0008_purchase_orders.sql in the Supabase SQL Editor, then
          refresh this page.
        </p>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold">Current stock (opening stock now)</h2>
        <p className="mt-1 text-xs text-slate-500">
          The dated stock count moved to the Planner screen, right under the buy
          sheet it feeds — update the shelf count there and the plan picks it up
          immediately.
        </p>
        <Link
          href="/planner"
          className="mt-3 inline-block rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
        >
          Open the Planner
        </Link>
      </section>
    </div>
  );
}
