import { describe, expect, it } from "vitest";
import type { Festival } from "@/lib/festivals";
import {
  baseDemand,
  buildPooledFestivalRatios,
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

describe("computeForecast — Phase 5 season × festival separation", () => {
  /**
   * Eid sits in February in 2024-2025, then moves to July in 2026. Baseline
   * demand is 100/month with a Jun-Aug slump at 60. Festival months sell 3×
   * the season-typical level: February windows sell 300/month, the July
   * window sells 300/240/240 — 3× the SHRUNK season index (1.00, 0.80, 0.80)
   * — so the festival effect is the same multiplier in both seasons.
   */
  const movingHistory: SalesPoint[] = (() => {
    const qty: Record<string, number> = {
      "2024-01": 300,
      "2024-02": 300,
      "2024-06": 60,
      "2024-07": 60,
      "2024-08": 60,
      "2024-12": 300,
      "2025-01": 300,
      "2025-02": 300,
      "2025-06": 60,
      "2025-07": 60,
      "2025-08": 60,
      "2026-05": 300,
      "2026-06": 240,
      "2026-07": 240,
      "2026-08": 60,
    };
    return monthSeq("2024-01", 36).map((month) => ({
      month,
      qty: qty[month] ?? 100,
      stockout: false,
      stockOnHand: 50,
    }));
  })();

  const movingFestivals: Festival[] = [
    { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2024-02-10" },
    { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2025-02-10" },
    { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2026-07-10" },
    { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2027-07-10" },
  ];

  it("yields the same festival uplift when Eid moves Feb → Jul, with a different seasonal profile", () => {
    const result = computeForecast({
      productId: "p1",
      productName: "Signal",
      history: movingHistory,
      festivals: movingFestivals,
      target: { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2027-07-10" },
      settings,
      currentStock: 0,
      arrivingStock: 0,
      costPrice: null,
    });

    // Same uplift in both seasons (audit D-3 acceptance): the February window
    // falls back to the combined index (its month types have no clean months
    // before it) and the July window is measured within-season — both 3.0×.
    const feb = result.indexSamples.find((s) => s.date === "2025-02-10");
    const jul = result.indexSamples.find((s) => s.date === "2026-07-10");
    expect(feb?.ratio).toBeCloseTo(3, 5);
    expect(feb?.separated).toBe(false);
    expect(jul?.ratio).toBeCloseTo(3, 5);
    expect(jul?.separated).toBe(true);

    // Different seasonal profile: the Jun/Jul slump is learned from the two
    // clean years and shrunk toward 1 (raw 0.6, n=2 → 0.8); May stays at 1.
    expect(result.seasonModel).toBe("separated");
    expect(result.seasonIndex["05"]).toBeCloseTo(1, 5);
    expect(result.seasonIndex["06"]).toBeCloseTo(0.8, 5);
    expect(result.seasonIndex["07"]).toBeCloseTo(0.8, 5);

    // Uplift: shrunk mean of 2 own windows = 1 + (3 − 1) × 2/3.
    expect(result.upliftEvidence).toBe("own");
    expect(result.festivalIndex).toBeCloseTo(7 / 3, 5);

    // P50 = season-expected 260 × uplift 2.3333 — far below the 900 a
    // season-blind model would predict for the July slump season.
    expect(result.forecast).toBe(607);

    // P90 with the 25% spread floor (uplift variance is 0 here).
    expect(result.spread).toBeCloseTo(0.25, 5);
    expect(result.high).toBe(Math.round(result.forecast * 1.25));

    // Flat annual medians: the learned trend (0) wins over the setting.
    expect(result.growthSource).toBe("learned");
    expect(result.growthPercentApplied).toBeCloseTo(0, 5);
  });

  it("falls back to the combined index when the festival stays in one season", () => {
    // Same history, but target the February season: January and February
    // have only one clean year each — fewer than 2 season observations.
    const result = computeForecast({
      productId: "p1",
      productName: "Signal",
      history: movingHistory,
      festivals: movingFestivals,
      target: { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2027-02-10" },
      settings,
      currentStock: 0,
      arrivingStock: 0,
      costPrice: null,
    });
    expect(result.seasonModel).toBe("combined");
    expect(result.festivalIndex).toBeCloseTo(3, 5);
    expect(result.forecast).toBe(900);
    expect(
      result.explanation.some((l) => l.includes("combined festival index")),
    ).toBe(true);
  });

  it("borrows the pooled festival-kind uplift when own windows are thin", () => {
    // One past July festival gives one usable own window (ratio 3.0, n=1 < 2);
    // the target's Jan-Mar months have two clean years each, so the season
    // separates and the pooled ratio 2.5 drives the forecast.
    const history = series("2024-01", 24, [
      "2025-05",
      "2025-06",
      "2025-07",
    ]);
    const result = computeForecast({
      productId: "p1",
      productName: "Signal",
      history,
      festivals: [
        { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2025-07-10" },
        { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2026-03-10" },
      ],
      target: { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2026-03-10" },
      settings,
      currentStock: 0,
      arrivingStock: 0,
      costPrice: null,
      pooledFestivalRatios: { eid_fitr: 2.5 },
    });
    expect(result.seasonModel).toBe("separated");
    expect(result.upliftEvidence).toBe("pooled");
    expect(result.festivalIndex).toBe(2.5);
    // P50 = season-expected 300 × pooled uplift 2.5.
    expect(result.forecast).toBe(750);
    expect(
      result.explanation.some((l) => l.includes("pooled from other products")),
    ).toBe(true);
  });

  it("scores the first festival window with pooled evidence and marks it", () => {
    // With a pooled ratio available, the first scoreable window gets a
    // prediction (flagged `pooled`), doubling the scored evidence — enough
    // for High confidence when the backtest is accurate.
    const history = series(
      "2023-01",
      48,
      [
        "2023-01", "2023-02", "2023-03",
        "2024-01", "2024-02", "2024-03",
        "2025-01", "2025-02", "2025-03",
        "2026-01", "2026-02", "2026-03",
      ],
    );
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
      pooledFestivalRatios: { eid_fitr: 3 },
    });
    const scored = result.indexSamples.filter(
      (s) => s.predicted !== null && s.actual !== null,
    );
    expect(scored).toHaveLength(3);
    expect(scored[0].pooled).toBe(true);
    expect(scored[0].predicted).toBe(900);
    expect(scored[1].pooled).toBe(false);
    expect(result.mape).toBeCloseTo(0, 5);
    expect(result.confidence).toBe("High");
  });

  it("widens P90 beyond the floor when the observed uplift variance is high", () => {
    // Divergent windows: 1800, 900, 900 against a stable base 100 give raw
    // ratios [6, 3, 3] — variance 3, far above the 25% floor.
    const qty: Record<string, number> = {
      "2024-05": 600,
      "2024-06": 600,
      "2024-07": 600,
      "2024-12": 300,
      "2025-01": 300,
      "2025-02": 300,
      "2025-12": 300,
      "2026-01": 300,
      "2026-02": 300,
    };
    const history = monthSeq("2024-01", 36).map((month) => ({
      month,
      qty: qty[month] ?? 100,
      stockout: false,
      stockOnHand: 50,
    }));
    const result = computeForecast({
      productId: "p1",
      productName: "Signal",
      history,
      festivals: [
        { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2024-07-10" },
        { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2025-02-10" },
        { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2026-02-10" },
        { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2027-07-10" },
      ],
      target: { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2027-07-10" },
      settings,
      currentStock: 0,
      arrivingStock: 0,
      costPrice: null,
    });
    // Shrunk mean of [6, 3, 3] = 1 + 3 × 3/4 = 3.25 → clamped to 3.
    expect(result.festivalIndex).toBe(3);
    expect(result.seasonModel).toBe("separated");
    expect(result.spread).toBeCloseTo(3, 5);
    expect(result.high).toBe(Math.round(result.forecast * (1 + 3)));
  });

  it("names season, uplift, trend and evidence counts in the explanation", () => {
    const result = computeForecast({
      productId: "p1",
      productName: "Signal",
      history: movingHistory,
      festivals: movingFestivals,
      target: { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2027-07-10" },
      settings,
      currentStock: 0,
      arrivingStock: 0,
      costPrice: null,
    });
    expect(result.explanation.some((l) => l.includes("Season profile"))).toBe(true);
    expect(result.explanation.some((l) => l.includes("within-season"))).toBe(true);
    expect(result.explanation.some((l) => l.includes("2 own past window"))).toBe(true);
    expect(result.explanation.some((l) => l.startsWith("Trend"))).toBe(true);
    expect(result.explanation.some((l) => l.includes("P90"))).toBe(true);
  });
});

describe("buildPooledFestivalRatios", () => {
  it("pools festival-kind ratios across products, trusted from 2 products", () => {
    const p1 = series("2024-01", 24, [
      "2024-01", "2024-02", "2024-03",
      "2025-01", "2025-02", "2025-03",
    ]);
    const p2 = series(
      "2024-01",
      24,
      [
        "2024-01", "2024-02", "2024-03",
        "2025-01", "2025-02", "2025-03",
      ],
      100,
      600,
    );
    const pooled = buildPooledFestivalRatios([p1, p2], festivals, 60);
    // p1 contributes ratio 3 (its 2024 window has no prior history), p2
    // contributes 6 — median 4.5.
    expect(pooled.eid_fitr).toBeCloseTo(4.5, 5);
    expect(pooled.durga_puja).toBeUndefined();
  });

  it("does not trust pooled ratios from a single product", () => {
    const p1 = series("2024-01", 24, [
      "2024-01", "2024-02", "2024-03",
      "2025-01", "2025-02", "2025-03",
    ]);
    expect(buildPooledFestivalRatios([p1], festivals, 60).eid_fitr).toBeUndefined();
  });
});

describe("computeForecast — honest backtest (audit D-3/D-4/D-5)", () => {
  // 36 months from 2024-01: the 2024 window has no prior history, the 2025
  // window produces the first usable ratio, and 2026 is the only window that
  // can be scored. February 2026 is a stockout, so that window is imputed.
  const censoredHistory = series(
    "2024-01",
    36,
    [
      "2024-01", "2024-02", "2024-03",
      "2025-01", "2025-02", "2025-03",
      "2026-01", "2026-03",
    ],
    100,
    300,
    ["2026-02"],
  );

  it("scores only windows that were fully observed", () => {
    const result = computeForecast({
      productId: "p1",
      productName: "Signal",
      history: censoredHistory,
      festivals,
      target: target2027,
      settings,
      currentStock: 0,
      arrivingStock: 0,
      costPrice: null,
    });
    // The 2026 window was predicted correctly, but one of its months had to be
    // imputed — so it must not count as measured accuracy.
    expect(result.mape).toBeNull();
    expect(result.mapePooled).toBeCloseTo(0, 5);
    expect(result.scoredWindows).toBe(0);
    expect(result.pooledScoredWindows).toBe(1);
    expect(
      result.explanation.some((l) => l.includes("upper bound on skill")),
    ).toBe(true);
  });

  it("never reaches High confidence on pooled or imputed evidence alone", () => {
    const result = computeForecast({
      productId: "p1",
      productName: "Signal",
      history: censoredHistory,
      festivals,
      target: target2027,
      settings,
      currentStock: 0,
      arrivingStock: 0,
      costPrice: null,
    });
    expect(result.mape).toBeNull();
    expect(result.confidence).toBe("Medium");
  });

  it("widens P90 to cover a realised miss, not just the uplift variance", () => {
    // One own window whose ratio is 1 (the festival simply did not lift that
    // year), so the variance is 0 — but the pooled prediction of 900 missed the
    // actual 300 by 200%. The old band stayed at the 25% floor.
    const qty: Record<string, number> = {};
    const history = monthSeq("2024-01", 36).map((month) => ({
      month,
      qty: qty[month] ?? 100,
      stockout: false,
      stockOnHand: 50,
    }));
    const result = computeForecast({
      productId: "p1",
      productName: "Signal",
      history,
      festivals: [
        { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2026-07-10" },
        { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2027-07-10" },
      ],
      target: { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2027-07-10" },
      settings,
      currentStock: 0,
      arrivingStock: 0,
      costPrice: null,
      pooledFestivalRatios: { eid_fitr: 3 },
    });
    expect(result.seasonModel).toBe("separated");
    expect(result.spread).toBeCloseTo(0.25, 5); // one ratio, so only the floor
    expect(result.band).toBeCloseTo(2, 5); // the realised miss drives the band
    expect(result.high).toBe(Math.round(result.forecast * 3));
  });

  it("skips festivals that predate the data instead of listing an empty window", () => {
    const history = series("2025-01", 24, [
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
    // The shared fixture starts in 2023; with data from 2025 that window has
    // nothing to score and must not appear in the Why panel.
    expect(result.indexSamples.some((s) => s.date === "2023-03-20")).toBe(false);
    expect(result.indexSamples.map((s) => s.date)).toEqual([
      "2025-03-20",
      "2026-03-20",
    ]);
  });
});
