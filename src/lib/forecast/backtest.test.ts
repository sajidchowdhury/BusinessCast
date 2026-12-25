import { describe, expect, it } from "vitest";
import {
  runBacktest,
  scoreErrors,
  type BacktestProductInput,
} from "./backtest";
import type { Festival, FestivalKind } from "../festivals";
import type { SalesPoint } from "./engine";

function sales(startYM: string, months: number, qty: number): SalesPoint[] {
  const [y, m] = startYM.split("-").map(Number);
  const out: SalesPoint[] = [];
  for (let i = 0; i < months; i += 1) {
    const total = y * 12 + (m - 1) + i;
    out.push({
      month: `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`,
      qty,
      stockout: false,
      stockOnHand: null,
    });
  }
  return out;
}

const KIND: FestivalKind = "eid_fitr";
// Two Eid windows one year apart; windowDays 14 keeps each window inside
// a single calendar month (June 1-15), so actual = that month's demand.
const FESTIVALS: Festival[] = [
  { kind: KIND, name: "Eid-ul-Fitr", date: "2025-06-15" },
  { kind: KIND, name: "Eid-ul-Fitr", date: "2026-06-15" },
];
const SETTINGS = { festivalWindowDays: 14, growthPercent: 0 };
const TODAY = "2026-12-25";

function product(id: string, history: SalesPoint[]): BacktestProductInput {
  return { productId: id, productName: id, history };
}

describe("scoreErrors", () => {
  it("computes MAE, WAPE and MAPE with the max(actual, 1) floor", () => {
    const score = scoreErrors([
      { err: 10, actual: 100 },
      { err: -5, actual: 2 },
    ]);
    expect(score).not.toBeNull();
    expect(score!.windows).toBe(2);
    expect(score!.mae).toBe(7.5);
    // 15 absolute / 102 actual
    expect(score!.wape).toBeCloseTo(14.7059, 3);
    // (10/100 + 5/2) / 2 — the floor keeps the tiny actual in play
    expect(score!.mape).toBeCloseTo(130, 6);
  });

  it("floors zero actuals at 1 for MAPE and returns null WAPE when all are zero", () => {
    const score = scoreErrors([{ err: 3, actual: 0 }]);
    expect(score!.mae).toBe(3);
    expect(score!.wape).toBeNull();
    expect(score!.mape).toBe(300);
  });

  it("returns null with no scored windows", () => {
    expect(scoreErrors([])).toBeNull();
  });
});

