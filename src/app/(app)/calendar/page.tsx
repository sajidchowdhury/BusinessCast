import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import {
  CALENDAR_YEARS,
  DEFAULT_CALENDAR_EVENTS,
  eventsToFestivals,
  getEvents,
  loadCalendarEvents,
  nextFestival,
  type CalendarEvent,
} from "@/lib/festivals";
import { todayISO } from "@/lib/dates";
import CalendarEditor, { type EditorRow } from "./calendar-editor";

export const dynamic = "force-dynamic";

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string }>;
}) {
  const { year: yearParam } = await searchParams;
  const supabase = await createClient();

  const load = await loadCalendarEvents(supabase);
  const usingFallback = load.missing || load.errorMessage !== null || load.events.length === 0;
  const events: CalendarEvent[] = usingFallback ? DEFAULT_CALENDAR_EVENTS : load.events;

  // Default year: the one holding the next upcoming demand festival
  // (the year you are actually planning for), else the running year.
  const today = todayISO();
  const upcoming = nextFestival(today, eventsToFestivals(events));
  const defaultYear = upcoming ? Number(upcoming.date.slice(0, 4)) : Number(today.slice(0, 4));
  const requestedYear = Number(yearParam);
  const year = (CALENDAR_YEARS as readonly number[]).includes(requestedYear)
    ? requestedYear
    : defaultYear;

  const yearEvents = getEvents(events, { year });
  const bd = getEvents(yearEvents.filter((e) => e.region === "BD" && e.demandRelevant));
  const cn = getEvents(yearEvents.filter((e) => e.region === "CN" && e.supplyRelevant));
  const shutdownCount = cn.filter((e) => e.shutdown).length;

  // An owner row that shadows a built-in seed can be reverted; one the owner
  // created from scratch can only be deleted. The editor labels the button
  // accordingly.
  const isOverride = (e: CalendarEvent): boolean =>
    e.ownerId !== null &&
    DEFAULT_CALENDAR_EVENTS.some(
      (g) =>
        g.region === e.region &&
        g.kind === e.kind &&
        g.startDate.slice(0, 4) === e.startDate.slice(0, 4),
    );

  const rows: EditorRow[] = [...bd, ...cn].map((e) => ({
    id: e.id,
    ownerId: e.ownerId,
    isOverride: isOverride(e),
    region: e.region,
    kind: e.kind,
    name: e.name,
    startDate: e.startDate,
    endDate: e.endDate,
    demandRelevant: e.demandRelevant,
    supplyRelevant: e.supplyRelevant,
    shutdown: e.shutdown,
    preDays: e.preDays,
    source: e.source,
    note: e.note,
  }));

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Calendar</h1>
        <p className="mt-1 text-sm text-slate-600">
          Bangladesh demand events and China supply events for {year}. Edit a date
          after the official moon sighting or the State Council announcement —
          edits are saved as your own rows and override the built-in calendar.
        </p>
      </header>

      {usingFallback ? (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          {load.errorMessage && !load.missing
            ? `Could not load the calendar: ${load.errorMessage}. Showing the built-in dates.`
            : "The calendar table is not in your database yet — showing the built-in dates. Run supabase/migrations/0007_calendar_events.sql in the Supabase SQL Editor to edit this calendar."}
        </section>
      ) : null}

      <nav className="flex flex-wrap items-center gap-2" aria-label="Calendar year">
        {CALENDAR_YEARS.map((y) => (
          <Link
            key={y}
            href={`/calendar?year=${y}`}
            className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${
              y === year
                ? "bg-teal-700 text-white"
                : "border border-slate-200 bg-white text-slate-700 hover:border-teal-600"
            }`}
          >
            {y}
            {y === 2027 ? " (planning)" : ""}
          </Link>
        ))}
      </nav>

      <CalendarEditor
        year={year}
        today={today}
        editable={!usingFallback}
        rows={rows}
      />

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold">What this calendar is for</h2>
        <p className="mt-2 text-sm text-slate-600">
          Bangladesh rows are <strong>demand events</strong> — the forecast learns
          its festival windows from them. Ramadan anchors the Eid window at
          Ramadan start instead of a fixed number of days. China rows are{" "}
          <strong>supply events</strong>: {shutdownCount} shutdown window
          {shutdownCount === 1 ? "" : "s"} in {year} tell the order timeline when
          factories are closed, so your sea order deadline lands before the
          Chinese New Year shutdown, not inside it.
        </p>
      </section>
    </div>
  );
}
