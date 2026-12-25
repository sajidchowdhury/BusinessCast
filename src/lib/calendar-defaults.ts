/**
 * Static mirror of the calendar_events seed in
 * supabase/migrations/0007_calendar_events.sql.
 *
 * Used when the calendar table is not migrated yet (offline / tests /
 * first run) so the calendar screen and the festival countdown still
 * work. A consistency test compares this list against the SQL seed row
 * by row, so the two can never drift apart silently.
 *
 * Dates: Islamic dates follow the announced BD calendar (2025-2026) or
 * astronomy (2027-2028) — source says which; confirm after moon
 * sighting. China 2027/2028 rest days await the State Council
 * announcement (due late 2026 / late 2027).
 */
export type CalendarRegion = "BD" | "CN";

export interface StaticCalendarEvent {
  region: CalendarRegion;
  kind: string;
  name: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD (inclusive)
  demandRelevant: boolean;
  supplyRelevant: boolean;
  shutdown: boolean;
  preDays: number;
  source: string;
  note: string;
}

/** The three festival kinds the forecast engine scores today. */
export const DEMAND_FESTIVAL_KINDS = ["eid_fitr", "eid_azha", "durga_puja"] as const;

/** Islamic kinds depend on moon sighting — the calendar screen shows the hint. */
export const ISLAMIC_KINDS = [
  "ramadan",
  "eid_fitr",
  "eid_azha",
  "eid_e_miladunnabi",
  "shab_e_barat",
  "ashura",
] as const;

/** Years covered by the seed and the year switcher. */
export const CALENDAR_YEARS = [2025, 2026, 2027, 2028] as const;

