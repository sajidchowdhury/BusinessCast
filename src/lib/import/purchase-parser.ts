/**
 * Parser for China purchase orders — the template's "Purchases" sheet and
 * any sheet with the same headers (used by the Settings "fill from sheet").
 *
 * A purchase order is a shipment record: order date, quantity, sea or air,
 * and the dates it moved. It is NEVER demand — the demand forecast only ever
 * reads sales_rows. POs feed two things (roadmap input 5):
 *   - in-transit stock: open orders with an expected arrival (ETA);
 *   - lead-time learning: order date -> received date.
 *
 * Columns (required: Product Code, Order Date, Qty):
 *   Ref | Product Code | Product Name | Order Date | Qty | Mode |
 *   Ship Date | ETA (Expected Arrival) | Received Date | Status | Notes
 */
import {
  type AOA,
  type Cell,
  type InvalidRow,
  cellText,
  parseQty,
} from "./core";
import { colAny, colOf, findHeader, isBlankRow } from "./sheet";

export type PurchaseMode = "sea" | "air";
export type PurchaseStatus = "ordered" | "shipped" | "received" | "cancelled";

export interface ParsedPurchaseOrderRow {
  sheetRow: number;
  code: string;
  name: string | null;
  ref: string | null;
  /** YYYY-MM-DD, required. */
  orderDate: string;
  qty: number;
  mode: PurchaseMode | null;
  shipDate: string | null;
  /** Expected arrival in Bangladesh (YYYY-MM-DD) or null when unknown. */
  etaDate: string | null;
  receivedDate: string | null;
  status: PurchaseStatus;
  note: string | null;
}

export interface ParsedPurchases {
  orders: ParsedPurchaseOrderRow[];
  invalid: InvalidRow[];
  warnings: string[];
}

/**
 * Result of parsing one date cell.
 * null = the cell was blank (fine for optional dates);
 * ok = the YYYY-MM-DD value; error = a human-readable problem.
 */
export type DateParse = { ok: true; value: string } | { ok: false; error: string } | null;

/**
 * Parse a date cell into YYYY-MM-DD. Accepts ISO text (2026-11-05),
 * DD/MM/YYYY (the Bangladesh convention) and Excel serial numbers (Excel
 * converts typed dates into numbers, so raw sheets deliver 46270).
 */
export function parseDateCell(cell: Cell, what: string): DateParse {
  if (cell === null || cell === undefined || cellText(cell) === "") return null;

  // SheetJS can deliver Date objects when the caller reads with cellDates —
  // the declared Cell type does not include them, hence the unknown cast.
  const asUnknown = cell as unknown;
  if (asUnknown instanceof Date) {
    if (Number.isNaN(asUnknown.getTime())) {
      return { ok: false, error: `${what} is not a valid date.` };
    }
    return { ok: true, value: asUnknown.toISOString().slice(0, 10) };
  }

  if (typeof cell === "number") {
    // Excel serial date (days since 1899-12-30). 80,000 ~ year 2108.
    if (!Number.isFinite(cell) || cell <= 0 || cell >= 80000) {
      return { ok: false, error: `${what} is not a valid date (${cell}).` };
    }
    const ms = Math.round((cell - 25569) * 86400 * 1000);
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) {
      return { ok: false, error: `${what} is not a valid date (${cell}).` };
    }
    return { ok: true, value: d.toISOString().slice(0, 10) };
  }

  const s = cellText(cell).replace(/\u00a0/g, " ").trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) {
    const d = buildDate(Number(m[1]), Number(m[2]), Number(m[3]));
    if (d) return { ok: true, value: d };
    return { ok: false, error: `${what} is not a valid date ("${s}").` };
  }
  // DD/MM/YYYY — day first, as dates are written in Bangladesh.
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) {
    const d = buildDate(Number(m[3]), Number(m[2]), Number(m[1]));
    if (d) return { ok: true, value: d };
    return { ok: false, error: `${what} is not a valid date ("${s}").` };
  }
  return { ok: false, error: `${what} must be a date like 2026-11-05 ("${s}").` };
}

function buildDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1990 || year > 2100) {
    return null;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return d.toISOString().slice(0, 10);
}

type ModeParse = { value: PurchaseMode | null } | { error: string };

function parseMode(cell: Cell): ModeParse {
  const s = cellText(cell).toLowerCase();
  if (!s) return { value: null };
  if (s === "sea" || s === "ocean" || s === "ship") return { value: "sea" };
  if (s === "air" || s === "airmail" || s === "plane") return { value: "air" };
  return { error: "Mode must be sea or air." };
}

type StatusParse = { value: PurchaseStatus } | { error: string };

function parseStatus(cell: Cell): StatusParse {
  const s = cellText(cell).toLowerCase();
  if (!s) return { value: "ordered" }; // a row with no status is an open order
  if (["ordered", "order", "placed"].includes(s)) return { value: "ordered" };
  if (["shipped", "in transit", "transit", "on the way"].includes(s)) return { value: "shipped" };
  if (["received", "arrived", "delivered"].includes(s)) return { value: "received" };
  if (["cancelled", "canceled"].includes(s)) return { value: "cancelled" };
  return { error: "Status must be ordered, shipped, received or cancelled." };
}

