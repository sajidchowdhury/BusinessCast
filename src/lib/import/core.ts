/** Shared types and month-header parsing for the Excel importers. */

export type MonthKey = string; // "YYYY-MM"

export interface ParsedMonth {
  key: MonthKey;
  label: string; // header text as it appeared in the file
}

export interface InvalidRow {
  location: string; // e.g. "Sheet 1, row 15"
  reason: string;
}

/** A raw cell as SheetJS returns it (sheet_to_json with header:1, raw:true). */
export type Cell = string | number | boolean | null | undefined;
export type AOA = Cell[][];

/** Data quality of one stored product-month row (migration 0006). */
export type DataQuality = "ok" | "reconciles" | "discrepancy" | "missing";

export interface ParsedSalesProduct {
  sheetRow: number; // 1-based row number in the sheet, for error messages
  name: string;
  picNo: string | null;
  code: string | null; // code found on the paired "Total" row
  months: Partial<Record<MonthKey, number>>;
  totalFromColumn: number | null; // the file's own "Total" column, for cross-checks only
  /** Optional stock snapshot and stockout flag from the clean template. */
  stockOnHand?: Partial<Record<MonthKey, number>>;
  stockouts?: Partial<Record<MonthKey, boolean>>;
  /** Measurement unit from the Products sheet (pcs, kg, set). */
  unit?: string | null;
  /** Product category from the Products sheet, when the file has one. */
  category?: string | null;
  /** Monthly stock movements (migration 0006). Blank = not provided. */
  openingStock?: Partial<Record<MonthKey, number>>;
  stockReceived?: Partial<Record<MonthKey, number>>;
  closingStock?: Partial<Record<MonthKey, number>>;
  adjustments?: Partial<Record<MonthKey, number>>;
  /** Per-row reconciliation result; 'missing' is set by the continuity fill. */
  dataQuality?: Partial<Record<MonthKey, DataQuality>>;
}

export interface ParsedSales {
  months: ParsedMonth[];
  products: ParsedSalesProduct[];
  invalid: InvalidRow[];
  structuralSkipped: number; // headers, grand-total row, empty rows
  warnings: string[];
  /** sum over all products and months, computed by code */
  grandTotal: number;
  /** sum of the file's own Total column, for the sanity check; null when the file has none */
  grandTotalFromFile: number | null;
}

export type OrderKind = "projected" | "order" | "will_receive" | "actual";

export const ORDER_KIND_LABELS: Record<OrderKind, string> = {
  projected: "Projected",
  order: "Order",
  will_receive: "Will Receive",
  actual: "Present Stock / Actual Sales",
};

export interface ParsedOrderProduct {
  sheet: string;
  sheetRow: number;
  name: string;
  /** Product code from the clean template; the original order file has none. */
  code?: string | null;
  picNo: string | null;
  category: string; // sheet name
  /** Measurement unit from the Products sheet (pcs, kg, set). */
  unit?: string | null;
  priceRange: string | null; // High / Mid / Low
  cp: number | null;
  supplier: string | null;
  kinds: Partial<Record<OrderKind, Partial<Record<MonthKey, number>>>>;
}

export interface ParsedOrders {
  months: ParsedMonth[];
  products: ParsedOrderProduct[];
  invalid: InvalidRow[];
  structuralSkipped: number;
  warnings: string[];
  totals: Record<OrderKind, number>;
}

/** Normalize a cell to trimmed string, empty string when blank. */
export function cellText(cell: Cell): string {
  if (cell === null || cell === undefined) return "";
  return String(cell).trim();
}

/**
 * Parse a month header into a MonthKey.
 * Handles "01/2025", "Jan'27", "April’27", "Sep 27".
 * Returns null when the text is not a month header.
 */
export function parseMonthHeader(text: string): MonthKey | null {
  const s = text.trim().replace(/’/g, "'");

  // "2025-01" or "2025-01-31" — the clean template format
  let m = s.match(/^(\d{4})-(\d{1,2})(?:-\d{1,2})?$/);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    if (month >= 1 && month <= 12) return `${year}-${String(month).padStart(2, "0")}`;
    return null;
  }

  // "01/2025" or "1/2025"
  m = s.match(/^(\d{1,2})\/(\d{4})$/);
  if (m) {
    const month = Number(m[1]);
    const year = Number(m[2]);
    if (month >= 1 && month <= 12) return `${year}-${String(month).padStart(2, "0")}`;
    return null;
  }

  // "Jan'27", "April'27", "Sep 27", "December 2027"
  m = s.match(/^([A-Za-z]{3,9})[' ]?(\d{2}|\d{4})$/);
  if (m) {
    const month = MONTH_NAMES.indexOf(m[1].slice(0, 3).toLowerCase());
    if (month === -1) return null;
    let year = Number(m[2]);
    if (m[2].length === 2) year += 2000;
    return `${year}-${String(month + 1).padStart(2, "0")}`;
  }
  return null;
}

const MONTH_NAMES = [
  "jan", "feb", "mar", "apr", "may", "jun",
  "jul", "aug", "sep", "oct", "nov", "dec",
];

/**
 * Parse a quantity cell. Blank/null -> null (no value).
 * Anything that is not a non-negative integer is an error message string.
 */
export function parseQty(cell: Cell, what: string): number | string | null {
  if (cell === null || cell === undefined || cellText(cell) === "") return null;
  if (typeof cell === "number") {
    if (!Number.isInteger(cell)) return `${what} is not a whole number (${cell}).`;
    if (cell < 0) return `${what} is negative (${cell}).`;
    return cell;
  }
  const s = cellText(cell).replace(/,/g, "");
  if (/^\d+$/.test(s)) return Number(s);
  return `${what} is not a number ("${cellText(cell)}").`;
}

/**
 * Parse a money cell (cost price). Blank/null -> null.
 * Allows decimals; anything non-numeric returns an error message string.
 */
export function parseMoney(cell: Cell, what: string): number | string | null {
  if (cell === null || cell === undefined || cellText(cell) === "") return null;
  if (typeof cell === "number") {
    if (cell < 0 || !Number.isFinite(cell)) return `${what} is not a valid price (${cell}).`;
    return cell;
  }
  const s = cellText(cell).replace(/,/g, "");
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  return `${what} is not a number ("${cellText(cell)}").`;
}

/** Sum helper used everywhere so totals are always computed the same way. */
export function sumMonths(map: Partial<Record<MonthKey, number>>): number {
  let t = 0;
  for (const k in map) t += map[k] ?? 0;
  return t;
}
