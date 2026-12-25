/**
 * Buy-sheet export (Phase 7): the Planner screen's numbers as an .xlsx
 * workbook, built with the already-bundled SheetJS (guardrail 5: no new
 * dependency).
 *
 * The rows are produced by ONE pure function that takes the same
 * PlannerPayload + PlannerRow list the screen renders — the export cannot
 * drift from the screen. The totals row repeats payload.totals, which is
 * what the totals cards on the screen show (asserted by test).
 */
import * as XLSX from "xlsx";
import type { PlannerPayload, PlannerRow } from "../forecast/planner";

export const BUY_SHEET_SHEET_NAME = "Buy sheet";

export interface BuySheetOptions {
  /** The as-of date of the current-stock counts shown on the sheet. */
  stockAsOf?: string | null;
  /** Festival window length in days (Settings), for the header line. */
  windowDays?: number;
  /** Business name for the title line, when available. */
  businessName?: string | null;
}

/** Column headers, identical to the on-screen table's order. */
export const BUY_SHEET_HEADER: string[] = [
  "Product",
  "Code",
  "ABC",
  "P50",
  "P90",
  "Current stock",
  "In-transit",
  "Undated PO",
  "Recommended order",
  "Zero-stockout order",
  "Order by (sea)",
  "Order by (air)",
  "Confidence",
  "Risk",
  "Investment",
];

type Cell = string | number | null;

/**
 * The full AOA (array of arrays) of the buy sheet: title block, header
 * row, one row per item in the given order, and a TOTAL row whose numbers
 * are exactly payload.totals — the same numbers as the screen's cards.
 */
export function buySheetRows(
  payload: PlannerPayload,
  rows: PlannerRow[],
  opts: BuySheetOptions = {},
): Cell[][] {
  const aoa: Cell[][] = [
    [
      opts.businessName
        ? `${opts.businessName} — buy sheet`
        : `Buy sheet — ${payload.festival.name}`,
      payload.festival.date,
    ],
    [
      `Festival window: ${opts.windowDays ?? "—"} days before ${payload.festival.name}`,
      `Plan made ${payload.today}`,
    ],
    ["Stock counted as of", opts.stockAsOf ?? "not counted yet"],
    ["Order by (sea)", payload.timeline.chains.sea.orderDate],
    ["Order by (air)", payload.timeline.chains.air.orderDate],
    [],
    BUY_SHEET_HEADER,
  ];

  for (const r of rows) {
    aoa.push([
      r.productName,
      r.productCode ?? "",
      r.abc,
      r.p50,
      r.p90,
      r.currentStock,
      r.arrivingStock,
      r.undatedUnits,
      r.recommendedOrder,
      r.zeroStockoutOrder,
      payload.timeline.chains.sea.orderDate,
      payload.timeline.chains.air.orderDate,
      r.confidence,
      r.risk.label,
      r.investment ?? "",
    ]);
  }

  // TOTAL row — payload.totals, the exact numbers the screen cards show.
  // Columns without a screen total (stock, arriving, dates, badges) stay blank.
  aoa.push([
    "TOTAL",
    "",
    "",
    payload.totals.p50,
    payload.totals.p90,
    "",
    "",
    "",
    payload.totals.recommendedOrder,
    payload.totals.zeroStockoutOrder,
    "",
    "",
    "",
    "",
    payload.totals.investment ?? "",
  ]);

  return aoa;
}

/** Build the workbook (one sheet) from the same rows. */
export function buildBuySheetWorkbook(
  payload: PlannerPayload,
  rows: PlannerRow[],
  opts: BuySheetOptions = {},
): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(buySheetRows(payload, rows, opts));
  ws["!cols"] = BUY_SHEET_HEADER.map((header, i) => ({
    wch: i === 0 ? 28 : header.length + 4,
  }));
  XLSX.utils.book_append_sheet(wb, ws, BUY_SHEET_SHEET_NAME);
  return wb;
}

/** Trigger the browser download of the buy sheet. Client-side only. */
export function downloadBuySheet(
  payload: PlannerPayload,
  rows: PlannerRow[],
  opts: BuySheetOptions = {},
): void {
  const wb = buildBuySheetWorkbook(payload, rows, opts);
  XLSX.writeFile(wb, `buy-sheet-${payload.festival.date}-${payload.festival.kind}.xlsx`);
}
