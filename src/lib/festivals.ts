/**
 * Festival dates used by the Event & Holiday Engine and the forecast.
 *
 * 2027 dates come from the business brief. 2025-2026 dates are the announced
 * Bangladesh dates (timeanddate / The Daily Star), used only to learn the
 * festival index from history. The 2027 dates can be overridden in Settings.
 */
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

/** Festival dates that can be edited in Settings (the 2027 planning year). */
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
