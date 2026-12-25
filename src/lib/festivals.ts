/**
 * Festival dates used by the Event & Holiday Engine and the forecast.
 *
 * 2027 dates come from the business brief. 2025-2026 dates are the announced
 * Bangladesh dates (timeanddate / The Daily Star), used only to learn the
 * festival index from history. The 2027 dates can be overridden in Settings.
 *
 * Phase 3 (roadmap): the calendar is DB-backed via the calendar_events
 * table (migration 0007) — global seed rows plus owner overrides. The
 * static list below stays as the fallback for offline runs and tests; a
 * consistency test keeps the two in sync.
 */
import {
  DEFAULT_CALENDAR,
  DEMAND_FESTIVAL_KINDS,
  type StaticCalendarEvent,
} from "./calendar-defaults";

export { DEMAND_FESTIVAL_KINDS, ISLAMIC_KINDS, CALENDAR_YEARS } from "./calendar-defaults";

import type { createClient } from "./supabase/server";

/** Server Supabase client (same shape as lib/supabase/fetch-all.ts). */
type Client = Awaited<ReturnType<typeof createClient>>;

export type FestivalKind = "eid_fitr" | "eid_azha" | "durga_puja";

export interface Festival {
  kind: FestivalKind;
  name: string;
  date: string; // YYYY-MM-DD
}

export const FESTIVAL_NAMES: Record<FestivalKind, string> = {
  eid_fitr: "Eid-ul-Fitr",
  eid_azha: "Eid-ul-Azha",
  durga_puja: "Durga Puja",
};