/** Parse a "Purchases" sheet. Returns null when the headers are missing. */
export function parsePurchaseOrdersSheet(rows: AOA, warnings: string[]): ParsedPurchases | null {
  const header = findHeader(rows, ["Product Code", "Order Date", "Qty"]);
  if (!header) {
    warnings.push(
      "Purchases sheet: no header row with Product Code, Order Date and Qty; purchase orders were not read.",
    );
    return null;
  }

  const h = header.row;
  const refCol = colOf(h, "Ref");
  const codeCol = colOf(h, "Product Code");
  const nameCol = colAny(h, ["Product Name", "Product"]);
  const orderCol = colAny(h, ["Order Date", "Ordered"]);
  const qtyCol = colAny(h, ["Qty", "Quantity", "Ordered Qty", "Units"]);
  const modeCol = colAny(h, ["Mode", "Sea or Air", "Shipping"]);
  const shipCol = colAny(h, ["Ship Date", "Shipped", "Ship"]);
  const etaCol = colAny(h, ["ETA (Expected Arrival)", "ETA", "Expected Arrival"]);
  const receivedCol = colAny(h, ["Received Date", "Received"]);
  const statusCol = colAny(h, ["Status"]);
  const noteCol = colAny(h, ["Notes", "Note"]);

  const invalid: InvalidRow[] = [];
  const orders: ParsedPurchaseOrderRow[] = [];
  const refsSeen = new Map<string, number>(); // ref -> sheet row of the first copy

  for (let r = header.index + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    if (isBlankRow(row)) continue;

    const location = `Purchases row ${r + 1}`;
    const code = cellText(row[codeCol]);
    if (!code) {
      invalid.push({ location, reason: "Product Code is required." });
      continue;
    }

    const parsedOrder = parseDateCell(orderCol >= 0 ? row[orderCol] : null, "Order Date");
    if (parsedOrder === null) {
      invalid.push({ location: `${location} (${code})`, reason: "Order Date is required." });
      continue;
    }
    if (!parsedOrder.ok) {
      invalid.push({ location: `${location} (${code})`, reason: parsedOrder.error });
      continue;
    }
    const orderDate = parsedOrder.value;

    const qty = parseQty(qtyCol >= 0 ? row[qtyCol] : null, "Qty");
    if (qty === null) {
      invalid.push({ location: `${location} (${code})`, reason: "Qty is required." });
      continue;
    }
    if (typeof qty === "string") {
      invalid.push({ location: `${location} (${code})`, reason: qty });
      continue;
    }

    const parsedMode = modeCol >= 0 ? parseMode(row[modeCol]) : { value: null };
    if ("error" in parsedMode) {
      invalid.push({ location: `${location} (${code})`, reason: parsedMode.error });
      continue;
    }
    const mode = parsedMode.value;

    const parsedStatus = statusCol >= 0
      ? parseStatus(row[statusCol])
      : ({ value: "ordered" } as StatusParse);
    if ("error" in parsedStatus) {
      invalid.push({ location: `${location} (${code})`, reason: parsedStatus.error });
      continue;
    }
    const status = parsedStatus.value;

    const parsedShip = shipCol >= 0 ? parseDateCell(row[shipCol], "Ship Date") : null;
    if (parsedShip && !parsedShip.ok) {
      invalid.push({ location: `${location} (${code})`, reason: parsedShip.error });
      continue;
    }
    const parsedEta = etaCol >= 0 ? parseDateCell(row[etaCol], "ETA") : null;
    if (parsedEta && !parsedEta.ok) {
      invalid.push({ location: `${location} (${code})`, reason: parsedEta.error });
      continue;
    }
    const parsedReceived = receivedCol >= 0 ? parseDateCell(row[receivedCol], "Received Date") : null;
    if (parsedReceived && !parsedReceived.ok) {
      invalid.push({ location: `${location} (${code})`, reason: parsedReceived.error });
      continue;
    }

    const ref = refCol >= 0 ? cellText(row[refCol]) || null : null;
    if (ref && refsSeen.has(ref)) {
      warnings.push(
        `Purchases row ${r + 1}: Ref "${ref}" already appeared on row ${refsSeen.get(ref)}; only the first row is kept.`,
      );
      continue;
    }
    if (ref) refsSeen.set(ref, r + 1);

    orders.push({
      sheetRow: r + 1,
      code,
      name: nameCol >= 0 ? cellText(row[nameCol]) || null : null,
      ref,
      orderDate,
      qty,
      mode,
      shipDate: parsedShip ? parsedShip.value : null,
      etaDate: parsedEta ? parsedEta.value : null,
      receivedDate: parsedReceived ? parsedReceived.value : null,
      status,
      note: noteCol >= 0 ? cellText(row[noteCol]) || null : null,
    });
  }

  if (orders.length === 0 && invalid.length === 0) {
    warnings.push("Purchases sheet: no data rows found.");
  }

  return { orders, invalid, warnings };
}
