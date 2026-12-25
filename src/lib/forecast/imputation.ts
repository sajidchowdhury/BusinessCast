/**
 * Stockout detection & demand imputation — pure functions, no database.
 *
 * Phase 4 of the festival roadmap. The core rule of the whole app lives here:
 * a month where the product had NO stock is not a month with low demand —
 * it is a month whose demand was NOT OBSERVED (censored). Its sales are kept
 * untouched in the database forever; the imputed estimate is a separate,
 * derived series computed at read time. No sales row is ever modified.
 *
 * Classification per product-month:
 *   censored       = manual stockout flag, OR closing stock = 0, OR
 *                    zero stock on hand (legacy rows), OR a continuity-filled
 *                    'missing' month — demand must be estimated, never read
 *                    as the truth.
 *   likely-partial = closing stock below ~1 day of typical sales with no
 *                    receipts that month — the product probably sold out
 *                    mid-month; sales are KEPT as observed but flagged.
 *   clean          = everything else, including genuine zero-sales months
 *                    that still had stock on the shelf (those are real
 *                    evidence of low demand).
 *
 * Imputed demand for a censored month = seasonal-typical expectation, in
 * order of preference. No-lookahead rule: without a cutoff, month t is
 * estimated from months ≤ t plus same-month-type history (seasonal shape);
 * with a cutoff, from months ≤ cutoff only — the engine passes the month
 * before a backtest window starts, so a window never helps estimate itself.
 *   1. median of the product's own clean months of the SAME month type,
 *      when there are at least 2 of them;
 *   2. the product's own overall clean level × the pooled month-type ratio
 *      across all products (the roadmap's "pooled across products when the
 *      product's own evidence < 2");
 *   3. the single own clean same-month-type observation, when there is
 *      exactly one;
 *   4. the product's overall clean median (any month type);
 *   5. null — no evidence at all; the engine then treats the month the old
 *      way (excluded), and says so.
 */
import type { SalesPoint } from "./engine";

export type MonthClass = "clean" | "censored" | "likely-partial";

export type CensorReason =
  | "stockout-flag"
  | "closing-stock-zero"
  | "zero-stock-on-hand"
  | "missing-month";

export type ImputationSource =
  | "own-month-type"
  | "pooled-month-type"
  | "own-single-month-type"
  | "own-overall";

export interface DemandPoint extends SalesPoint {
  monthClass: MonthClass;
  censorReason: CensorReason | null;
  /** Estimated demand for censored months; null when there is no evidence. */
  imputedQty: number | null;
  /** How the estimate was produced; null for clean / likely-partial months. */
  imputationSource: ImputationSource | null;
  /**
   * The demand value the forecasting model should read for this month:
   * observed qty for clean / likely-partial months, the imputed estimate for
   * censored months, and null when a censored month cannot be estimated.
   */
  demand: number | null;
}

export interface ClassifiedMonth {
  month: string;
  qty: number;
  monthClass: MonthClass;
  censorReason: CensorReason | null;
}

export interface ImputationOptions {
  /**
   * YYYY-MM (inclusive): only months up to this key may inform any estimate.
   * The engine passes the month before a backtest window starts so that
   * imputed window demand never uses data from inside or after the window.
   */
  cutoff?: string;
  /** Pooled month-type ratios across products ("01".."12"). */
  pooledMonthRatios?: PooledMonthRatios;
}

/** Pooled month-type ratio per calendar month: "01".."12" -> ratio. */
export type PooledMonthRatios = Record<string, number>;

/** ~1 day of typical sales: the likely-partial threshold divisor. */
const DAYS_PER_MONTH = 30;
/** Own same-month-type observations needed before the pooled ratio is preferred. */
const MIN_OWN_MONTH_TYPE = 2;
/** Products with a usable month-type ratio needed before pooling is trusted. */
const MIN_POOLED_PRODUCTS = 2;

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Calendar month type of a YYYY-MM key: "01".."12". */
export function monthType(month: string): string {
  return month.slice(5, 7);
}