export const FESTIVALS: Festival[] = [
  { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2025-03-31" },
  { kind: "eid_azha", name: "Eid-ul-Azha", date: "2025-06-07" },
  { kind: "durga_puja", name: "Durga Puja", date: "2025-09-30" },
  { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2026-03-21" },
  { kind: "eid_azha", name: "Eid-ul-Azha", date: "2026-05-27" },
  { kind: "durga_puja", name: "Durga Puja", date: "2026-10-19" },
  { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2027-03-10" },
  { kind: "eid_azha", name: "Eid-ul-Azha", date: "2027-05-17" },
  { kind: "durga_puja", name: "Durga Puja", date: "2027-10-08" },
];

/** Superseded by calendar rows (0007); kept for tests and the settings fallback. */
export const PLANNING_FESTIVALS: Record<FestivalKind, string> = {
  eid_fitr: "2027-03-10",
  eid_azha: "2027-05-17",
  durga_puja: "2027-10-08",
};

/** All festivals strictly after `today`, earliest first. */
export function upcomingFestivals(today: string, dates: Festival[] = FESTIVALS): Festival[] {
  return dates
    .filter((f) => f.date > today)
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** The next festival after `today`, or null when the calendar is exhausted. */
export function nextFestival(today: string, dates: Festival[] = FESTIVALS): Festival | null {
  return upcomingFestivals(today, dates)[0] ?? null;
}

export { daysBetween } from "./dates";

// ============================================================
// Calendar events (migration 0007): DB-backed with static fallback
// ============================================================

export type CalendarRegion = "BD" | "CN";

export interface CalendarEvent {
  id: string | null; // null when synthesized from the static fallback
  ownerId: string | null; // null = global seed row, string = owner row
  region: CalendarRegion;
  kind: string;
  name: string;
  startDate: string;
  endDate: string;
  demandRelevant: boolean;
  supplyRelevant: boolean;
  shutdown: boolean;
  preDays: number;
  source: string | null;
  note: string | null;
}

/** Shape of a calendar_events row as Supabase returns it. */
export interface RawCalendarRow {
  id: string;
  owner_id: string | null;
  region: string;
  kind: string;
  name: string;
  start_date: string;
  end_date: string;
  demand_relevant: boolean;
  supply_relevant: boolean;
  shutdown: boolean;
  pre_days: number;
  source: string | null;
  note: string | null;
}

function toRegion(value: string): CalendarRegion {
  return value === "CN" ? "CN" : "BD";
}

function rowToEvent(row: RawCalendarRow): CalendarEvent {
  return {
    id: row.id,
    ownerId: row.owner_id,
    region: toRegion(row.region),
    kind: row.kind,
    name: row.name,
    startDate: String(row.start_date).slice(0, 10),
    endDate: String(row.end_date).slice(0, 10),
    demandRelevant: Boolean(row.demand_relevant),
    supplyRelevant: Boolean(row.supply_relevant),
    shutdown: Boolean(row.shutdown),
    preDays: Number(row.pre_days) || 0,
    source: row.source,
    note: row.note,
  };
}

export function staticEventToEvent(s: StaticCalendarEvent): CalendarEvent {
  return {
    id: null,
    ownerId: null,
    region: s.region,
    kind: s.kind,
    name: s.name,
    startDate: s.startDate,
    endDate: s.endDate,
    demandRelevant: s.demandRelevant,
    supplyRelevant: s.supplyRelevant,
    shutdown: s.shutdown,
    preDays: s.preDays,
    source: s.source,
    note: s.note,
  };
}

/** The built-in seed as CalendarEvents (fallback when 0007 is not run yet). */
export const DEFAULT_CALENDAR_EVENTS: CalendarEvent[] =
  DEFAULT_CALENDAR.map(staticEventToEvent);

/** Calendar year of an event, keyed by its start_date. */
export function eventYear(event: CalendarEvent): number {
  return Number(event.startDate.slice(0, 4));
}

/**
 * Override bucket: owner rows replace global rows of the same
 * (region, kind, calendar year of start_date). The year — not start_date
 * alone — is the key, because moving a date after moon sighting IS the
 * edit and would otherwise lose the linkage.
 */
function bucketKey(event: CalendarEvent): string {
  return `${event.region}|${event.kind}|${eventYear(event)}`;
}

/**
 * Pure resolver (no DB): global rows + owner rows → visible events.
 * An owner row in a bucket hides every global row of that bucket; owner
 * rows without a global counterpart (custom events) are kept as-is.
 */
export function resolveCalendarEvents(rows: RawCalendarRow[]): CalendarEvent[] {
  const events = rows.map(rowToEvent);
  const owner = events.filter((e) => e.ownerId);
  const ownerBuckets = new Set(owner.map(bucketKey));
  const global = events.filter((e) => !e.ownerId && !ownerBuckets.has(bucketKey(e)));
  return [...global, ...owner].sort(
    (a, b) =>
      a.startDate.localeCompare(b.startDate) ||
      a.region.localeCompare(b.region) ||
      a.kind.localeCompare(b.kind),
  );
}

/** Filter resolved events by year and/or region, sorted by start date. */
export function getEvents(
  events: CalendarEvent[],
  opts?: { year?: number; region?: CalendarRegion },
): CalendarEvent[] {
  return events
    .filter(
      (e) =>
        (opts?.year === undefined || eventYear(e) === opts.year) &&
        (opts?.region === undefined || e.region === opts.region),
    )
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
}

/** Inclusive length of an event in days. */
export function durationDays(event: CalendarEvent): number {
  const ms =
    Date.parse(`${event.endDate}T00:00:00Z`) - Date.parse(`${event.startDate}T00:00:00Z`);
  return Math.round(ms / 86400000) + 1;
}

/** Map calendar events to the engine's Festival list (default: the 3 scored kinds). */
export function eventsToFestivals(
  events: CalendarEvent[],
  kinds: readonly string[] = DEMAND_FESTIVAL_KINDS,
): Festival[] {
  return events
    .filter((e) => e.region === "BD" && e.demandRelevant && kinds.includes(e.kind))
    .map((e) => ({
      kind: e.kind as FestivalKind,
      name: e.name,
      date: e.startDate,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * China shutdown windows for Phase 6 (sea/air order timeline), sorted by
 * start date; optionally restricted to one calendar year.
 */
export function shutdownWindows(
  events: CalendarEvent[],
  year?: number,
): CalendarEvent[] {
  return events
    .filter(
      (e) =>
        e.shutdown &&
        e.region === "CN" &&
        (year === undefined || eventYear(e) === year),
    )
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
}

/** True when the error is "the table is not in the database yet" (42P01/42703). */
export function isMissingTableError(error: { message: string } | null | undefined): boolean {
  return !!error && /relation .* does not exist|42P01|42703/i.test(error.message);
}

export interface CalendarLoad {
  events: CalendarEvent[];
  /** true when migration 0007 has not been run (caller shows the fallback). */
  missing: boolean;
  /** non-missing error message, if any. */
  errorMessage: string | null;
}

/**
 * Load the resolved calendar (global seed rows + the owner's overrides).
 * Never throws: callers fall back to DEFAULT_CALENDAR_EVENTS.
 */
export async function loadCalendarEvents(supabase: Client): Promise<CalendarLoad> {
  const { data, error } = await supabase.from("calendar_events").select("*");
  if (!error && Array.isArray(data)) {
    return { events: resolveCalendarEvents(data as RawCalendarRow[]), missing: false, errorMessage: null };
  }
  return {
    events: [],
    missing: isMissingTableError(error),
    errorMessage: error?.message ?? "calendar_events returned no data",
  };
}

/** Settings dates used by the fallback path (the 2027 planning year). */
export interface PlanningDates {
  eidFitrDate: string;
  eidAzhaDate: string;
  durgaPujaDate: string;
}

/** Planning dates used when the settings row does not exist yet (mirror of settings defaults). */
export const DEFAULT_CALENDAR_FALLBACK_PLANNING: PlanningDates = {
  eidFitrDate: "2027-03-10",
  eidAzhaDate: "2027-05-17",
  durgaPujaDate: "2027-10-08",
};

/**
 * The demand-festival list the forecast consumes, with the exact fallback
 * chain: DB calendar rows when present and non-empty; otherwise the same
 * list the app used before Phase 3 (static 2025-2026 + settings 2027).
 * The engine's Festival[] shape is unchanged — behaviour stays identical
 * when the table is missing.
 */
export function demandFestivals(
  events: CalendarEvent[] | null,
  planning: PlanningDates,
): Festival[] {
  if (events && events.length > 0) return eventsToFestivals(events);
  return [
    ...FESTIVALS.filter((f) => f.date < "2027-01-01"),
    { kind: "eid_fitr", name: "Eid-ul-Fitr", date: planning.eidFitrDate },
    { kind: "eid_azha", name: "Eid-ul-Azha", date: planning.eidAzhaDate },
    { kind: "durga_puja", name: "Durga Puja", date: planning.durgaPujaDate },
  ];
}

/**
 * Server-side one-call version for pages: load + fallback chain.
 */
export async function loadDemandFestivals(
  supabase: Parameters<typeof loadCalendarEvents>[0],
  planning: PlanningDates,
): Promise<Festival[]> {
  const load = await loadCalendarEvents(supabase);
  return demandFestivals(load.events.length > 0 ? load.events : null, planning);
}

/**
 * Next upcoming occurrence of one festival kind (the forecast selector
 * picks a kind, not a year). Falls back to the most recent occurrence
 * when none is ahead of `today`.
 */
export function nextFestivalOfKind(
  kind: FestivalKind,
  today: string,
  festivals: Festival[],
): Festival | null {
  const upcoming = festivals
    .filter((f) => f.kind === kind && f.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (upcoming.length > 0) return upcoming[0];
  const past = festivals
    .filter((f) => f.kind === kind)
    .sort((a, b) => a.date.localeCompare(b.date));
  return past[past.length - 1] ?? null;
}
