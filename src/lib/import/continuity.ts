/**
 * Pure helpers for stock-movement quality: the reconciliation check and the
 * month continuity validator. Kept free of database and Excel code so both
 * are unit-testable without a file or a connection (same pattern as plan.ts).
 *
 * Reconciliation rule (the only escape hatch is the Adjustments column):
 *   Expected closing = opening + received - sold + adjustments
 * A row that does not balance is stored as-is with data_quality =
 * 'discrepancy' — the app never silently corrects the owner's numbers.
 *
 * Continuity rule: a missing month is NOT a zero-sales month. Inside a
 * product's own observed span, a skipped month is filled with qty = 0 and
 * data_quality = 'missing', which the forecast treats as unobserved demand
 * (censored), never as proof of low demand.
 */
import type { MonthKey, ParsedSalesProduct } from "./core";

export type ReconcileInput = {
  qty: number;
  opening: number | null;
  received: number | null;
  closing: number | null;
  adjustments: number | null;
};

/**
 * 'ok'          — no stock columns to check (legacy row)
 * 'reconciles'  — closing matches opening + received - sold + adjustments
 * 'discrepancy' — the arithmetic does not balance
 *
 * Blank columns count as 0 once ANY stock column is provided — a trader who
 * tracks stock usually leaves "no receipts" blank rather than writing 0.
 */
export function checkReconciliation(input: ReconcileInput): "ok" | "reconciles" | "discrepancy" {
  const { qty, opening, received, closing, adjustments } = input;
  if (opening === null && received === null && closing === null && adjustments === null) {
    return "ok";
  }
  const expected =
    (opening ?? 0) + (received ?? 0) - qty + (adjustments ?? 0);
  return expected === (closing ?? 0) ? "reconciles" : "discrepancy";
}

/** All months from `from` to `to` inclusive, as YYYY-MM keys. */
export function monthRange(from: MonthKey, to: MonthKey): MonthKey[] {
  const out: MonthKey[] = [];
  if (to < from) return out;
  let [y, m] = from.split("-").map(Number);
  const [endY, endM] = to.split("-").map(Number);
  while (y < endY || (y === endY && m <= endM)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

/** Months missing between the earliest and latest month of the keys given. */
export function missingMonths(keys: MonthKey[]): MonthKey[] {
  if (keys.length === 0) return [];
  const sorted = [...keys].sort();
  const present = new Set(sorted);
  return monthRange(sorted[0], sorted[sorted.length - 1]).filter((m) => !present.has(m));
}

export interface FillResult {
  products: ParsedSalesProduct[];
  /** product-month rows added by the fill */
  rowsAdded: number;
  /** months entirely absent from the file (no product has them) */
  fileGaps: MonthKey[];
}

/**
 * Fill each product's skipped months inside ITS OWN span (first..last month
 * observed for that product) with qty 0 and data_quality 'missing'.
 *
 * Span-limited on purpose: a product first seen in June must not get five
 * fake zero months before it existed. Months entirely absent from the file
 * are reported as `fileGaps` and left to the caller to surface.
 */
export function fillMissingMonths(products: ParsedSalesProduct[]): FillResult {
  const allMonths = new Set<MonthKey>();
  const out: ParsedSalesProduct[] = [];
  let rowsAdded = 0;

  for (const product of products) {
    const keys = Object.keys(product.months).sort();
    for (const key of keys) allMonths.add(key);
    const filled: ParsedSalesProduct = { ...product };
    for (const month of missingMonths(keys)) {
      filled.months = { ...filled.months, [month]: 0 };
      filled.dataQuality = { ...filled.dataQuality, [month]: "missing" };
      rowsAdded += 1;
    }
    out.push(filled);
  }

  return { products: out, rowsAdded, fileGaps: missingMonths([...allMonths]) };
}
