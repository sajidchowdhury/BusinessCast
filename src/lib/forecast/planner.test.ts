import { describe, expect, it } from "vitest";
import {
  buildPlannerPayload,
  plannerRisk,
  type PlannerInput,
} from "./planner";
import type { ForecastResult } from "./engine";
import type { PurchaseOrderLite } from "./in-transit";
import { buildTimeline, type TimelinePlan } from "../timeline";

// The roadmap §4 example settings (defaults from 0005/0008).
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
    productCode: null,
    baseDemand: 100,
    festivalIndex: 1.5,
    forecast: 500,
    low: 375,
    high: 650,
    safetyStock: 50,
    currentStock: 120,
    arrivingStock: 80,
    orderQty: 350,
    investment: null,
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
    explanation: [],
    ...overrides,
  };
}

function po(overrides: Partial<PurchaseOrderLite>): PurchaseOrderLite {
  return {
    productId: "p1",
    ref: "PO-1",
    qty: 100,
    mode: "sea",
    orderDate: "2026-11-01",
    shipDate: null,
    etaDate: "2027-01-15",
    receivedDate: null,
    status: "shipped",
    ...overrides,
  };
}

const festival = { kind: "eid_fitr" as const, name: "Eid-ul-Fitr", date: "2027-03-10" };

function input(overrides: Partial<PlannerInput>): PlannerInput {
  return {
    festival,
    today: "2026-12-25",
    results: [result({})],
    purchaseOrders: [],
    timeline,
    ...overrides,
  };
}

describe("buildPlannerPayload", () => {
  it("joins the Phase 5 order, Phase 2 in-transit and Phase 6 order-by dates", () => {
    const payload = buildPlannerPayload(
      input({
        purchaseOrders: [po({})],
      }),
    );

    expect(payload.festival).toEqual(festival);
    // Phase 6 timeline rides along with both order-by dates, shutdown-aware:
    // sea Dec 14 (clear), air pulled Jan 11 -> Dec 13 across the CNY closure.
    expect(payload.timeline.chains.sea.orderDate).toBe("2026-12-14");
    expect(payload.timeline.chains.air.orderDate).toBe("2026-12-13");
    expect(payload.timeline.chains.air.shutdownShiftDays).toBe(29);

    const item = payload.items[0];
    expect(item.p50).toBe(500);
    expect(item.p90).toBe(650);
    expect(item.recommendedOrder).toBe(350);
    expect(item.currentStock).toBe(120);
    expect(item.arrivingStock).toBe(80);
    // zero-stockout order = P90 + safety − current − arriving = 650+50-120-80
    expect(item.zeroStockoutOrder).toBe(500);
    expect(item.undatedUnits).toBe(0);
  });

  it("reports open POs with no ETA separately, never as arriving", () => {
    const payload = buildPlannerPayload(
      input({
        // The caller already fed the engine the arriving stock (0 here —
        // the only open PO has no ETA); the planner reports it per product.
        results: [result({ arrivingStock: 0 })],
        purchaseOrders: [
          po({ productId: "p1", ref: "PO-2", etaDate: null, status: "ordered" }),
        ],
      }),
    );
    expect(payload.items[0].arrivingStock).toBe(0);
    expect(payload.items[0].undatedUnits).toBe(100);
    expect(payload.notices.some((n) => n.includes("no expected arrival date"))).toBe(
      true,
    );
  });

  it("floors the zero-stockout order at zero", () => {
    const payload = buildPlannerPayload(
      input({
        results: [
          result({ high: 650, safetyStock: 50, currentStock: 5000, orderQty: 0 }),
        ],
      }),
    );
    expect(payload.items[0].zeroStockoutOrder).toBe(0);
    expect(payload.items[0].recommendedOrder).toBe(0);
  });

  it("sums totals across products", () => {
    const payload = buildPlannerPayload(
      input({
        results: [
          result({ productId: "p1", forecast: 500, high: 650, orderQty: 350, investment: 7000 }),
          result({
            productId: "p2",
            productName: "Saree",
            forecast: 300,
            high: 400,
            orderQty: 200,
            investment: 6000,
            arrivingStock: 0,
          }),
        ],
      }),
    );
    expect(payload.totals.p50).toBe(800);
    expect(payload.totals.p90).toBe(1050);
    expect(payload.totals.recommendedOrder).toBe(550);
    expect(payload.totals.zeroStockoutOrder).toBe(500 + (400 + 50 - 120 - 0));
    expect(payload.totals.investment).toBe(13000);
  });

  it("returns a null investment total when no product has a cost price", () => {
    const payload = buildPlannerPayload(input({}));
    expect(payload.totals.investment).toBeNull();
  });

  it("carries the timeline's collision warnings into notices", () => {
    const payload = buildPlannerPayload(input({}));
    const airWarning = payload.notices.find((n) => n.startsWith("Air chain:"));
    expect(airWarning).toBeTruthy();
    expect(airWarning).toContain("Chinese New Year closure");
    expect(airWarning).toContain("order by 2026-12-13 instead of 2027-01-11");
    // The sea chain is clear, so only the air warning appears.
    expect(payload.notices.filter((n) => n.startsWith("Sea chain:"))).toHaveLength(0);
  });

  it("keeps the input order and passes products without POs through", () => {
    const payload = buildPlannerPayload(
      input({
        purchaseOrders: [po({ productId: "other", qty: 999 })],
      }),
    );
    expect(payload.items).toHaveLength(1);
    expect(payload.items[0].arrivingStock).toBe(80);
    expect(payload.items[0].undatedUnits).toBe(0);
  });

  it("carries the engine's explanation lines for the Why? expansion", () => {
    const payload = buildPlannerPayload(
      input({
        results: [result({ explanation: ["Base demand 100 units/month."] })],
      }),
    );
    expect(payload.items[0].explanation).toEqual(["Base demand 100 units/month."]);
  });
});