/** The month key immediately before the given YYYY-MM key. */
export function previousMonthKey(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/**
 * First-pass classification: which months are censored, without imputation.
 * `typicalMonthly` (for the likely-partial threshold) is derived here from
 * the median of the months that are not censored by the hard rules.
 */
export function classifyMonths(history: SalesPoint[]): ClassifiedMonth[] {
  // Hard censoring rules — row-local, no context needed.
  const hard = history.map((point) => {
    if (point.dataQuality === "missing") {
      return { point, monthClass: "censored" as const, censorReason: "missing-month" as const };
    }
    if (point.stockout) {
      return { point, monthClass: "censored" as const, censorReason: "stockout-flag" as const };
    }
    const endStock =
      point.closingStock !== null && point.closingStock !== undefined
        ? point.closingStock
        : point.stockOnHand;
    if (endStock !== null && endStock !== undefined && endStock === 0) {
      return {
        point,
        monthClass: "censored" as const,
        censorReason:
          point.closingStock !== null && point.closingStock !== undefined
            ? ("closing-stock-zero" as const)
            : ("zero-stock-on-hand" as const),
      };
    }
    return { point, monthClass: null, censorReason: null };
  });

  // Typical monthly sales for the likely-partial threshold: median of the
  // months that survived the hard rules. "~1 day" is approximate by design.
  const survivors = hard.filter((r) => r.monthClass === null).map((r) => r.point.qty);
  const typical = median(survivors);
  const oneDay = typical / DAYS_PER_MONTH;

  return hard.map(({ point, monthClass, censorReason }) => {
    if (monthClass !== null) {
      return { month: point.month, qty: point.qty, monthClass, censorReason };
    }
    const closing = point.closingStock;
    const receipts = point.stockReceived;
    const noReceipts = receipts === null || receipts === undefined || receipts === 0;
    if (
      closing !== null &&
      closing !== undefined &&
      closing > 0 &&
      noReceipts &&
      closing < oneDay
    ) {
      return { month: point.month, qty: point.qty, monthClass: "likely-partial", censorReason: null };
    }
    return { month: point.month, qty: point.qty, monthClass: "clean", censorReason: null };
  });
}

/**
 * Full imputed demand series. Every input point gets a DemandPoint with its
 * class and — for censored months — the estimated demand from the best
 * available evidence. The input array and its objects are never modified.
 */
export function imputeDemandSeries(
  history: SalesPoint[],
  options: ImputationOptions = {},
): DemandPoint[] {
  const { cutoff, pooledMonthRatios } = options;
  const classified = classifyMonths(history);
  const cleanRows = classified.filter((row) => row.monthClass === "clean");

  // The estimator pool for one month: clean months only. With a cutoff every
  // month shares the same fixed pool (backtest mode); without one, each month
  // sees its own past plus same-month-type history (no-lookahead default).
  const poolFor = (month: string) =>
    cutoff !== undefined
      ? cleanRows.filter((row) => row.month <= cutoff)
      : cleanRows.filter(
          (row) => row.month <= month || monthType(row.month) === monthType(month),
        );

  return history.map((point, i) => {
    const row = classified[i];
    if (row.monthClass !== "censored") {
      return {
        ...point,
        monthClass: row.monthClass,
        censorReason: row.censorReason,
        imputedQty: null,
        imputationSource: null,
        demand: point.qty,
      };
    }

    const pool = poolFor(point.month);
    const overallLevel = median(pool.map((r) => r.qty));
    const type = monthType(point.month);
    const sameType = pool.filter((r) => monthType(r.month) === type);
    let imputedQty: number | null = null;
    let source: ImputationSource | null = null;

    if (sameType.length >= MIN_OWN_MONTH_TYPE) {
      imputedQty = median(sameType.map((r) => r.qty));
      source = "own-month-type";
    } else if (
      pooledMonthRatios &&
      pooledMonthRatios[type] !== undefined &&
      overallLevel > 0
    ) {
      imputedQty = overallLevel * pooledMonthRatios[type];
      source = "pooled-month-type";
    } else if (sameType.length === 1) {
      imputedQty = sameType[0].qty;
      source = "own-single-month-type";
    } else if (pool.length > 0) {
      imputedQty = overallLevel;
      source = "own-overall";
    }

    return {
      ...point,
      monthClass: "censored",
      censorReason: row.censorReason,
      imputedQty,
      imputationSource: source,
      demand: imputedQty,
    };
  });
}

/**
 * Pooled month-type ratios across products, for imputing censored months of
 * products with thin own evidence. Per product: ratio_m = median of clean
 * same-month-type sales / overall clean median. Pooled_m = median of those
 * ratios over products, trusted only when at least two products have one.
 *
 * Computed at read time from all histories (today is after every history
 * month, so there is no lookahead for the live forecast). Phase 5's season
 * index will refine this with festival-window exclusion and shrinkage.
 */
export function buildPooledMonthRatios(histories: SalesPoint[][]): PooledMonthRatios {
  const perType: Record<string, number[]> = {};
  for (let m = 1; m <= 12; m += 1) perType[String(m).padStart(2, "0")] = [];

  for (const history of histories) {
    const classified = classifyMonths(history).filter((r) => r.monthClass === "clean");
    const overall = median(classified.map((r) => r.qty));
    if (overall <= 0) continue;
    for (const type of Object.keys(perType)) {
      const sameType = classified.filter((r) => monthType(r.month) === type);
      if (sameType.length < MIN_OWN_MONTH_TYPE) continue;
      perType[type].push(median(sameType.map((r) => r.qty)) / overall);
    }
  }

  const pooled: PooledMonthRatios = {};
  for (const [type, ratios] of Object.entries(perType)) {
    if (ratios.length >= MIN_POOLED_PRODUCTS) {
      pooled[type] = median(ratios);
    }
  }
  return pooled;
}
