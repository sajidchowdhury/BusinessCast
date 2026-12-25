import { describe, expect, it } from "vitest";
import type { Festival } from "@/lib/festivals";
import {
  baseDemand,
  computeForecast,
  isCensored,
  type SalesPoint,
} from "./engine";

const festivals: Festival[] = [
  { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2024-03-20" },
  { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2025-03-20" },
  { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2026-03-20" },
  { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2027-03-20" },
];

const target2026: Festival = { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2026-03-20" };
const target2027: Festival = { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2027-03-20" };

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
  festivalMonths: string[],
  baseQty = 100,
  festivalQty = 300,
  censored: string[] = [],
): SalesPoint[] {
  return monthSeq(start, count).map((month) => ({
    month,
    qty: festivalMonths.includes(month) ? festivalQty : baseQty,
    stockout: censored.includes(month),
    stockOnHand: censored.includes(month) ? 0 : 50,
  }));
}

const settings = { safetyStockDays: 15, festivalWindowDays: 60, growthPercent: 0 };

describe("baseDemand", () => {
  it("takes the median of the last 12 non-censored months", () => {
    const history = monthSeq("2025-01", 12).map((month, i) => ({
      month,
      qty: i === 5 ? 1000 : 100,
      stockout: i === 5,
      stockOnHand: i === 5 ? 0 : 20,
    }));
    expect(baseDemand(history)).toBe(100);
    expect(isCensored(history[5])).toBe(true);
  });

  it("uses fewer than 12 months when the history is short", () => {
    const history = series("2025-10", 3, []);
    expect(baseDemand(history)).toBe(100);
  });
});

describe("computeForecast — festival index", () => {
  const history = series("2024-01", 24, [
    "2024-01", "2024-02", "2024-03",
    "2025-01", "2025-02", "2025-03",
  ]);

  it("learns a 3x index from two past festival windows", () => {
    const result = computeForecast({
      productId: "p1",
      productName: "Signal",
      history,
      festivals,
      target: target2026,
      settings,
      currentStock: 0,
      arrivingStock: 0,
      costPrice: null,
    });
    expect(result.baseDemand).toBe(100);
    expect(result.festivalIndex).toBeCloseTo(3, 5);
    expect(result.forecast).toBe(900);
    expect(result.indexSamples).toHaveLength(2);
    expect(result.mape).toBeNull();
    expect(result.confidence).toBe("Medium");
  });

  it("clamps an extreme index to 3x", () => {
    const extreme = series(
      "2024-01",
      24,
      ["2024-01", "2024-02", "2024-03", "2025-01", "2025-02", "2025-03"],
      100,
      1000,
    );
    const result = computeForecast({
      productId: "p1",
      productName: "Signal",
      history: extreme,
      festivals,
      target: target2026,
      settings,
      currentStock: 0,
      arrivingStock: 0,
      costPrice: null,
    });
    expect(result.festivalIndex).toBe(3);
    expect(result.forecast).toBe(900);
  });

  it("imputes a censored month inside a festival window from the prior year", () => {
    const censored = series(
      "2024-01",
      24,
      ["2024-01", "2024-02", "2024-03", "2025-01", "2025-02", "2025-03"],
      100,
      300,
      ["2025-02"],
    );
    const result = computeForecast({
      productId: "p1",
      productName: "Signal",
      history: censored,
      festivals,
      target: target2026,
      settings,
      currentStock: 0,
      arrivingStock: 0,
      costPrice: null,
    });
    // 2025 window: Jan 300 + Feb estimated at 300 (from clean Feb-2024) +
    // Mar 300, divided by base 100 x 3 usable months.
    expect(result.festivalIndex).toBeCloseTo(3, 5);
    const sample = result.indexSamples.find((s) => s.date === "2025-03-20");
    expect(sample?.censoredMonths).toBe(1);
    expect(sample?.imputedMonths).toBe(1);
    expect(sample?.actual).toBe(900);
    expect(result.censoredMonths).toBe(1);
    expect(result.imputedMonths).toBe(1);
  });
});

describe("computeForecast — order quantity and range", () => {
  const history = series("2024-01", 24, [
    "2024-01", "2024-02", "2024-03",
    "2025-01", "2025-02", "2025-03",
  ]);

  it("subtracts stock on hand and arriving stock, with safety stock", () => {
    const result = computeForecast({
      productId: "p1",
      productName: "Signal",
      history,
      festivals,
      target: target2026,
      settings,
      currentStock: 100,
      arrivingStock: 50,
      costPrice: 250,
    });
    // forecast 900 + safety 50 - 100 - 50 = 800
    expect(result.orderQty).toBe(800);
    expect(result.investment).toBe(200000);
  });

  it("never returns a negative order quantity", () => {
    const result = computeForecast({
      productId: "p1",
      productName: "Signal",
      history,
      festivals,
      target: target2026,
      settings,
      currentStock: 1000,
      arrivingStock: 500,
      costPrice: 250,
    });
    expect(result.orderQty).toBe(0);
    expect(result.investment).toBe(0);
  });

  it("applies the growth percent", () => {
    const result = computeForecast({
      productId: "p1",
      productName: "Signal",
      history,
      festivals,
      target: target2026,
      settings: { ...settings, growthPercent: 10 },
      currentStock: 0,
      arrivingStock: 0,
      costPrice: null,
    });
    expect(result.forecast).toBe(990);
  });

  it("builds a low/high range from the backtest MAPE", () => {
    const result = computeForecast({
      productId: "p1",
      productName: "Signal",
      history,
      festivals,
      target: target2026,
      settings,
      currentStock: 0,
      arrivingStock: 0,
      costPrice: null,
    });
    expect(result.low).toBeLessThanOrEqual(result.forecast);
    expect(result.high).toBeGreaterThanOrEqual(result.forecast);
  });
});

describe("computeForecast — confidence", () => {
  it("is Low with only a few months of history", () => {
    const result = computeForecast({
      productId: "p1",
      productName: "Signal",
      history: series("2025-10", 3, []),
      festivals,
      target: target2026,
      settings,
      currentStock: 0,
      arrivingStock: 0,
      costPrice: null,
    });
    expect(result.confidence).toBe("Low");
    expect(result.mape).toBeNull();
  });

  it("is High when two festival windows backtest accurately", () => {
    const history = series("2023-01", 48, [
      "2023-01", "2023-02", "2023-03",
      "2024-01", "2024-02", "2024-03",
      "2025-01", "2025-02", "2025-03",
      "2026-01", "2026-02", "2026-03",
    ]);
    const result = computeForecast({
      productId: "p1",
      productName: "Signal",
      history,
      festivals,
      target: target2027,
      settings,
      currentStock: 0,
      arrivingStock: 0,
      costPrice: null,
    });
    expect(result.forecast).toBe(900);
    expect(result.mape).toBeCloseTo(0, 5);
    expect(result.confidence).toBe("High");
  });
});

describe("computeForecast — stockout imputation (Phase 4)", () => {
  /** 12 clean months at 100, except June: sold zero with closing stock 0. */
  function zeroSalesJune(): SalesPoint[] {
    return monthSeq("2025-01", 12).map((month) => ({
      month,
      qty: month === "2025-06" ? 0 : 100,
      stockout: false,
      stockOnHand: month === "2025-06" ? null : 50,
      closingStock: month === "2025-06" ? 0 : null,
    }));
  }

  it("shows 'censored — demand estimated at N' instead of dragging the base down", () => {
    const result = computeForecast({
      productId: "p1",
      productName: "Signal",
      history: zeroSalesJune(),
      festivals,
      target: target2026,
      settings,
      currentStock: 0,
      arrivingStock: 0,
      costPrice: null,
    });
    // June is censored from closing stock 0 and estimated at the typical
    // level — the base stays at 100 instead of dropping toward 0.
    expect(result.baseDemand).toBe(100);
    expect(result.censoredMonths).toBe(1);
    expect(result.imputedMonths).toBe(1);
    const line = result.explanation.find((l) => l.includes("censored"));
    expect(line).toContain("2025-06: 100");
    expect(line).toContain("Observed sales are never overwritten");
  });

  it("reports the censoring share honestly in the explanation", () => {
    const result = computeForecast({
      productId: "p1",
      productName: "Signal",
      history: zeroSalesJune(),
      festivals,
      target: target2026,
      settings,
      currentStock: 0,
      arrivingStock: 0,
      costPrice: null,
    });
    expect(
      result.explanation.some((l) => l.includes("Censoring report: 1 of 12 months censored (8%)")),
    ).toBe(true);
  });

  it("uses pooled month-type ratios when the product's own evidence is thin", () => {
    const result = computeForecast({
      productId: "p1",
      productName: "Signal",
      history: zeroSalesJune(),
      festivals,
      target: target2026,
      settings,
      currentStock: 0,
      arrivingStock: 0,
      costPrice: null,
      pooledMonthRatios: { "06": 1.4 },
    });
    // June has no clean same-type months, so the pooled ratio estimates
    // level 100 x 1.4 = 140.
    expect(result.baseDemand).toBeCloseTo(100, 5); // median over 12 usable months
    const line = result.explanation.find((l) => l.includes("censored"));
    expect(line).toContain("2025-06: 140");
  });

  it("says when a censored month had no evidence and was excluded", () => {
    const history = [
      { month: "2025-01", qty: 0, stockout: false, stockOnHand: null, closingStock: 0 },
      { month: "2025-02", qty: 0, stockout: false, stockOnHand: null, closingStock: 0 },
    ];
    const result = computeForecast({
      productId: "p1",
      productName: "Signal",
      history,
      festivals,
      target: target2026,
      settings,
      currentStock: 0,
      arrivingStock: 0,
      costPrice: null,
    });
    expect(result.baseDemand).toBe(0);
    expect(result.imputedMonths).toBe(0);
    expect(result.explanation.some((l) => l.includes("no similar-month evidence"))).toBe(true);
  });
});
