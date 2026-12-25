/**
 * Planner payload (Phase 6): one pure structure that joins the three
 * ingredients the Planner screen (Phase 7) needs for a festival:
 *
 *   1. The Phase 5 forecast per product — P50 / P90 and the recommended
 *      order (order = P50 + safety − current − arriving), computed by
 *      computeForecast; the planner never re-derives demand.
 *   2. The Phase 2 in-transit view — open purchase orders with an ETA on
 *      or before the festival date, plus the open orders with NO ETA that
 *      are reported separately instead of silently ignored.
 *   3. The Phase 6 order-by dates — the shutdown-aware sea/air timeline.
 *
 * STRICT RULES carried over unchanged:
 *   - A purchase order is NEVER demand (audit D-7). POs only appear here
 *     as arriving units and notices.
 *   - Observed sales are never modified; the planner only reads results.
 *
 * Pure function, no database: the caller (page) fetches rows, runs the
 * engine, then hands everything in. Unit-tested with mocked POs.
 */
import type { Confidence, ForecastResult } from "./engine";
import { openWithoutEta, type PurchaseOrderLite } from "./in-transit";
import type { Festival } from "../festivals";
import type { TimelinePlan } from "../timeline";

export interface PlannerItem {
  productId: string;
  productName: string;
  productCode: string | null;
  /** P50 window demand (engine v2). */
  p50: number;
  /** P90 window demand — the zero-stockout quantity. */
  p90: number;
  currentStock: number;
  /** Open PO units with an ETA on or before the festival date. */
  arrivingStock: number;
  /** Open PO units with no ETA yet — reported, never counted. */
  undatedUnits: number;
  /** Recommended order on the P50 number (engine orderQty). */
  recommendedOrder: number;
  /** Order that also covers P90: max(0, P90 + safety − current − arriving). */
  zeroStockoutOrder: number;
  /** recommendedOrder × cost price, when the product has one. */
  investment: number | null;
  confidence: Confidence;
  /** Where the festival uplift came from (own / pooled / insufficient). */
  upliftEvidence: ForecastResult["upliftEvidence"];
}

export interface PlannerTotals {
  p50: number;
  p90: number;
  recommendedOrder: number;
  zeroStockoutOrder: number;
  investment: number | null;
}

export interface PlannerPayload {
  festival: Festival;
  today: string;
  /** Shutdown-aware order-by dates per mode (Phase 6 buildTimeline). */
  timeline: TimelinePlan;
  /** Same order as the input results — the screen decides sorting. */
  items: PlannerItem[];
  totals: PlannerTotals;
  /** Shared, non-per-item notices (undated POs, closure collisions). */
  notices: string[];
}

export interface PlannerInput {
  festival: Festival;
  today: string;
  /** One computeForecast result per product, already fed current + arriving stock. */
  results: ForecastResult[];
  /** The owner's purchase orders (Phase 2). */
  purchaseOrders: PurchaseOrderLite[];
  /** buildTimeline output for this festival (Phase 6). */
  timeline: TimelinePlan;
}

export function buildPlannerPayload(input: PlannerInput): PlannerPayload {
  const undated = openWithoutEta(input.purchaseOrders);
  const undatedTotal = [...undated.values()].reduce((t, q) => t + q, 0);

  const items: PlannerItem[] = input.results.map((r) => ({
    productId: r.productId,
    productName: r.productName,
    productCode: r.productCode,
    p50: r.forecast,
    p90: r.high,
    currentStock: r.currentStock,
    arrivingStock: r.arrivingStock,
    undatedUnits: undated.get(r.productId) ?? 0,
    recommendedOrder: r.orderQty,
    // Same convention as the engine's orderQty (ceiled, floored at 0).
    zeroStockoutOrder: Math.max(
      0,
      Math.ceil(r.high + r.safetyStock - r.currentStock - r.arrivingStock),
    ),
    investment: r.investment,
    confidence: r.confidence,
    upliftEvidence: r.upliftEvidence,
  }));

  const priced = items.filter((i) => i.investment !== null);
  const totals: PlannerTotals = {
    p50: items.reduce((t, i) => t + i.p50, 0),
    p90: items.reduce((t, i) => t + i.p90, 0),
    recommendedOrder: items.reduce((t, i) => t + i.recommendedOrder, 0),
    zeroStockoutOrder: items.reduce((t, i) => t + i.zeroStockoutOrder, 0),
    investment:
      priced.length > 0
        ? priced.reduce((t, i) => t + (i.investment ?? 0), 0)
        : null,
  };

  const notices: string[] = [];
  if (undatedTotal > 0) {
    notices.push(
      `${undatedTotal.toLocaleString()} unit${undatedTotal === 1 ? " is" : "s are"} on open purchase orders with no expected arrival date, so not counted as arriving. Add the ETA on Settings → Purchase orders to include them.`,
    );
  }
  for (const mode of ["sea", "air"] as const) {
    for (const warning of input.timeline.chains[mode].warnings) {
      notices.push(`${mode === "sea" ? "Sea" : "Air"} chain: ${warning.message}`);
    }
  }

  return {
    festival: input.festival,
    today: input.today,
    timeline: input.timeline,
    items,
    totals,
    notices,
  };
}