describe("runBacktest", () => {
  it("scores all three models perfectly on a flat history", () => {
    const report = runBacktest({
      products: [product("p1", sales("2024-01", 30, 100))],
      festivals: FESTIVALS,
      targetKind: KIND,
      windowDays: 14,
      settings: SETTINGS,
      cutoffDate: TODAY,
    });

    expect(report.overall.engine).not.toBeNull();
    expect(report.overall.engine!.windows).toBe(2);
    expect(report.overall.engine!.mae).toBe(0);
    // The first window has no previous occurrence, so the naive copy can
    // only score the second one.
    expect(report.overall.seasonal_naive!.windows).toBe(1);
    expect(report.overall.seasonal_naive!.mae).toBe(0);
    expect(report.overall.moving_average!.windows).toBe(2);
    expect(report.overall.moving_average!.mae).toBe(0);
    expect(report.windowsScored).toBe(2);
    expect(report.perProduct[0].winner).toBe("engine");
    expect(report.perProduct[0].naiveWins).toBe(false);
    expect(report.naiveWinners).toHaveLength(0);
    expect(report.maxWindowsPerProduct).toBe(2);
  });

  it("lists the product when last year's copy beats the engine (honest verdict)", () => {
    // Flat 100 through May 2025 and in the first window, 200 from July 2025
    // to May 2026 (which becomes the engine's base), then the June 2026
    // window month drops back to 100. The engine over-predicts the second
    // window; copying last year's June is exact.
    const history = [
      ...sales("2024-01", 16, 100), // 2024-01 .. 2025-04
      ...sales("2025-06", 1, 100), // the first window's month
      ...sales("2025-07", 11, 200), // 2025-07 .. 2026-05
      ...sales("2026-06", 1, 100), // the second window's month
    ];

    const report = runBacktest({
      products: [product("p1", history)],
      festivals: FESTIVALS,
      targetKind: KIND,
      windowDays: 14,
      settings: SETTINGS,
      cutoffDate: TODAY,
    });

    expect(report.overall.engine!.mae).toBe(50); // windows: 0 err, 100 err
    expect(report.overall.seasonal_naive!.mae).toBe(0);
    expect(report.overall.moving_average!.mae).toBe(50);
    expect(report.naiveWinners.map((p) => p.productId)).toEqual(["p1"]);
    expect(report.perProduct[0].winner).toBe("seasonal_naive");
    expect(report.perProduct[0].naiveWins).toBe(true);
  });

  it("uses pooled festival evidence for a young product when 2 products contribute", () => {
    // Three windows of the same kind in different calendar months, so the
    // season index keeps clean June evidence: Jul 2024, May 2025, Jun 2026.
    const staged: Festival[] = [
      { kind: KIND, name: "Eid", date: "2024-07-15" },
      { kind: KIND, name: "Eid", date: "2025-05-20" },
      { kind: KIND, name: "Eid", date: "2026-06-15" },
    ];
    // pC is "young": its series skips the first two window months, so it has
    // no own window ratios when the third window is scored — it must borrow
    // the pooled festival-kind uplift from pA and pB.
    const pC = sales("2024-01", 30, 300).filter(
      (p) => p.month !== "2024-07" && p.month !== "2025-05",
    );

    const report = runBacktest({
      products: [
        product("pA", sales("2024-01", 30, 100)),
        product("pB", sales("2024-01", 30, 150)),
        product("pC", pC),
      ],
      festivals: staged,
      targetKind: KIND,
      windowDays: 14,
      settings: SETTINGS,
      cutoffDate: TODAY,
    });

    const pc = report.perProduct.find((p) => p.productId === "pC")!;
    expect(pc.scores.engine!.windows).toBe(1); // only the third window
    expect(pc.scores.engine!.mae).toBe(0);
    expect(report.pooledWindows).toBe(1); // exactly pC's third-window prediction
    expect(report.maxWindowsPerProduct).toBe(3);
  });

  it("never lets a window inform itself (leave-one-festival-out)", () => {
    // The huge month is the June 2026 window itself; the engine prediction
    // for that window is built from months strictly before 2026-06.
    const history = [
      ...sales("2024-01", 29, 100),
      { month: "2026-06", qty: 5000, stockout: false, stockOnHand: null },
    ];
    const report = runBacktest({
      products: [product("p1", history)],
      festivals: FESTIVALS,
      targetKind: KIND,
      windowDays: 14,
      settings: SETTINGS,
      cutoffDate: TODAY,
    });

    const engine = report.perProduct[0].scores.engine!;
    // Actual 5000; the prediction cannot have seen it.
    expect(engine.windows).toBe(2);
    expect(engine.mae).toBeGreaterThan(0);
    // First window (June 2025, actual 100) was predicted exactly from the
    // flat 100 months before it.
    expect(engine.mae).toBeLessThan(5000);
  });

  it("excludes windows with missing months instead of guessing", () => {
    const report = runBacktest({
      products: [product("p1", sales("2026-01", 6, 100))],
      festivals: FESTIVALS,
      targetKind: KIND,
      windowDays: 14,
      settings: SETTINGS,
      cutoffDate: TODAY,
    });

    // June 2025 is absent from the history, so the first window is not
    // scoreable; only the second window scores.
    expect(report.windowsScored).toBe(1);
    expect(report.overall.engine!.windows).toBe(1);
    expect(report.overall.seasonal_naive).toBeNull();
  });

  it("returns null scores everywhere when there is no scorable window", () => {
    const report = runBacktest({
      products: [product("p1", sales("2024-01", 6, 100))],
      festivals: [],
      targetKind: KIND,
      windowDays: 14,
      settings: SETTINGS,
      cutoffDate: TODAY,
    });
    expect(report.overall.engine).toBeNull();
    expect(report.overall.seasonal_naive).toBeNull();
    expect(report.overall.moving_average).toBeNull();
    expect(report.perProduct[0].winner).toBeNull();
    expect(report.windowsScored).toBe(0);
  });
});