describe("plannerRisk", () => {
  const item = buildPlannerPayload(input({})).items[0];

  it("flags stockout risk when the shelf cannot cover P50", () => {
    const risk = plannerRisk({
      ...item,
      p50: 500,
      p90: 650,
      currentStock: 120,
      arrivingStock: 80, // cover 200 < P50
    });
    expect(risk.stockoutRisk).toBe("high");
    expect(risk.leftoverRisk).toBe(false);
    expect(risk.label).toBe("Stockout risk");
  });

  it("flags short-of-P90 when the shelf covers the median but not the range", () => {
    const risk = plannerRisk({
      ...item,
      p50: 500,
      p90: 650,
      currentStock: 400,
      arrivingStock: 200, // cover 600: P50 ≤ cover < P90
    });
    expect(risk.stockoutRisk).toBe("medium");
    expect(risk.label).toBe("Short of P90");
  });

  it("flags leftover risk once the shelf covers P90", () => {
    const risk = plannerRisk({
      ...item,
      p50: 500,
      p90: 650,
      currentStock: 700,
      arrivingStock: 0,
    });
    expect(risk.stockoutRisk).toBeNull();
    expect(risk.leftoverRisk).toBe(true);
    expect(risk.label).toBe("Leftover risk");
  });

  it("shows the mild in-range chip between P50 and P90, and leftover at the line", () => {
    const justUnder = plannerRisk({
      ...item,
      p50: 500,
      p90: 650,
      currentStock: 600,
      arrivingStock: 49, // cover 649: P50 ≤ cover < P90
    });
    expect(justUnder.stockoutRisk).toBe("medium");
    expect(justUnder.leftoverRisk).toBe(false);
    expect(justUnder.label).toBe("Short of P90");

    // Cover that reaches P90 means further ordering strands units.
    const atP90 = plannerRisk({
      ...item,
      p50: 500,
      p90: 650,
      currentStock: 600,
      arrivingStock: 50, // cover 650 = P90
    });
    expect(atP90.stockoutRisk).toBeNull();
    expect(atP90.leftoverRisk).toBe(true);
    expect(atP90.label).toBe("Leftover risk");
  });

  it("stays calm for products with no forecast at all", () => {
    const risk = plannerRisk({
      ...item,
      p50: 0,
      p90: 0,
      currentStock: 120,
      arrivingStock: 80,
    });
    expect(risk.stockoutRisk).toBeNull();
    expect(risk.leftoverRisk).toBe(false);
    expect(risk.label).toBe("OK");
  });
});
