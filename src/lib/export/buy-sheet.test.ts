import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import {
  BUY_SHEET_HEADER,
  BUY_SHEET_SHEET_NAME,
  buildBuySheetWorkbook,
  buySheetRows,
} from "./buy-sheet";
import { buildPlannerPayload, type PlannerRow } from "../forecast/planner";
import type { ForecastResult } from "../forecast/engine";
import { buildTimeline, type TimelinePlan } from "../timeline";

// The roadmap §4 example settings (same fixture as planner.test.ts).
const TIMELINE_SETTINGS = {
  stockReadyDays: 14,
  productionDays: 30,
  seaShippingDays: 35,
  airShippingDays: 7,
  customsDays: 7,
};
const CNY_2027 = [
  { name: "Chinese New Year", startDate: "2027-01-25", endDate: "2027-02-22" },
];
const timeline: TimelinePlan = buildTimeline(
  "2027-03-10",
  "2026-12-25",
  TIMELINE_SETTINGS,
  CNY_2027,
);

function result(overrides: Partial<ForecastResult>): ForecastResult {
  return {
    productId: "p1",
    productName: "Panjabi",
    productCode: "PNJ-1",
    baseDemand: 100,
    festivalIndex: 1.5,
    forecast: 500,
    low: 375,
    high: 650,
    safetyStock: 50,
    currentStock: 120,
    arrivingStock: 80,
    orderQty: 350,
    investment: 7000,
    confidence: "Medium",
    mape: 12.5,
    mapePooled: 12.5,
    scoredWindows: 2,
    pooledScoredWindows: 2,
    backtestMonths: 2,
    historyMonths: 24,
    censoredMonths: 1,
    imputedMonths: 1,
    indexSamples: [],
    seasonIndex: {},
    seasonModel: "separated",
    upliftEvidence: "own",
    growthSource: "manual",
    growthPercentApplied: 0,
    spread: 0.3,
    band: 0.3,
    explanation: ["Base demand 100 units/month."],
    ...overrides,
  };
}

const festival = { kind: "eid_fitr" as const, name: "Eid-ul-Fitr", date: "2027-03-10" };

const payload = buildPlannerPayload({
  festival,
  today: "2026-12-25",
  results: [
    result({}),
    result({
      productId: "p2",
      productName: "Saree",
      productCode: null,
      forecast: 300,
      high: 400,
      safetyStock: 50,
      currentStock: 0,
      arrivingStock: 0,
      orderQty: 350,
      investment: 6000,
    }),
  ],
  purchaseOrders: [],
  timeline,
});

function row(productId: string, overrides: Partial<PlannerRow>): PlannerRow {
  const item = payload.items.find((i) => i.productId === productId)!;
  return {
    ...item,
    abc: "A",
    monthsObserved: 24,
    censoredMonths: 1,
    likelyPartialMonths: 0,
    qualityFlags: 0,
    censoredShare: 4,
    risk: {
      stockoutRisk: null,
      leftoverRisk: false,
      label: "OK",
    },
    ...overrides,
  };
}

const rows: PlannerRow[] = [
  row("p1", {
    abc: "A",
    risk: { stockoutRisk: "high", leftoverRisk: false, label: "Stockout risk" },
  }),
  row("p2", {
    abc: "B",
    risk: { stockoutRisk: "high", leftoverRisk: false, label: "Stockout risk" },
  }),
];

describe("buySheetRows", () => {
  it("carries the same numbers as the screen, including a matching totals row", () => {
    const aoa = buySheetRows(payload, rows, { stockAsOf: "2026-12-24", windowDays: 60 });

    const headerIndex = aoa.findIndex((r) => r[0] === "Product");
    expect(aoa[headerIndex]).toEqual(BUY_SHEET_HEADER);

    // Item rows: one per product, in order, with the payload's numbers.
    const first = aoa[headerIndex + 1];
    expect(first[0]).toBe("Panjabi");
    expect(first[3]).toBe(500); // P50
    expect(first[4]).toBe(650); // P90
    expect(first[8]).toBe(350); // recommended
    expect(first[9]).toBe(500); // zero-stockout
    expect(first[10]).toBe("2026-12-14"); // sea order-by (shutdown-aware)
    expect(first[11]).toBe("2026-12-13"); // air order-by
    expect(first[13]).toBe("Stockout risk");

    // TOTAL row equals payload.totals — the same numbers as the cards.
    const total = aoa[aoa.length - 1];
    expect(total[0]).toBe("TOTAL");
    expect(total[3]).toBe(payload.totals.p50);
    expect(total[4]).toBe(payload.totals.p90);
    expect(total[8]).toBe(payload.totals.recommendedOrder);
    expect(total[9]).toBe(payload.totals.zeroStockoutOrder);
    expect(total[14]).toBe(payload.totals.investment);
    // 13000 = 7000 + 6000, and the per-item investments really sum to it.
    expect(payload.totals.investment).toBe(13000);
  });

  it("shows the stock as-of date and festival header block", () => {
    const aoa = buySheetRows(payload, rows, { stockAsOf: "2026-12-24", windowDays: 60 });
    expect(aoa[0][0]).toContain("Buy sheet");
    expect(aoa[0][1]).toBe("2027-03-10");
    expect(aoa[2]).toEqual(["Stock counted as of", "2026-12-24"]);
    expect(aoa[3]).toEqual(["Order by (sea)", "2026-12-14"]);
    expect(aoa[4]).toEqual(["Order by (air)", "2026-12-13"]);
  });

  it("round-trips through SheetJS with the totals intact", () => {
    const wb = buildBuySheetWorkbook(payload, rows, {
      stockAsOf: "2026-12-24",
      windowDays: 60,
    });
    expect(wb.SheetNames).toEqual([BUY_SHEET_SHEET_NAME]);
    const back = XLSX.utils.sheet_to_json(wb.Sheets[BUY_SHEET_SHEET_NAME], {
      header: 1,
    }) as unknown[][];
    const total = back[back.length - 1];
    expect(total[0]).toBe("TOTAL");
    expect(total[3]).toBe(payload.totals.p50);
    expect(total[8]).toBe(payload.totals.recommendedOrder);
    expect(total[9]).toBe(payload.totals.zeroStockoutOrder);
  });
});
