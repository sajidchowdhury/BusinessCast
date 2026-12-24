"use client";

import { useState } from "react";
import ImportWizard from "./import-wizard";

/**
 * The upload cards on the dashboard. When the business has no data yet this
 * is the hero of an otherwise blank dashboard; afterwards it shrinks into a
 * compact strip.
 */
export default function DashboardClient({ hasData }: { hasData: boolean }) {
  const [wizard, setWizard] = useState<"sales" | "orders" | null>(null);

  const card = (kind: "sales" | "orders") => {
    const isSales = kind === "sales";
    return (
      <button
        key={kind}
        type="button"
        onClick={() => setWizard(kind)}
        className={`group rounded-2xl border-2 border-dashed p-6 text-left transition hover:shadow-md ${
          isSales
            ? "border-teal-300 bg-teal-50/50 hover:border-teal-400 hover:bg-teal-50"
            : "border-indigo-300 bg-indigo-50/50 hover:border-indigo-400 hover:bg-indigo-50"
        }`}
      >
        <div
          className={`flex h-10 w-10 items-center justify-center rounded-xl text-lg font-bold ${
            isSales ? "bg-teal-100 text-teal-800" : "bg-indigo-100 text-indigo-800"
          }`}
        >
          {isSales ? "24M" : "6S"}
        </div>
        <p className={`mt-2 font-semibold ${isSales ? "text-teal-800" : "text-indigo-800"}`}>
          {isSales ? "Upload sales file" : "Upload order list"}
        </p>
        <p className="mt-1 text-xs leading-relaxed text-slate-500">
          {isSales
            ? "Month-wise sales (.xls). 24 months, one row per product — parsed, validated and previewed before anything is saved."
            : "Yearly order list (.xlsx). 6 sheets, Projected / Order / Will Receive / Actual — duplicates flagged for your decision."}
        </p>
        <span
          className={`mt-3 inline-block rounded-lg px-3 py-1.5 text-xs font-semibold text-white ${
            isSales ? "bg-teal-700 group-hover:bg-teal-800" : "bg-indigo-700 group-hover:bg-indigo-800"
          }`}
        >
          Choose file
        </span>
      </button>
    );
  };

  return (
    <>
      <section className={hasData ? "mt-6 grid gap-3 sm:grid-cols-2" : "mt-8"}>
        {!hasData ? (
          <div className="animate-rise-in rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
            <h2 className="text-xl font-bold tracking-tight">
              Let&apos;s bring in your data
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-slate-600">
              Your dashboard starts empty. Upload the two Excel files you already
              use — the month-wise sales export and the yearly order list. You
              will see a preview, every problem row, and the totals before
              anything is saved.
            </p>
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              {card("sales")}
              {card("orders")}
            </div>
          </div>
        ) : (
          <>
            {card("sales")}
            {card("orders")}
          </>
        )}
      </section>

      <ImportWizard kind="sales" open={wizard === "sales"} onClose={() => setWizard(null)} />
      <ImportWizard kind="orders" open={wizard === "orders"} onClose={() => setWizard(null)} />
    </>
  );
}
