import { describe, expect, it } from "vitest";
import type { Festival } from "../festivals";
import {
  buildSeasonIndex,
  dampedTrend,
  festivalWindows,
  seasonValue,
  windowMonthKeys,
} from "./season";
import type { SalesPoint } from "./engine";

function monthSeq(start: string, count: number): string[] {
  const [y, m] = start.split("-").map(Number);
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const date = new Date(Date.UTC(y, m - 1 + i, 1));
    out.push(`${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

function series(
  start: string,
  count: number,
  overrides: Record<string, number> = {},
  censored: string[] = [],
): SalesPoint[] {
  return monthSeq(start, count).map((month) => ({
    month,
    qty: overrides[month] ?? 100,
    stockout: censored.includes(month),
    stockOnHand: censored.includes(month) ? 0 : 50,
  }));
}

describe("windowMonthKeys", () => {
  it("lists the calendar months a window touches, inclusive", () => {
    expect(windowMonthKeys("2024-12-12", "2025-02-10")).toEqual([
      "2024-12",
      "2025-01",
      "2025-02",
    ]);
    expect(windowMonthKeys("2026-01-19", "2026-03-20")).toEqual([
      "2026-01",
      "2026-02",
      "2026-03",
    ]);
  });
});

describe("festivalWindows", () => {
  it("maps each festival to its pre-festival window", () => {
    const festivals: Festival[] = [
      { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2027-03-10" },
    ];
    expect(festivalWindows(festivals, 60)).toEqual([
      { start: "2027-01-09", end: "2027-03-10" },
    ]);
  });
});

describe("buildSeasonIndex", () => {
  it("shrinks the month-type ratio toward 1 by evidence count", () => {
    // Two clean years with a June/July slump at 60: raw ratio 0.6, n=2,
    // weight 2/4 → s = 1 − 0.4 × 0.5 = 0.8.
    const twoYears = series("2024-01", 24, {
      "2024-06": 60,
      "2024-07": 60,
      "2025-06": 60,
      "2025-07": 60,
    });
    expect(buildSeasonIndex(twoYears).index["06"]).toBeCloseTo(0.8, 9);

    // Five clean years: weight 5/7 → s = 1 − 0.4 × 5/7 ≈ 0.714.
    const fiveYears = series("2024-01", 60, {
      "2024-06": 60,
      "2025-06": 60,
      "2026-06": 60,
      "2027-06": 60,
      "2028-06": 60,
    });
    expect(buildSeasonIndex(fiveYears).index["06"]).toBeCloseTo(1 - 0.4 * (5 / 7), 9);

    // One observation: weight 1/3 → s = 1 − 0.4 / 3 ≈ 0.867.
    const oneYear = series("2024-01", 12, { "2024-06": 60 });
    expect(buildSeasonIndex(oneYear).index["06"]).toBeCloseTo(1 - 0.4 / 3, 9);
  });

  it("excludes festival-window months from the season estimate", () => {
    // June 2024 at a festival level would otherwise teach s[06] a spike:
    // clean Junes [500, 100] → median 300 → raw ratio 3 → s = 1 + 2 × 0.5.
    const history = series("2024-01", 24, { "2024-06": 500 });
    const withoutWindows = buildSeasonIndex(history);
    expect(withoutWindows.index["06"]).toBeCloseTo(2, 9);

    const withWindows = buildSeasonIndex(history, {
      windows: [{ start: "2024-06-01", end: "2024-06-30" }],
    });
    expect(withWindows.counts["06"]).toBe(1); // only 2025-06 remains
    expect(withWindows.index["06"]).toBe(1); // a single clean 100 shrinks to 1
  });

  it("excludes censored months from the season estimate", () => {
    const history = series("2024-01", 24, { "2024-06": 0 }, ["2024-06"]);
    const si = buildSeasonIndex(history);
    expect(si.counts["06"]).toBe(1); // only 2025-06 remains
    expect(si.index["06"]).toBe(1); // a single clean 100 shrinks to 1
  });

  it("defaults month types without clean observations to 1", () => {
    const history = series("2024-01", 12);
    const si = buildSeasonIndex(history, {
      windows: [{ start: "2024-03-01", end: "2024-05-31" }],
    });
    expect(si.counts["03"]).toBe(0);
    expect(si.index["03"]).toBe(1);
    expect(seasonValue(si, "2027-03-15")).toBe(1);
    expect(seasonValue(undefined, "2027-03-15")).toBe(1);
  });

  it("normalizes by the overall clean monthly median", () => {
    const history = series("2024-01", 24, { "2024-06": 60, "2025-06": 60 });
    expect(buildSeasonIndex(history).base).toBe(100);
    expect(buildSeasonIndex([]).base).toBe(0);
  });
});

describe("dampedTrend", () => {
  it("returns zero slope for flat history, with the year count", () => {
    const trend = dampedTrend(series("2024-01", 36));
    expect(trend.slopePerYear).toBe(0);
    expect(trend.percentPerYear).toBe(0);
    expect(trend.years).toBe(3);
  });

  it("computes a damped Theil–Sen slope on annual clean medians", () => {
    const overrides: Record<string, number> = {};
    for (const m of monthSeq("2024-01", 12)) overrides[m] = 100;
    for (const m of monthSeq("2025-01", 12)) overrides[m] = 120;
    for (const m of monthSeq("2026-01", 12)) overrides[m] = 144;
    const trend = dampedTrend(series("2024-01", 36, overrides));
    // Pairwise slopes: 20, 24, 22 → median 22. Relative to base 120,
    // damped ×0.8 → 22/120 × 100 × 0.8 ≈ 14.67%.
    expect(trend.slopePerYear).toBe(22);
    expect(trend.years).toBe(3);
    expect(trend.percentPerYear).toBeCloseTo((22 / 120) * 100 * 0.8, 9);
  });

  it("clamps the learned trend to +50% per year", () => {
    const overrides: Record<string, number> = {};
    for (const m of monthSeq("2024-01", 12)) overrides[m] = 100;
    for (const m of monthSeq("2025-01", 12)) overrides[m] = 400;
    expect(dampedTrend(series("2024-01", 24, overrides)).percentPerYear).toBe(50);
  });

  it("refuses to learn from fewer than two clean years", () => {
    const trend = dampedTrend(series("2025-01", 12, { "2025-06": 200 }));
    expect(trend.slopePerYear).toBeNull();
    expect(trend.percentPerYear).toBe(0);
    expect(trend.years).toBe(1);
  });

  it("respects the cutoff and window exclusion", () => {
    const overrides: Record<string, number> = {};
    for (const m of monthSeq("2024-01", 12)) overrides[m] = 100;
    for (const m of monthSeq("2025-01", 12)) overrides[m] = 120;
    const history = series("2024-01", 24, overrides);
    expect(dampedTrend(history, { cutoff: "2024-12" }).slopePerYear).toBeNull();

    // Festival-window months are excluded: inflated window months do not
    // fabricate a trend.
    const inflated = series("2024-01", 24, {
      "2024-06": 1000,
      "2025-06": 1000,
    });
    const trend = dampedTrend(inflated, {
      windows: [
        { start: "2024-06-01", end: "2024-06-30" },
        { start: "2025-06-01", end: "2025-06-30" },
      ],
    });
    expect(trend.slopePerYear).toBe(0);
  });
});
