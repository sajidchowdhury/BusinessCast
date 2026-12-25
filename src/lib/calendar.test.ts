/**
 * Calendar tests (roadmap Phase 3): event resolution for the Eid month
 * shift 2025 → 2028, Ramadan-anchored windows, shutdown windows exposed
 * for Phase 6, the owner-override resolver, the static fallback, and a
 * consistency check that the TS seed mirror never drifts from the SQL
 * seed in migration 0007.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { addDays } from "./dates";
import {
  DEFAULT_CALENDAR_EVENTS,
  DEFAULT_CALENDAR_FALLBACK_PLANNING,
  FESTIVALS,
  demandFestivals,
  durationDays,
  eventYear,
  eventsToFestivals,
  getEvents,
  isMissingTableError,
  nextFestivalOfKind,
  resolveCalendarEvents,
  shutdownWindows,
  type RawCalendarRow,
} from "./festivals";
import { DEFAULT_CALENDAR } from "./calendar-defaults";

const SQL_PATH = new URL("../../supabase/migrations/0007_calendar_events.sql", import.meta.url);

// ---------- helpers ----------

function row(overrides: Partial<RawCalendarRow>): RawCalendarRow {
  return {
    id: "r1",
    owner_id: null,
    region: "BD",
    kind: "eid_fitr",
    name: "Eid-ul-Fitr",
    start_date: "2027-03-10",
    end_date: "2027-03-12",
    demand_relevant: true,
    supply_relevant: false,
    shutdown: false,
    pre_days: 30,
    source: "fixed",
    note: null,
    ...overrides,
  };
}

const PLANNING = {
  eidFitrDate: "2027-03-10",
  eidAzhaDate: "2027-05-17",
  durgaPujaDate: "2027-10-08",
};

// ---------- seed completeness ----------

describe("built-in seed completeness 2025–2028", () => {
  it("has every BD demand kind and three seasons per year", () => {
    for (const year of [2025, 2026, 2027, 2028]) {
      const bd = getEvents(DEFAULT_CALENDAR_EVENTS, { year, region: "BD" });
      const kinds = new Set(bd.map((e) => e.kind));
      for (const kind of [
        "ramadan",
        "eid_fitr",
        "eid_azha",
        "durga_puja",
        "lakshmi_puja",
        "pohela_boishakh",
        "eid_e_miladunnabi",
        "shab_e_barat",
        "ashura",
        "victory_day",
        "independence_day",
        "language_martyrs_day",
        "season",
      ]) {
        expect(kinds.has(kind), `${kind} missing for ${year}`).toBe(true);
      }
      expect(bd.filter((e) => e.kind === "season")).toHaveLength(3);
      expect(bd.length).toBe(15);
    }
  });

  it("has every CN supply kind per year, shutdown where factories close", () => {
    for (const year of [2025, 2026, 2027, 2028]) {
      const cn = getEvents(DEFAULT_CALENDAR_EVENTS, { year, region: "CN" });
      const kinds = new Set(cn.map((e) => e.kind));
      for (const kind of ["cny", "cny_shutdown", "national_day", "labour_day", "mid_autumn"]) {
        expect(kinds.has(kind), `${kind} missing for ${year}`).toBe(true);
      }
      expect(cn.filter((e) => e.shutdown).length).toBeGreaterThanOrEqual(2);
      expect(cn.length).toBe(5);
    }
  });

  it("dates are ISO and end never before start", () => {
    for (const e of DEFAULT_CALENDAR_EVENTS) {
      expect(/^\d{4}-\d{2}-\d{2}$/.test(e.startDate)).toBe(true);
      expect(/^\d{4}-\d{2}-\d{2}$/.test(e.endDate)).toBe(true);
      expect(e.endDate >= e.startDate).toBe(true);
    }
  });
});

// ---------- Eid month shift 2025 → 2028 ----------

describe("Eid-ul-Fitr month shift and Ramadan anchoring", () => {
  it("moves ~11 days earlier per year and into February by 2028", () => {
    const eids = [2025, 2026, 2027, 2028].map(
      (year) =>
        getEvents(DEFAULT_CALENDAR_EVENTS, { year, region: "BD" }).find(
          (e) => e.kind === "eid_fitr",
        )!,
    );
    expect(eids.map((e) => e.startDate)).toEqual([
      "2025-03-31",
      "2026-03-21",
      "2027-03-10",
      "2028-02-26",
    ]);
    // The month shift: 2028 falls in February, not March.
    expect(eids[3].startDate.slice(5, 7)).toBe("02");
  });

  it("anchors every Eid window at its own Ramadan start (pre_days)", () => {
    for (const year of [2025, 2026, 2027, 2028]) {
      const bd = getEvents(DEFAULT_CALENDAR_EVENTS, { year, region: "BD" });
      const eid = bd.find((e) => e.kind === "eid_fitr")!;
      const ramadan = bd.find((e) => e.kind === "ramadan")!;
      const windowStart = addDays(eid.startDate, -eid.preDays);
      expect(windowStart, `${year}: Eid window start == Ramadan start`).toBe(
        ramadan.startDate,
      );
    }
  });

  it("keeps the engine's Festival[] shape over all years", () => {
    const festivals = eventsToFestivals(DEFAULT_CALENDAR_EVENTS);
    expect(festivals).toHaveLength(12); // 3 kinds × 4 years
    expect(festivals[0]).toEqual({ kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2025-03-31" });
    expect(festivals.every((f) => ["eid_fitr", "eid_azha", "durga_puja"].includes(f.kind))).toBe(
      true,
    );
  });
});

// ---------- shutdown windows (Phase 6 dependency) ----------

describe("shutdown windows exposed for Phase 6", () => {
  it("exposes the 2027 Chinese New Year shutdown window exactly", () => {
    const windows = shutdownWindows(DEFAULT_CALENDAR_EVENTS, 2027);
    const cny = windows.find((w) => w.kind === "cny_shutdown")!;
    expect(cny.startDate).toBe("2027-01-25");
    expect(cny.endDate).toBe("2027-02-22");
    expect(cny.shutdown).toBe(true);
  });

  it("contains only CN shutdown events, sorted by start date", () => {
    const windows = shutdownWindows(DEFAULT_CALENDAR_EVENTS);
    expect(windows.length).toBeGreaterThanOrEqual(8);
    expect(windows.every((w) => w.region === "CN" && w.shutdown)).toBe(true);
    const starts = windows.map((w) => w.startDate);
    expect([...starts].sort()).toEqual(starts);
  });

  it("the Eid 2027 sea order deadline sits before the shutdown starts", () => {
    const eid = getEvents(DEFAULT_CALENDAR_EVENTS, { year: 2027, region: "BD" }).find(
      (e) => e.kind === "eid_fitr",
    )!;
    const cny = shutdownWindows(DEFAULT_CALENDAR_EVENTS, 2027).find(
      (w) => w.kind === "cny_shutdown",
    )!;
    // The Eid window is fully inside/after the shutdown: ordering must
    // happen before the shutdown start, months before the festival.
    expect(cny.endDate < eid.startDate).toBe(true);
    expect(eventYear(cny)).toBe(2027);
  });
});

// ---------- owner-override resolver ----------

describe("resolveCalendarEvents override buckets", () => {
  const globals: RawCalendarRow[] = [
    row({ id: "g1", start_date: "2027-03-10", end_date: "2027-03-12" }),
    row({ id: "g2", start_date: "2026-03-21", end_date: "2026-03-23" }),
    row({ id: "g3", kind: "eid_azha", name: "Eid-ul-Azha", start_date: "2027-05-17", end_date: "2027-05-19" }),
  ];

  it("an owner row hides only the global rows of its (region, kind, year) bucket", () => {
    const override: RawCalendarRow = row({
      id: "o1",
      owner_id: "user-1",
      start_date: "2027-03-11", // moved by moon sighting
      end_date: "2027-03-13",
      source: "owner edit",
    });
    const resolved = resolveCalendarEvents([...globals, override]);
    const eid2027 = resolved.find((e) => e.kind === "eid_fitr" && e.startDate === "2027-03-11");
    expect(eid2027?.ownerId).toBe("user-1");
    // The original global date is hidden.
    expect(resolved.some((e) => e.kind === "eid_fitr" && e.startDate === "2027-03-10")).toBe(false);
    // Other years and other kinds are untouched.
    expect(resolved.some((e) => e.kind === "eid_fitr" && e.startDate === "2026-03-21")).toBe(true);
    expect(resolved.some((e) => e.kind === "eid_azha")).toBe(true);
  });

  it("keeps owner rows without a global counterpart (custom events)", () => {
    const custom: RawCalendarRow = row({
      id: "o2",
      owner_id: "user-1",
      kind: "custom",
      name: "District fair",
      start_date: "2027-11-10",
      end_date: "2027-11-12",
    });
    const resolved = resolveCalendarEvents([...globals, custom]);
    expect(resolved.some((e) => e.kind === "custom" && e.startDate === "2027-11-10")).toBe(true);
    // Nothing was hidden because the custom bucket has no global rows.
    expect(resolved.filter((e) => !e.ownerId)).toHaveLength(3);
  });

  it("sorts by start date", () => {
    const resolved = resolveCalendarEvents(globals);
    const starts = resolved.map((e) => e.startDate);
    expect([...starts].sort()).toEqual(starts);
  });
});

// ---------- static fallback and the demand-festival chain ----------

describe("fallback chain (engine behaviour unchanged without the table)", () => {
  it("demandFestivals(null, planning) equals the pre-Phase-3 list exactly", () => {
    expect(demandFestivals(null, PLANNING)).toEqual([
      ...FESTIVALS.filter((f) => f.date < "2027-01-01"),
      { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2027-03-10" },
      { kind: "eid_azha", name: "Eid-ul-Azha", date: "2027-05-17" },
      { kind: "durga_puja", name: "Durga Puja", date: "2027-10-08" },
    ]);
  });

  it("demandFestivals(calendar rows) spans all four years from the DB seed", () => {
    const festivals = demandFestivals(DEFAULT_CALENDAR_EVENTS, PLANNING);
    expect(festivals).toHaveLength(12);
    expect(festivals.map((f) => f.date).every((d) => d >= "2025-01-01" && d <= "2028-12-31")).toBe(
      true,
    );
  });

  it("nextFestivalOfKind picks the next occurrence of that kind", () => {
    const festivals = demandFestivals(DEFAULT_CALENDAR_EVENTS, PLANNING);
    expect(nextFestivalOfKind("eid_azha", "2026-06-01", festivals)?.date).toBe("2027-05-17");
    // Same month across years: the 2025 occurrence is in the past.
    expect(nextFestivalOfKind("eid_fitr", "2025-04-01", festivals)?.date).toBe("2026-03-21");
  });
});

// ---------- misc helpers ----------

describe("duration and error helpers", () => {
  it("durationDays counts inclusive days", () => {
    const ramadan2026 = getEvents(DEFAULT_CALENDAR_EVENTS, { year: 2026, region: "BD" }).find(
      (e) => e.kind === "ramadan",
    )!;
    expect(durationDays(ramadan2026)).toBe(30);
    const cnyWindow2027 = getEvents(DEFAULT_CALENDAR_EVENTS, { year: 2027, region: "CN" }).find(
      (e) => e.kind === "cny_shutdown",
    )!;
    expect(durationDays(cnyWindow2027)).toBe(29);
  });

  it("eventYear keys winter by its start year", () => {
    const winter = DEFAULT_CALENDAR_EVENTS.find(
      (e) => e.kind === "season" && e.startDate === "2026-11-01",
    )!;
    expect(eventYear(winter)).toBe(2026);
    expect(winter.endDate.startsWith("2027")).toBe(true);
  });

  it("isMissingTableError classifies 42P01 / missing relation only", () => {
    expect(isMissingTableError({ message: 'relation "calendar_events" does not exist' })).toBe(true);
    expect(isMissingTableError({ message: "permission denied for table calendar_events" })).toBe(false);
    expect(isMissingTableError(null)).toBe(false);
  });
});

// ---------- SQL ↔ TS seed consistency ----------

describe("migration 0007 seed matches the TS mirror", () => {
  const sql = readFileSync(SQL_PATH, "utf8");

  function parseSqlSeed(): Set<string> {
    const tuples = new Set<string>();
    const re =
      /\(null, '(BD|CN)', '([a-z_]+)', '(?:[^']|'')*', '(\d{4}-\d{2}-\d{2})', '(\d{4}-\d{2}-\d{2})', (true|false), (true|false), (true|false), (\d+),/g;
    for (const m of sql.matchAll(re)) {
      tuples.add(
        [m[1], m[2], m[3], m[4], m[5], m[6], m[7], Number(m[8])].join("|"),
      );
    }
    return tuples;
  }

  function parseTsSeed(): Set<string> {
    const tuples = new Set<string>();
    for (const e of DEFAULT_CALENDAR) {
      tuples.add(
        [
          e.region,
          e.kind,
          e.startDate,
          e.endDate,
          String(e.demandRelevant),
          String(e.supplyRelevant),
          String(e.shutdown),
          e.preDays,
        ].join("|"),
      );
    }
    return tuples;
  }

  it("every SQL seed row exists in the TS mirror and vice versa", () => {
    const sqlTuples = parseSqlSeed();
    const tsTuples = parseTsSeed();
    expect(sqlTuples.size).toBe(80);
    expect(tsTuples.size).toBe(80);
    const onlySql = [...sqlTuples].filter((t) => !tsTuples.has(t));
    const onlyTs = [...tsTuples].filter((t) => !sqlTuples.has(t));
    expect(onlySql).toEqual([]);
    expect(onlyTs).toEqual([]);
  });
});

// ---------- the default export used by pages ----------

describe("DEFAULT_CALENDAR_FALLBACK_PLANNING", () => {
  it("matches the settings defaults so the fallback stays predictable", () => {
    expect(DEFAULT_CALENDAR_FALLBACK_PLANNING).toEqual(PLANNING);
  });
});
