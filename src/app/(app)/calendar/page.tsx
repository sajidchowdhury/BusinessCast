import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { settingsFromRow } from "@/lib/settings";
import { daysBetween, type FestivalKind } from "@/lib/festivals";
import { todayISO } from "@/lib/dates";

export const dynamic = "force-dynamic";

export default async function CalendarPage() {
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
          {missing ? "One more setup step" : "Could not load the calendar"}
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
  const festivals: Array<{ kind: FestivalKind; name: string; date: string; note: string }> = [
    {
      kind: "eid_fitr",
      name: "Eid-ul-Fitr",
      date: settings.eidFitrDate,
      note: "The biggest sales window of the year.",
    },
    {
      kind: "eid_azha",
      name: "Eid-ul-Azha",
      date: settings.eidAzhaDate,
      note: "Second festival window; cattle-market related demand.",
    },
    {
      kind: "durga_puja",
      name: "Durga Puja",
      date: settings.durgaPujaDate,
      note: "Puja demand in the Hindu community.",
    },
  ];

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Calendar</h1>
        <p className="mt-1 text-sm text-slate-600">
          Festival dates for the 2027 planning year. Edit them in Settings after the
          official moon sighting.
        </p>
      </header>

      <div className="grid gap-4 sm:grid-cols-3">
        {festivals.map((festival) => {
          const days = daysBetween(today, festival.date);
          return (
            <div
              key={festival.kind}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <p className="text-xs font-semibold uppercase tracking-wide text-teal-700">
                {festival.name}
              </p>
              <p className="mt-2 text-2xl font-bold tracking-tight">{festival.date}</p>
              <p className="mt-1 text-sm text-slate-600">
                {days > 0
                  ? `${days} days left`
                  : days === 0
                    ? "Today"
                    : `${Math.abs(days)} days ago`}
              </p>
              <p className="mt-2 text-xs text-slate-500">{festival.note}</p>
              <Link
                href={`/forecast?festival=${festival.kind}`}
                className="mt-4 inline-block text-xs font-semibold text-teal-700 hover:underline"
              >
                Forecast this festival →
              </Link>
            </div>
          );
        })}
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold">Event &amp; Holiday Engine</h2>
        <p className="mt-2 text-sm text-slate-600">
          China factory closures and Bangladesh public holidays will be added here so
          the order timeline can skip closed days automatically. The current timeline
          uses calendar days only.
        </p>
      </section>
    </div>
  );
}
