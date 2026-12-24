/**
 * Pure planning helpers for the import save step.
 *
 * Kept separate from import-save.ts so the arithmetic and the
 * "which stored rows does this import replace" rule can be unit-tested
 * without a database. Every total here is computed by code.
 */
import {
  type OrderKind,
  type ParsedOrderProduct,
  type ParsedSalesProduct,
  sumMonths,
} from "./core";

export const ORDER_KINDS: OrderKind[] = ["projected", "order", "will_receive", "actual"];

/** Sum of every month cell of the given sales products. */
export function sumSalesProducts(products: ParsedSalesProduct[]): number {
  return products.reduce((total, p) => total + sumMonths(p.months), 0);
}

/** Per-kind totals for the given order products. */
export function sumOrderKinds(products: ParsedOrderProduct[]): Record<OrderKind, number> {
  const totals: Record<OrderKind, number> = {
    projected: 0,
    order: 0,
    will_receive: 0,
    actual: 0,
  };
  for (const p of products) {
    for (const kind of ORDER_KINDS) totals[kind] += sumMonths(p.kinds[kind] ?? {});
  }
  return totals;
}

/** Grand total over all four order columns (matches the dashboard's row sum). */
export function sumOrdersTotal(products: ParsedOrderProduct[]): number {
  const kinds = sumOrderKinds(products);
  return kinds.projected + kinds.order + kinds.will_receive + kinds.actual;
}

export interface ExistingRowKey {
  id: string;
  month: string;
  product_id: string;
}

export interface NewRowKey {
  product_id: string;
  month: string;
}

/** Normalize a stored date or a "YYYY-MM-01" string to "YYYY-MM". */
export function monthKey(value: string): string {
  return String(value).slice(0, 7);
}

/**
 * Ids of stored rows that the new import replaces.
 *
 * Rule: an import replaces a stored row only when BOTH the product and the
 * month match. Rows for other products, other months, or products the user
 * unticked in the preview are left untouched. Re-uploading the same file
 * therefore deletes exactly the rows it is about to insert again, and the
 * grand total cannot double.
 */
export function replacedRowIds(existing: ExistingRowKey[], next: NewRowKey[]): string[] {
  const wanted = new Set(next.map((r) => `${r.product_id}|${monthKey(r.month)}`));
  const ids: string[] = [];
  for (const row of existing) {
    if (wanted.has(`${row.product_id}|${monthKey(row.month)}`)) ids.push(row.id);
  }
  return ids;
}
