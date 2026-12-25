"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import type { BusinessSettings } from "@/lib/settings";

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="text-sm font-medium text-slate-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

const inputClass =
  "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-100";

export default function SettingsForm({ initial }: { initial: BusinessSettings }) {
  const router = useRouter();
  const [s, setS] = useState<BusinessSettings>(initial);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function set<K extends keyof BusinessSettings>(key: K, value: BusinessSettings[K]) {
    setS((prev) => ({ ...prev, [key]: value }));
    setSaved(false);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("Your session expired — sign in and try again.");

      const { error: dbError } = await supabase.from("business_settings").upsert(
        {
          owner_id: user.id,
          safety_stock_days: Number(s.safetyStockDays),
          festival_window_days: Number(s.festivalWindowDays),
          growth_percent: Number(s.growthPercent),
          stock_ready_days: Number(s.stockReadyDays),
          production_days: Number(s.productionDays),
          customs_days: Number(s.customsDays),
          sea_shipping_days: Number(s.seaShippingDays),
          air_shipping_days: Number(s.airShippingDays),
          deposit_percent: Number(s.depositPercent),
          eid_fitr_date: s.eidFitrDate,
          eid_azha_date: s.eidAzhaDate,
          durga_puja_date: s.durgaPujaDate,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "owner_id" },
      );
      if (dbError) throw new Error(dbError.message);
      setSaved(true);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Saving failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-5">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold">Forecast</h2>
        <p className="mt-1 text-xs text-slate-500">
          These three numbers drive the festival forecast. The base demand and festival
          index are always learned from your sales history.
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <Field label="Safety stock (days)" hint="Extra days of base demand added to the order.">
            <input
              type="number"
              min={0}
              max={90}
              step={1}
              value={s.safetyStockDays}
              onChange={(e) => set("safetyStockDays", Number(e.target.value))}
              className={inputClass}
            />
          </Field>
          <Field label="Festival window (days)" hint="The pre-festival period the index learns from.">
            <input
              type="number"
              min={7}
              max={120}
              step={1}
              value={s.festivalWindowDays}
              onChange={(e) => set("festivalWindowDays", Number(e.target.value))}
              className={inputClass}
            />
          </Field>
          <Field label="Growth (%)" hint="Optional uplift or slowdown applied to the forecast.">
            <input
              type="number"
              min={-50}
              max={100}
              step={0.5}
              value={s.growthPercent}
              onChange={(e) => set("growthPercent", Number(e.target.value))}
              className={inputClass}
            />
          </Field>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold">Festival dates</h2>
        <p className="mt-1 text-xs text-slate-500">
          The 2027 planning dates. Adjust them after the official moon sighting; the
          forecast and timeline update immediately.
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <Field label="Eid-ul-Fitr">
            <input
              type="date"
              value={s.eidFitrDate}
              onChange={(e) => set("eidFitrDate", e.target.value)}
              className={inputClass}
            />
          </Field>
          <Field label="Eid-ul-Azha">
            <input
              type="date"
              value={s.eidAzhaDate}
              onChange={(e) => set("eidAzhaDate", e.target.value)}
              className={inputClass}
            />
          </Field>
          <Field label="Durga Puja">
            <input
              type="date"
              value={s.durgaPujaDate}
              onChange={(e) => set("durgaPujaDate", e.target.value)}
              className={inputClass}
            />
          </Field>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold">Order timeline</h2>
        <p className="mt-1 text-xs text-slate-500">
          These numbers work backwards from each festival to two order-by dates — one
          for sea, one for air — and Chinese factory closures from the Calendar pull
          those dates earlier when they collide.
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field
            label="Stock ready (days)"
            hint="Goods must be on the shelf this many days before the festival."
          >
            <input
              type="number"
              min={0}
              max={120}
              step={1}
              value={s.stockReadyDays}
              onChange={(e) => set("stockReadyDays", Number(e.target.value))}
              className={inputClass}
            />
          </Field>
          <Field
            label="Production (days)"
            hint="Factory time from confirmed order to goods ready to leave China."
          >
            <input
              type="number"
              min={0}
              max={180}
              step={1}
              value={s.productionDays}
              onChange={(e) => set("productionDays", Number(e.target.value))}
              className={inputClass}
            />
          </Field>
          <Field
            label="Customs (days)"
            hint="Port clearance and inland delivery after arrival in Bangladesh."
          >
            <input
              type="number"
              min={0}
              max={60}
              step={1}
              value={s.customsDays}
              onChange={(e) => set("customsDays", Number(e.target.value))}
              className={inputClass}
            />
          </Field>
          <Field
            label="Sea shipping (days)"
            hint="China → Chittagong by vessel; sets the sea order-by date. Around 35 is realistic — the old default of 20 was optimistic. Also the baseline the PO lead-time report compares against."
          >
            <input
              type="number"
              min={0}
              max={180}
              step={1}
              value={s.seaShippingDays}
              onChange={(e) => set("seaShippingDays", Number(e.target.value))}
              className={inputClass}
            />
          </Field>
          <Field
            label="Air shipping (days)"
            hint="China → Dhaka by plane — the fast, expensive fallback; sets the air order-by date."
          >
            <input
              type="number"
              min={0}
              max={90}
              step={1}
              value={s.airShippingDays}
              onChange={(e) => set("airShippingDays", Number(e.target.value))}
              className={inputClass}
            />
          </Field>
          <Field label="Deposit (%)">
            <input
              type="number"
              min={0}
              max={100}
              step={1}
              value={s.depositPercent}
              onChange={(e) => set("depositPercent", Number(e.target.value))}
              className={inputClass}
            />
          </Field>
        </div>
      </section>

      {error && (
        <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>
      )}
      {saved && (
        <p className="rounded-lg bg-teal-50 p-3 text-sm text-teal-800">
          Saved. The forecast and timeline now use these settings.
        </p>
      )}

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={busy}
          className="rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? "Saving..." : "Save settings"}
        </button>
        <p className="text-xs text-slate-500">
          Tip: mark stockout months in the import template so the forecast does not
          mistake a stockout for low demand.
        </p>
      </div>
    </form>
  );
}