export const DEFAULT_CALENDAR: StaticCalendarEvent[] = [
  // ---------------- Bangladesh 2025 ----------------
  { region: "BD", kind: "language_martyrs_day", name: "Language Martyrs' Day", startDate: "2025-02-21", endDate: "2025-02-21", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 3, source: "fixed", note: "Shaheed Dibosh, Feb 21 every year." },
  { region: "BD", kind: "shab_e_barat", name: "Shab-e-Barat", startDate: "2025-02-15", endDate: "2025-02-15", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 7, source: "announced", note: "Night of forgiveness; modest retail bump." },
  { region: "BD", kind: "independence_day", name: "Independence Day", startDate: "2025-03-26", endDate: "2025-03-26", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 3, source: "fixed", note: "Mar 26 every year." },
  { region: "BD", kind: "ramadan", name: "Ramadan", startDate: "2025-03-02", endDate: "2025-03-30", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 0, source: "announced", note: "Fasting month; shopping builds through it. The Eid window starts here, not a fixed N days before Eid." },
  { region: "BD", kind: "eid_fitr", name: "Eid-ul-Fitr", startDate: "2025-03-31", endDate: "2025-04-02", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 29, source: "announced", note: "Biggest sales window of the year; pre_days = days back to Ramadan start, so the window anchors at Ramadan start." },
  { region: "BD", kind: "eid_azha", name: "Eid-ul-Azha", startDate: "2025-06-07", endDate: "2025-06-09", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 14, source: "announced", note: "Qurbani-related demand (cattle markets, clothing)." },
  { region: "BD", kind: "pohela_boishakh", name: "Pohela Boishakh", startDate: "2025-04-14", endDate: "2025-04-14", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 14, source: "fixed", note: "Bengali New Year, Apr 14 every year." },
  { region: "BD", kind: "ashura", name: "Ashura", startDate: "2025-07-06", endDate: "2025-07-06", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 3, source: "announced", note: "10 Muharram." },
  { region: "BD", kind: "durga_puja", name: "Durga Puja", startDate: "2025-09-30", endDate: "2025-10-02", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 14, source: "announced", note: "Maha Ashtami to Bijoya Dashami; Hindu community demand." },
  { region: "BD", kind: "eid_e_miladunnabi", name: "Eid-e-Miladunnabi", startDate: "2025-09-05", endDate: "2025-09-05", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 7, source: "announced", note: "12 Rabi-ul-Awwal." },
  { region: "BD", kind: "lakshmi_puja", name: "Lakshmi Puja", startDate: "2025-10-06", endDate: "2025-10-06", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 7, source: "announced", note: "Ashwin Purnima, one week after Bijoya." },
  { region: "BD", kind: "victory_day", name: "Victory Day", startDate: "2025-12-16", endDate: "2025-12-16", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 3, source: "fixed", note: "Dec 16 every year." },
  { region: "BD", kind: "season", name: "Summer", startDate: "2025-03-01", endDate: "2025-05-31", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 0, source: "fixed", note: "Season marker for season × festival separation (Phase 5). Boundaries approximate and editable." },
  { region: "BD", kind: "season", name: "Monsoon", startDate: "2025-06-01", endDate: "2025-10-31", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 0, source: "fixed", note: "Season marker." },
  { region: "BD", kind: "season", name: "Winter", startDate: "2025-11-01", endDate: "2026-02-28", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 0, source: "fixed", note: "Season marker. Winter spans the new year; keyed by its start year." },
  // ---------------- Bangladesh 2026 ----------------
  { region: "BD", kind: "language_martyrs_day", name: "Language Martyrs' Day", startDate: "2026-02-21", endDate: "2026-02-21", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 3, source: "fixed", note: "" },
  { region: "BD", kind: "shab_e_barat", name: "Shab-e-Barat", startDate: "2026-02-04", endDate: "2026-02-04", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 7, source: "expected", note: "Astronomy-based; confirm after moon sighting." },
  { region: "BD", kind: "independence_day", name: "Independence Day", startDate: "2026-03-26", endDate: "2026-03-26", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 3, source: "fixed", note: "" },
  { region: "BD", kind: "ramadan", name: "Ramadan", startDate: "2026-02-19", endDate: "2026-03-20", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 0, source: "announced", note: "BD calendar: starts Feb 19, 30 fasting days." },
  { region: "BD", kind: "eid_fitr", name: "Eid-ul-Fitr", startDate: "2026-03-21", endDate: "2026-03-23", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 30, source: "announced", note: "Expected Mar 21 after 30 days of Ramadan; window starts at Ramadan start (Feb 19)." },
  { region: "BD", kind: "pohela_boishakh", name: "Pohela Boishakh", startDate: "2026-04-14", endDate: "2026-04-14", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 14, source: "fixed", note: "" },
  { region: "BD", kind: "eid_azha", name: "Eid-ul-Azha", startDate: "2026-05-27", endDate: "2026-05-29", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 14, source: "announced", note: "" },
  { region: "BD", kind: "ashura", name: "Ashura", startDate: "2026-06-26", endDate: "2026-06-26", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 3, source: "expected", note: "Confirm after moon sighting." },
  { region: "BD", kind: "durga_puja", name: "Durga Puja", startDate: "2026-10-19", endDate: "2026-10-21", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 14, source: "announced", note: "BD-listed puja days; Bijoya immersion around Oct 21." },
  { region: "BD", kind: "eid_e_miladunnabi", name: "Eid-e-Miladunnabi", startDate: "2026-08-26", endDate: "2026-08-26", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 7, source: "expected", note: "Confirm after moon sighting." },
  { region: "BD", kind: "lakshmi_puja", name: "Lakshmi Puja", startDate: "2026-10-25", endDate: "2026-10-25", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 7, source: "expected", note: "Confirm locally." },
  { region: "BD", kind: "victory_day", name: "Victory Day", startDate: "2026-12-16", endDate: "2026-12-16", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 3, source: "fixed", note: "" },
  { region: "BD", kind: "season", name: "Summer", startDate: "2026-03-01", endDate: "2026-05-31", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 0, source: "fixed", note: "" },
  { region: "BD", kind: "season", name: "Monsoon", startDate: "2026-06-01", endDate: "2026-10-31", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 0, source: "fixed", note: "" },
  { region: "BD", kind: "season", name: "Winter", startDate: "2026-11-01", endDate: "2027-02-28", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 0, source: "fixed", note: "" },
  // ---------------- Bangladesh 2027 (planning year) ----------------
  { region: "BD", kind: "language_martyrs_day", name: "Language Martyrs' Day", startDate: "2027-02-21", endDate: "2027-02-21", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 3, source: "fixed", note: "" },
  { region: "BD", kind: "shab_e_barat", name: "Shab-e-Barat", startDate: "2027-01-24", endDate: "2027-01-24", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 7, source: "expected", note: "Confirm after moon sighting." },
  { region: "BD", kind: "independence_day", name: "Independence Day", startDate: "2027-03-26", endDate: "2027-03-26", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 3, source: "fixed", note: "" },
  { region: "BD", kind: "ramadan", name: "Ramadan", startDate: "2027-02-08", endDate: "2027-03-09", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 0, source: "expected", note: "Astronomy-based; confirm after moon sighting. Eid shopping starts here." },
  { region: "BD", kind: "eid_fitr", name: "Eid-ul-Fitr", startDate: "2027-03-10", endDate: "2027-03-12", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 30, source: "announced", note: "From the business brief; confirm after moon sighting. Window starts at Ramadan start (Feb 8). Sea orders must leave China before the CNY shutdown window." },
  { region: "BD", kind: "pohela_boishakh", name: "Pohela Boishakh", startDate: "2027-04-14", endDate: "2027-04-14", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 14, source: "fixed", note: "" },
  { region: "BD", kind: "eid_azha", name: "Eid-ul-Azha", startDate: "2027-05-17", endDate: "2027-05-19", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 14, source: "expected", note: "Confirm after moon sighting." },
  { region: "BD", kind: "ashura", name: "Ashura", startDate: "2027-06-15", endDate: "2027-06-15", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 3, source: "expected", note: "Confirm after moon sighting." },
  { region: "BD", kind: "durga_puja", name: "Durga Puja", startDate: "2027-10-08", endDate: "2027-10-10", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 14, source: "expected", note: "Ashtami around Oct 8, Bijoya Oct 9-10." },
  { region: "BD", kind: "eid_e_miladunnabi", name: "Eid-e-Miladunnabi", startDate: "2027-08-16", endDate: "2027-08-16", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 7, source: "expected", note: "Confirm after moon sighting." },
  { region: "BD", kind: "lakshmi_puja", name: "Lakshmi Puja", startDate: "2027-10-15", endDate: "2027-10-15", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 7, source: "expected", note: "Confirm locally." },
  { region: "BD", kind: "victory_day", name: "Victory Day", startDate: "2027-12-16", endDate: "2027-12-16", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 3, source: "fixed", note: "" },
  { region: "BD", kind: "season", name: "Summer", startDate: "2027-03-01", endDate: "2027-05-31", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 0, source: "fixed", note: "" },
  { region: "BD", kind: "season", name: "Monsoon", startDate: "2027-06-01", endDate: "2027-10-31", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 0, source: "fixed", note: "" },
  { region: "BD", kind: "season", name: "Winter", startDate: "2027-11-01", endDate: "2028-02-29", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 0, source: "fixed", note: "" },
  // ---------------- Bangladesh 2028 ----------------
  { region: "BD", kind: "language_martyrs_day", name: "Language Martyrs' Day", startDate: "2028-02-21", endDate: "2028-02-21", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 3, source: "fixed", note: "" },
  { region: "BD", kind: "shab_e_barat", name: "Shab-e-Barat", startDate: "2028-01-13", endDate: "2028-01-13", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 7, source: "expected", note: "Confirm after moon sighting." },
  { region: "BD", kind: "independence_day", name: "Independence Day", startDate: "2028-03-26", endDate: "2028-03-26", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 3, source: "fixed", note: "" },
  { region: "BD", kind: "ramadan", name: "Ramadan", startDate: "2028-01-28", endDate: "2028-02-25", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 0, source: "expected", note: "Confirm after moon sighting." },
  { region: "BD", kind: "eid_fitr", name: "Eid-ul-Fitr", startDate: "2028-02-26", endDate: "2028-02-28", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 29, source: "expected", note: "Confirm after moon sighting; window starts at Ramadan start (Jan 28)." },
  { region: "BD", kind: "pohela_boishakh", name: "Pohela Boishakh", startDate: "2028-04-14", endDate: "2028-04-14", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 14, source: "fixed", note: "" },
  { region: "BD", kind: "eid_azha", name: "Eid-ul-Azha", startDate: "2028-05-05", endDate: "2028-05-07", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 14, source: "expected", note: "Confirm after moon sighting." },
  { region: "BD", kind: "ashura", name: "Ashura", startDate: "2028-06-04", endDate: "2028-06-04", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 3, source: "expected", note: "Confirm after moon sighting." },
  { region: "BD", kind: "durga_puja", name: "Durga Puja", startDate: "2028-09-26", endDate: "2028-09-28", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 14, source: "expected", note: "Ashtami around Sep 26." },
  { region: "BD", kind: "eid_e_miladunnabi", name: "Eid-e-Miladunnabi", startDate: "2028-08-05", endDate: "2028-08-05", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 7, source: "expected", note: "Confirm after moon sighting." },
  { region: "BD", kind: "lakshmi_puja", name: "Lakshmi Puja", startDate: "2028-10-04", endDate: "2028-10-04", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 7, source: "expected", note: "Confirm locally." },
  { region: "BD", kind: "victory_day", name: "Victory Day", startDate: "2028-12-16", endDate: "2028-12-16", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 3, source: "fixed", note: "" },
  { region: "BD", kind: "season", name: "Summer", startDate: "2028-03-01", endDate: "2028-05-31", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 0, source: "fixed", note: "" },
  { region: "BD", kind: "season", name: "Monsoon", startDate: "2028-06-01", endDate: "2028-10-31", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 0, source: "fixed", note: "" },
  { region: "BD", kind: "season", name: "Winter", startDate: "2028-11-01", endDate: "2029-02-28", demandRelevant: true, supplyRelevant: false, shutdown: false, preDays: 0, source: "fixed", note: "" },
  // ---------------- China 2025 ----------------
  { region: "CN", kind: "labour_day", name: "Labour Day Golden Week", startDate: "2025-05-01", endDate: "2025-05-05", demandRelevant: false, supplyRelevant: true, shutdown: true, preDays: 0, source: "official", note: "Factories close; some workers take extended breaks around it." },
  { region: "CN", kind: "cny", name: "Chinese New Year", startDate: "2025-01-29", endDate: "2025-02-04", demandRelevant: false, supplyRelevant: true, shutdown: false, preDays: 0, source: "official", note: "Festival day Jan 29; official rest days Jan 28 - Feb 4." },
  { region: "CN", kind: "cny_shutdown", name: "Chinese New Year shutdown window", startDate: "2025-01-17", endDate: "2025-02-14", demandRelevant: false, supplyRelevant: true, shutdown: true, preDays: 0, source: "estimated", note: "Factories empty roughly 12 days before to 16 days after the festival day (the 2027 planning pattern applied backwards); workers leave days earlier. Confirm per supplier." },
  { region: "CN", kind: "mid_autumn", name: "Mid-Autumn Festival", startDate: "2025-10-06", endDate: "2025-10-06", demandRelevant: false, supplyRelevant: true, shutdown: false, preDays: 0, source: "official", note: "Merged into the National Day Golden Week in 2025." },
  { region: "CN", kind: "national_day", name: "National Day Golden Week", startDate: "2025-10-01", endDate: "2025-10-08", demandRelevant: false, supplyRelevant: true, shutdown: true, preDays: 0, source: "official", note: "Ports congested around it; plan shipments before Oct 1." },
  // ---------------- China 2026 ----------------
  { region: "CN", kind: "labour_day", name: "Labour Day Golden Week", startDate: "2026-05-01", endDate: "2026-05-05", demandRelevant: false, supplyRelevant: true, shutdown: true, preDays: 0, source: "expected", note: "State Council announcement due late 2025." },
  { region: "CN", kind: "cny", name: "Chinese New Year", startDate: "2026-02-17", endDate: "2026-02-23", demandRelevant: false, supplyRelevant: true, shutdown: false, preDays: 0, source: "official", note: "Festival day Feb 17; official rest days Feb 15-23 (adjusted workday Feb 14)." },
  { region: "CN", kind: "cny_shutdown", name: "Chinese New Year shutdown window", startDate: "2026-02-05", endDate: "2026-03-05", demandRelevant: false, supplyRelevant: true, shutdown: true, preDays: 0, source: "estimated", note: "12 days before to 16 days after the festival day; confirm per supplier." },
  { region: "CN", kind: "mid_autumn", name: "Mid-Autumn Festival", startDate: "2026-09-25", endDate: "2026-09-25", demandRelevant: false, supplyRelevant: true, shutdown: false, preDays: 0, source: "official", note: "Sep 25-27 break, separate from Golden Week 2026." },
  { region: "CN", kind: "national_day", name: "National Day Golden Week", startDate: "2026-10-01", endDate: "2026-10-07", demandRelevant: false, supplyRelevant: true, shutdown: true, preDays: 0, source: "official", note: "7 days in 2026 (Mid-Autumn is separate)." },
  // ---------------- China 2027 (planning year) ----------------
  { region: "CN", kind: "labour_day", name: "Labour Day Golden Week", startDate: "2027-05-01", endDate: "2027-05-05", demandRelevant: false, supplyRelevant: true, shutdown: true, preDays: 0, source: "expected", note: "State Council announcement due late 2026." },
  { region: "CN", kind: "cny", name: "Chinese New Year", startDate: "2027-02-06", endDate: "2027-02-13", demandRelevant: false, supplyRelevant: true, shutdown: false, preDays: 0, source: "expected", note: "Festival day Feb 6 (Sat); rest days expected Feb 5-13. State Council announces late 2026." },
  { region: "CN", kind: "cny_shutdown", name: "Chinese New Year shutdown window", startDate: "2027-01-25", endDate: "2027-02-22", demandRelevant: false, supplyRelevant: true, shutdown: true, preDays: 0, source: "planning", note: "Roadmap planning window: about Jan 25 - Feb 22. Sea orders for Eid-ul-Fitr 2027 must be produced and shipped BEFORE this window starts." },
  { region: "CN", kind: "mid_autumn", name: "Mid-Autumn Festival", startDate: "2027-09-15", endDate: "2027-09-15", demandRelevant: false, supplyRelevant: true, shutdown: false, preDays: 0, source: "expected", note: "Confirm with the 2027 announcement." },
  { region: "CN", kind: "national_day", name: "National Day Golden Week", startDate: "2027-10-01", endDate: "2027-10-07", demandRelevant: false, supplyRelevant: true, shutdown: true, preDays: 0, source: "expected", note: "Expected Oct 1-7." },
  // ---------------- China 2028 ----------------
  { region: "CN", kind: "labour_day", name: "Labour Day Golden Week", startDate: "2028-05-01", endDate: "2028-05-05", demandRelevant: false, supplyRelevant: true, shutdown: true, preDays: 0, source: "expected", note: "" },
  { region: "CN", kind: "cny", name: "Chinese New Year", startDate: "2028-01-26", endDate: "2028-02-01", demandRelevant: false, supplyRelevant: true, shutdown: false, preDays: 0, source: "expected", note: "Festival day Jan 26; rest days expected around it." },
  { region: "CN", kind: "cny_shutdown", name: "Chinese New Year shutdown window", startDate: "2028-01-14", endDate: "2028-02-11", demandRelevant: false, supplyRelevant: true, shutdown: true, preDays: 0, source: "estimated", note: "12 days before to 16 days after the festival day; confirm per supplier." },
  { region: "CN", kind: "mid_autumn", name: "Mid-Autumn Festival", startDate: "2028-10-03", endDate: "2028-10-03", demandRelevant: false, supplyRelevant: true, shutdown: false, preDays: 0, source: "expected", note: "Likely merged into the National Day Golden Week." },
  { region: "CN", kind: "national_day", name: "National Day Golden Week", startDate: "2028-10-01", endDate: "2028-10-07", demandRelevant: false, supplyRelevant: true, shutdown: true, preDays: 0, source: "expected", note: "" },
];
