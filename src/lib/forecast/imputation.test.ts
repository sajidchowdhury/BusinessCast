import { describe, expect, it } from "vitest";
import type { SalesPoint } from "./engine";
import {
  buildPooledMonthRatios,
  classifyMonths,
  imputeDemandSeries,
  monthType,
  previousMonthKey,
} from "./imputation";

function point(month: string, qty: number, extra: Partial<SalesPoint> = {}): SalesPoint {
  return { month, qty, stockout: false, stockOnHand: null, ...extra };
}

function monthSeq(start: string, count: number): string[] {
  const [y, m] = start.split("-").map(Number);
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const date = new Date(Date.UTC(y, m - 1 + i, 1));
    out.push(`${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

/** A clean 12-month series with a flat qty. */
function flat(start: string, qty: number, count = 12): SalesPoint[] {
  return monthSeq(start, count).map((month) => point(month, qty));
}

describe("classifyMonths — censoring rules", () => {
  it("marks a manual stockout flag as censored", () => {
    const rows = classifyMonths([point("2025-06", 40, { stockout: true, stockOnHand: 30 })]);
    expect(rows[0].monthClass).toBe("censored");
    expect(rows[0].censorReason).toBe("stockout-flag");
  });

  it("marks closing stock 0 as censored even when stock on hand disagrees", () => {
    const rows = classifyMonths([point("2025-06", 0, { closingStock: 0, stockOnHand: 40 })]);
    expect(rows[0].monthClass).toBe("censored");
    expect(rows[0].censorReason).toBe("closing-stock-zero");
  });

  it("falls back to zero stock on hand for legacy rows without closing stock", () => {
    const rows = classifyMonths([point("2025-06", 12, { stockOnHand: 0 })]);
    expect(rows[0].monthClass).toBe("censored");
    expect(rows[0].censorReason).toBe("zero-stock-on-hand");
  });

  it("marks a continuity-filled missing month as censored", () => {
    const rows = classifyMonths([point("2025-06", 0, { dataQuality: "missing" })]);
    expect(rows[0].monthClass).toBe("censored");
    expect(rows[0].censorReason).toBe("missing-month");
  });

  it("keeps a genuine zero-sales month with stock on the shelf as clean", () => {
    const rows = classifyMonths([point("2025-06", 0, { closingStock: 40 })]);
    expect(rows[0].monthClass).toBe("clean");
  });

  it("flags likely-partial: closing stock below a day of typical sales, no receipts", () => {
    // Typical 150/month -> one day = 5 units; closing 3 with no receipts.
    const history = [
      ...flat("2025-01", 150, 5),
      point("2025-06", 140, { closingStock: 3, stockOnHand: 3 }),
      ...flat("2025-07", 150, 5),
    ];
    const rows = classifyMonths(history);
    expect(rows[5].monthClass).toBe("likely-partial");
    expect(rows[5].qty).toBe(140); // sales kept as observed
  });

  it("does not flag likely-partial when the month had receipts", () => {
    const history = [
      ...flat("2025-01", 150, 5),
      point("2025-06", 140, { closingStock: 3, stockReceived: 200 }),
      ...flat("2025-07", 150, 5),
    ];
    expect(classifyMonths(history)[5].monthClass).toBe("clean");
  });

  it("does not flag likely-partial when closing stock is comfortable", () => {
    const history = [
      ...flat("2025-01", 150, 5),
      point("2025-06", 140, { closingStock: 50 }),
      ...flat("2025-07", 150, 5),
    ];
    expect(classifyMonths(history)[5].monthClass).toBe("clean");
  });
});

describe("imputeDemandSeries", () => {
  it("estimates a censored month from two clean months of the same month type", () => {
    const history = [
      point("2023-06", 200),
      point("2024-06", 150),
      point("2025-05", 100),
      point("2025-06", 0, { closingStock: 0 }),
      point("2025-07", 100),
    ];
    const rows = imputeDemandSeries(history);
    const june = rows.find((r) => r.month === "2025-06")!;
    expect(june.monthClass).toBe("censored");
    expect(june.imputedQty).toBe(175); // median of 200, 150
    expect(june.imputationSource).toBe("own-month-type");
    expect(june.demand).toBe(175);
  });

  it("uses the pooled month-type ratio when own same-type evidence < 2", () => {
    const history = [
      ...flat("2025-01", 100, 5),
      point("2025-06", 0, { closingStock: 0 }),
      ...flat("2025-07", 100, 5),
    ];
    const rows = imputeDemandSeries(history, { pooledMonthRatios: { "06": 1.5 } });
    const june = rows.find((r) => r.month === "2025-06")!;
    expect(june.imputedQty).toBe(150); // overall level 100 x pooled 1.5
    expect(june.imputationSource).toBe("pooled-month-type");
  });

  it("uses a single same-month-type observation when no pooled ratio exists", () => {
    const history = [
      point("2024-03", 300),
      ...flat("2025-01", 100, 2),
      point("2025-03", 0, { closingStock: 0 }),
    ];
    const rows = imputeDemandSeries(history);
    expect(rows.find((r) => r.month === "2025-03")!.imputedQty).toBe(300);
    expect(rows.find((r) => r.month === "2025-03")!.imputationSource).toBe(
      "own-single-month-type",
    );
  });

  it("falls back to the overall clean median with no same-type and no pooled evidence", () => {
    const history = [
      point("2025-01", 100),
      point("2025-02", 100),
      point("2025-03", 90),
      point("2025-04", 0, { closingStock: 0 }),
    ];
    const rows = imputeDemandSeries(history);
    expect(rows.find((r) => r.month === "2025-04")!.imputedQty).toBe(100);
    expect(rows.find((r) => r.month === "2025-04")!.imputationSource).toBe("own-overall");
  });

  it("returns demand null for a censored month with no evidence at all", () => {
    const history = [
      point("2025-01", 0, { closingStock: 0 }),
      point("2025-02", 0, { closingStock: 0 }),
    ];
    const rows = imputeDemandSeries(history);
    expect(rows.every((r) => r.demand === null)).toBe(true);
    expect(rows.every((r) => r.monthClass === "censored")).toBe(true);
  });

  it("keeps observed qty as demand for clean and likely-partial months", () => {
    const history = [
      point("2025-01", 120),
      point("2025-02", 110, { closingStock: 2 }),
      ...flat("2025-03", 120, 3),
    ];
    const rows = imputeDemandSeries(history);
    expect(rows[0].demand).toBe(120);
    expect(rows[1].demand).toBe(110);
    expect(rows[1].monthClass).toBe("likely-partial");
    expect(rows[1].imputedQty).toBeNull();
  });

  it("is stable: the median ignores an outlier clean month", () => {
    const history = [
      point("2025-01", 100),
      point("2025-02", 100),
      point("2025-03", 100),
      point("2025-04", 100000),
      point("2025-05", 0, { closingStock: 0 }),
    ];
    const rows = imputeDemandSeries(history);
    expect(rows.find((r) => r.month === "2025-05")!.imputedQty).toBe(100);
    // Deterministic: a second run gives the identical series.
    expect(imputeDemandSeries(history)).toEqual(rows);
  });

  it("never modifies the input rows", () => {
    const history = [
      point("2025-01", 100),
      point("2025-02", 0, { closingStock: 0 }),
      point("2025-03", 100),
    ];
    const before = JSON.stringify(history);
    imputeDemandSeries(history);
    expect(JSON.stringify(history)).toBe(before);
  });
});

describe("imputation no-lookahead", () => {
  it("imputing month t ignores later months that are not of the same month type", () => {
    const prefix = [
      ...flat("2025-01", 100, 8), // Jan..Aug
      point("2025-09", 0, { closingStock: 0 }), // censored
    ];
    const historyA = [...prefix, ...flat("2025-10", 100, 3)];
    const historyB = [...prefix, ...flat("2025-10", 9999, 3)];
    const a = imputeDemandSeries(historyA).find((r) => r.month === "2025-09")!;
    const b = imputeDemandSeries(historyB).find((r) => r.month === "2025-09")!;
    expect(a.imputedQty).toBe(100);
    expect(b.imputedQty).toBe(a.imputedQty);
  });

  it("may use same-month-type history after t (the seasonal exception)", () => {
    const history = [
      point("2024-09", 200),
      ...flat("2025-01", 100, 8),
      point("2025-09", 0, { closingStock: 0 }),
      point("2026-09", 300),
    ];
    const rows = imputeDemandSeries(history);
    // Same-type evidence: Sep-2024 (200) and Sep-2026 (300) -> median 250.
    expect(rows.find((r) => r.month === "2025-09")!.imputedQty).toBe(250);
  });

  it("a cutoff restricts the pool for every month (backtest mode)", () => {
    const history = [
      point("2025-01", 100),
      point("2025-02", 400),
      point("2025-03", 0, { closingStock: 0 }),
    ];
    // Cutoff Jan: pool = [100] -> imputed 100. No cutoff: same-type Feb (400)
    // is in the pool -> imputed 250.
    const withCutoff = imputeDemandSeries(history, { cutoff: "2025-01" });
    expect(withCutoff.find((r) => r.month === "2025-03")!.imputedQty).toBe(100);
    const without = imputeDemandSeries(history);
    expect(without.find((r) => r.month === "2025-03")!.imputedQty).toBe(250);
  });

  it("a censored month after the cutoff cannot borrow later clean months", () => {
    const history = [
      ...flat("2025-01", 100, 8),
      point("2025-09", 0, { closingStock: 0 }),
      point("2025-10", 0, { closingStock: 0 }),
      ...flat("2025-11", 100, 2),
    ];
    const rows = imputeDemandSeries(history, { cutoff: "2025-08" });
    // Both censored months estimate from Jan..Aug only.
    expect(rows.find((r) => r.month === "2025-09")!.imputedQty).toBe(100);
    expect(rows.find((r) => r.month === "2025-10")!.imputedQty).toBe(100);
    expect(rows.find((r) => r.month === "2025-09")!.imputationSource).toBe("own-overall");
  });
});

describe("previousMonthKey and monthType", () => {
  it("steps back across the year boundary", () => {
    expect(previousMonthKey("2026-01")).toBe("2025-12");
    expect(previousMonthKey("2026-03")).toBe("2026-02");
  });

  it("extracts the calendar month type", () => {
    expect(monthType("2026-03")).toBe("03");
    expect(monthType("2026-11")).toBe("11");
  });
});

describe("buildPooledMonthRatios", () => {
  it("pools month-type ratios across products", () => {
    // Two years of history so each month type has two clean observations.
    const productA = monthSeq("2024-01", 24).map((month) =>
      point(month, month.endsWith("-06") ? 200 : 100),
    );
    const productB = monthSeq("2024-01", 24).map((month) =>
      point(month, month.endsWith("-06") ? 75 : 50),
    );
    const pooled = buildPooledMonthRatios([productA, productB]);
    expect(pooled["06"]).toBeCloseTo(1.75, 5); // median(2.0, 1.5)
    expect(pooled["07"]).toBeCloseTo(1, 5);
  });

  it("needs at least two products before trusting a ratio", () => {
    const productA = monthSeq("2024-01", 24).map((month) =>
      point(month, month.endsWith("-06") ? 200 : 100),
    );
    expect(buildPooledMonthRatios([productA])).toEqual({});
  });
});
