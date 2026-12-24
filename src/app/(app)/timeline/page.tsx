import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { settingsFromRow } from "@/lib/settings";
import { nextFestival, type FestivalKind } from "@/lib/festivals";
import { todayISO } from "@/lib/dates";
import { buildTimeline } from "@/lib/timeline";

export const dynamic = "force-dynamic";

export default async function TimelinePage() {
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
          {missing ? "One more setup step" : "Could not load the timeline"}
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
  const today = todayISO();
  const festivals: Array<{ kind: FestivalKind; name: string; date: string }> = [
    { kind: "eid_fitr", name: "Eid-ul-Fitr", date: settings.eidFitrDate },
    { kind: "eid_azha", name: "Eid-ul-Azha", date: settings.eidAzhaDate },
    { kind: "durga_puja", name: "Durga Puja", date: settings.durgaPujaDate },
  ];
  const target = nextFestival(today, festivals);

  if (!target) {
    return (
      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <h1 className="text-lg font-bold">No upcoming festival</h1>
        <p className="mt-2 text-sm text-slate-600">
          Add a future festival date in Settings to plan the order timeline.
        </p>
      </section>
    );
  }

  const plan = buildTimeline(target.date, today, settings);
  const badge =
    plan.status === "Late"
      ? "bg-rose-50 text-rose-700 ring-1 ring-rose-200"
      : plan.status === "Urgent"
        ? "bg-amber-50 text-amber-700 ring-1 ring-amber-200"
        : "bg-teal-50 text-teal-700 ring-1 ring-teal-200";

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Timeline</h1>
          <p className="mt-1 text-sm text-slate-600">
            Work backwards from <strong>{target.name}</strong> ({target.date}) using the
            lead times in Settings.
          </p>
        </div>
        <Link
          href={`/forecast?festival=${target.kind}`}
          className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          See order quantities
        </Link>
      </header>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center gap-3">
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${badge}`}>
            {plan.status}
          </span>
          <p className="text-sm text-slate-600">
            Order by <strong>{plan.orderDate}</strong> ·{" "}
            {plan.daysToOrder >= 0
              ? `${plan.daysToOrder} days from today`
              : `${Math.abs(plan.daysToOrder)} days overdue`}
            . Stock ready {plan.stockReadyDate}.
          </p>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold">Order and delivery plan</h2>
        <ol className="relative mt-5 space-y-6 border-l border-slate-200 pl-6">
          {plan.steps.map((step) => (
            <li key={step.label} className="relative">
              <span className="absolute -left-[31px] top-1 h-3 w-3 rounded-full bg-teal-500 ring-4 ring-white" />
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {step.label}
              </p>
              <p className="mt-0.5 text-sm font-semibold text-slate-800">{step.date}</p>
              <p className="mt-0.5 text-xs text-slate-500">{step.note}</p>
            </li>
          ))}
        </ol>
      </section>

      <p className="text-xs text-slate-500">
        China factory closures and Bangladesh public holidays are not applied yet; the
        Event &amp; Holiday Engine will skip them automatically.
      </p>
    </div>
  );
}
