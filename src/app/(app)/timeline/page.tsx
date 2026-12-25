import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { settingsFromRow } from "@/lib/settings";
import {
  DEFAULT_CALENDAR_EVENTS,
  demandFestivals,
  loadCalendarEvents,
  shutdownWindows,
  type Festival,
} from "@/lib/festivals";
import { todayISO } from "@/lib/dates";
import { buildTimeline, type ModeChain, type ShutdownWindow } from "@/lib/timeline";

export const dynamic = "force-dynamic";

const MAX_FESTIVALS = 6;

const badgeClass: Record<ModeChain["status"], string> = {
  Late: "bg-rose-50 text-rose-700 ring-1 ring-rose-200",
  Urgent: "bg-amber-50 text-amber-700 ring-1 ring-amber-200",
  "On time": "bg-teal-50 text-teal-700 ring-1 ring-teal-200",
};

function Countdown({ days }: { days: number }) {
  return (
    <span className="text-xs text-slate-500">
      {days >= 0 ? `in ${days} day${days === 1 ? "" : "s"}` : `${Math.abs(days)} day${days === -1 ? "" : "s"} overdue`}
    </span>
  );
}

function ChainRow({ chain }: { chain: ModeChain }) {
  return (
    <div className="grid gap-2 border-t border-slate-100 py-3 first:border-t-0 sm:grid-cols-[7rem_1fr_auto] sm:items-center">
      <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
        {chain.mode === "sea" ? "By sea" : "By air"}
      </span>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="text-sm font-semibold text-slate-800">
          Order by {chain.orderDate}
        </span>
        <Countdown days={chain.daysToOrder} />
        {chain.shutdownShiftDays > 0 && (
          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 ring-1 ring-amber-200">
            {chain.shutdownShiftDays} days earlier — factory closure
          </span>
        )}
      </div>
      <span className={`justify-self-start rounded-full px-3 py-1 text-xs font-semibold sm:justify-self-end ${badgeClass[chain.status]}`}>
        {chain.status}
      </span>
    </div>
  );
}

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

  // Festivals from the resolved calendar (global seed + owner overrides);
  // the static-2025 + settings-2027 list is the fallback when 0007 is not run.
  const calendar = await loadCalendarEvents(supabase);
  const events = calendar.events.length > 0 ? calendar.events : DEFAULT_CALENDAR_EVENTS;
  const festivals: Festival[] = demandFestivals(
    calendar.events.length > 0 ? calendar.events : null,
    settings,
  );

  // China factory closures (Phase 3 seed): CNY, Golden Weeks — any year,
  // because an order window can cross a year boundary.
  const shutdowns: ShutdownWindow[] = shutdownWindows(events).map((e) => ({
    name: e.name,
    startDate: e.startDate,
    endDate: e.endDate,
  }));

  const upcoming = festivals
    .filter((f) => f.date > today)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, MAX_FESTIVALS);

  if (upcoming.length === 0) {
    return (
      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <h1 className="text-lg font-bold">No upcoming festival</h1>
        <p className="mt-2 text-sm text-slate-600">
          Add a future festival date on the Calendar screen to plan the order
          timeline.
        </p>
      </section>
    );
  }

  const plans = upcoming.map((festival) => ({
    festival,
    plan: buildTimeline(festival.date, today, settings, shutdowns),
  }));

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Timeline</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-600">
            Work backwards from each festival to two order-by dates — sea and air —
            using the lead times in Settings. When the production window overlaps a
            Chinese factory closure (Chinese New Year, Golden Weeks), the order-by
            date is pulled earlier and flagged; the tool will not pretend Chinese
            factories work through their New Year.
          </p>
        </div>
        <Link
          href="/settings"
          className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          Lead-time settings
        </Link>
      </header>

      {calendar.missing && (
        <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
          The calendar table is not in your database yet, so the built-in dates are
          shown. Run supabase/migrations/0007_calendar_events.sql to edit them.
        </p>
      )}

      {plans.map(({ festival, plan }) => (
        <section
          key={`${festival.kind}-${festival.date}`}
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold">
                {festival.name}{" "}
                <span className="font-normal text-slate-500">· {festival.date}</span>
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Goods on the shelf by {plan.stockReadyDate}. Sea order first — it is
                the cheap default; air is the late fallback.
              </p>
            </div>
            <span className={`rounded-full px-3 py-1 text-xs font-semibold ${badgeClass[plan.status]}`}>
              {plan.status}
            </span>
          </div>

          <div className="mt-3">
            <ChainRow chain={plan.chains.sea} />
            <ChainRow chain={plan.chains.air} />
          </div>

          {(plan.chains.sea.warnings.length > 0 || plan.chains.air.warnings.length > 0) && (
            <div className="mt-2 space-y-2">
              {[plan.chains.sea, plan.chains.air]
                .flatMap((c) => c.warnings)
                .map((w, i) => (
                  <p
                    key={`${w.shutdownName}-${w.windowStart}-${i}`}
                    className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800"
                  >
                    {w.message}
                  </p>
                ))}
            </div>
          )}

          <details className="mt-3">
            <summary className="cursor-pointer text-xs font-semibold text-slate-600">
              Show both step-by-step chains
            </summary>
            <div className="mt-3 grid gap-6 lg:grid-cols-2">
              {[plan.chains.sea, plan.chains.air].map((chain) => (
                <div key={chain.mode}>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    {chain.mode === "sea" ? "Sea chain" : "Air chain"}
                  </p>
                  <ol className="relative mt-3 space-y-4 border-l border-slate-200 pl-5">
                    {chain.steps.map((step) => (
                      <li key={step.label} className="relative">
                        <span className="absolute -left-[26px] top-1 h-2.5 w-2.5 rounded-full bg-teal-500 ring-4 ring-white" />
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                          {step.label}
                        </p>
                        <p className="text-sm font-semibold text-slate-800">{step.date}</p>
                        <p className="text-xs text-slate-500">{step.note}</p>
                      </li>
                    ))}
                  </ol>
                </div>
              ))}
            </div>
          </details>

          <div className="mt-4">
            <Link
              href={`/forecast?festival=${festival.kind}`}
              className="text-xs font-medium text-teal-700 hover:text-teal-800"
            >
              See order quantities for {festival.name} →
            </Link>
          </div>
        </section>
      ))}

      <p className="text-xs text-slate-500">
        Order-by dates come from your own Settings (production, customs, stock-ready,
        sea and air days). Closure windows come from the Calendar screen and move the
        deadlines earlier, never later.
      </p>
    </div>
  );
}
