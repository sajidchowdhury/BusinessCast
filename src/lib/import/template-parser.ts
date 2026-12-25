/**
 * Parser for the clean BusinessCast import template.
 *
 * The original Excel files are complicated: paired "Total" rows, repeated
 * headers, section titles, four label rows per product. The template replaces
 * all of that with one row per product per month and a fixed header row. The
 * wizard detects it by sheet names and headers, then feeds the same
 * ParsedSales / ParsedOrders structures to the preview and save step.
 */
import * as XLSX from "xlsx";
import { checkReconciliation } from "./continuity";
import {
  type AOA,
  type Cell,
  type InvalidRow,
  type MonthKey,
  type OrderKind,
  type ParsedMonth,
  type ParsedOrders,
  type ParsedOrderProduct,
  type ParsedSales,
  type ParsedSalesProduct,
  cellText,
  parseMoney,
  parseMonthHeader,
  parseQty,
} from "./core";
import { colAny, colOf, findHeader, isBlankRow } from "./sheet";
import {
  type ParsedPurchases,
  parsePurchaseOrdersSheet,
} from "./purchase-parser";

export interface TemplateParse {
  sales: ParsedSales | null;
  orders: ParsedOrders | null;
  /** Rows from the optional "Current Stock" sheet ("opening stock now"). */
  currentStock: ParsedCurrentStock | null;
  /** Rows from the optional "Purchases" sheet (China purchase orders). */
  purchaseOrders: ParsedPurchases | null;
  stockoutMonths: number;
  /** Reconciliation of the stock columns (migration 0006 rule). */
  reconciliation: { checked: number; reconciles: number; discrepancy: number };
  warnings: string[];
}

export interface ParsedCurrentStockRow {
  code: string;
  name: string;
  qty: number;
  note: string | null;
}

export interface ParsedCurrentStock {
  products: ParsedCurrentStockRow[];
  invalid: InvalidRow[];
  warnings: string[];
}

interface ProductInfo {
  code: string;
  name: string;
  picNo: string | null;
  category: string | null;
  cp: number | null;
  supplier: string | null;
  unit: string | null;
}

function sheetRows(wb: XLSX.WorkBook, name: string): AOA | null {
  const sheetName = wb.SheetNames.find((n) => n.toLowerCase() === name.toLowerCase());
  if (!sheetName) return null;
  return XLSX.utils.sheet_to_json(wb.Sheets[sheetName], {
    header: 1,
    raw: true,
    defval: null,
  }) as AOA;
}

/**
 * Month from a template cell. Accepts YYYY-MM text and, as a fallback, an
 * Excel serial date (Excel sometimes converts "2026-03" into a date).
 */
function templateMonth(cell: Cell): MonthKey | null {
  const text = cellText(cell);
  const parsed = parseMonthHeader(text);
  if (parsed) return parsed;
  if (typeof cell === "number" && cell > 0 && cell < 80000) {
    const ms = Math.round((cell - 25569) * 86400 * 1000);
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) {
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    }
  }
  return null;
}

function parseYesNo(cell: Cell): boolean | string | null {
  const s = cellText(cell).toLowerCase();
  if (!s) return null;
  if (["yes", "y", "true", "1"].includes(s)) return true;
  if (["no", "n", "false", "0"].includes(s)) return false;
  return "Out of Stock? must be Yes or No.";
}

/** True when the workbook has the template's Sales and Orders headers. */
export function isTemplateWorkbook(wb: XLSX.WorkBook): boolean {
  const sales = sheetRows(wb, "Sales");
  const orders = sheetRows(wb, "Orders");
  if (!sales || !orders) return false;
  return (
    findHeader(sales, ["Product Code", "Month", "Units Sold"]) !== null &&
    findHeader(orders, ["Product Code", "Month"]) !== null
  );
}

function parseProducts(wb: XLSX.WorkBook, warnings: string[]): Map<string, ProductInfo> {
  const map = new Map<string, ProductInfo>();
  const rows = sheetRows(wb, "Products");
  if (!rows) return map;

  const header = findHeader(rows, ["Product Code", "Product Name"]);
  if (!header) {
    warnings.push("Products sheet: no header row with Product Code and Product Name; product details were not read.");
    return map;
  }

  const h = header.row;
  const codeCol = colOf(h, "Product Code");
  const nameCol = colOf(h, "Product Name");
  const picCol = colAny(h, ["Picture No", "Pic No", "Picture Number"]);
  const catCol = colOf(h, "Category");
  const cpCol = colAny(h, ["Cost Price", "CP"]);
  const supCol = colOf(h, "Supplier");
  const unitCol = colOf(h, "Unit");

  for (let r = header.index + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const code = cellText(row[codeCol]);
    const name = cellText(row[nameCol]);
    if (!code && !name) continue;
    if (!code || !name) {
      warnings.push(`Products row ${r + 1}: Product Code and Product Name are both required; row ignored.`);
      continue;
    }
    if (map.has(code)) {
      warnings.push(`Products row ${r + 1}: duplicate Product Code "${code}"; the first row is used.`);
      continue;
    }
    const cp = cpCol >= 0 ? parseMoney(row[cpCol], "Cost Price") : null;
    if (typeof cp === "string") warnings.push(`Products row ${r + 1}: ${cp}`);
    map.set(code, {
      code,
      name,
      picNo: picCol >= 0 ? cellText(row[picCol]) || null : null,
      category: catCol >= 0 ? cellText(row[catCol]) || null : null,
      cp: typeof cp === "number" ? cp : null,
      supplier: supCol >= 0 ? cellText(row[supCol]) || null : null,
      unit: unitCol >= 0 ? cellText(row[unitCol]) || null : null,
    });
  }
  return map;
}

function parseSales(
  wb: XLSX.WorkBook,
  products: Map<string, ProductInfo>,
  warnings: string[],
): ParsedSales | null {
  const rows = sheetRows(wb, "Sales");
  if (!rows) return null;

  const header = findHeader(rows, ["Product Code", "Month", "Units Sold"]);
  if (!header) {
    warnings.push("Sales sheet: no header row with Product Code, Month and Units Sold; no sales data was read.");
    return null;
  }

  const h = header.row;
  const codeCol = colOf(h, "Product Code");
  const nameCol = colAny(h, ["Product Name", "Product"]);
  const monthCol = colOf(h, "Month");
  const unitsCol = colAny(h, ["Units Sold", "Sales", "Quantity Sold"]);
  const stockCol = colAny(h, ["Stock on Hand (end of month)", "Stock on Hand", "Stock"]);
  const openingCol = colAny(h, ["Opening Stock", "Opening"]);
  const receivedCol = colAny(h, ["Received (this month)", "Stock Received", "Received"]);
  const closingCol = colAny(h, ["Closing Stock", "Closing"]);
  const adjustCol = colAny(h, ["Adjustments", "Other Adjustments"]);
  const outCol = colAny(h, ["Out of Stock?", "Out of Stock", "Stockout?"]);
  const noteCol = colAny(h, ["Notes", "Note"]);

  const invalid: InvalidRow[] = [];
  const byCode = new Map<string, ParsedSalesProduct>();
  const monthSet = new Map<MonthKey, string>();
  const missingProductWarned = new Set<string>();
  const reconcile = { checked: 0, reconciles: 0, discrepancy: 0 };
  let structuralSkipped = 1; // the header row
  let grandTotal = 0;

  for (let r = header.index + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    if (isBlankRow(row)) {
      structuralSkipped += 1;
      continue;
    }

    const code = cellText(row[codeCol]);
    if (!code) {
      invalid.push({ location: `Sales row ${r + 1}`, reason: "Product Code is required." });
      continue;
    }

    const monthText = cellText(row[monthCol]);
    const month = monthCol >= 0 ? templateMonth(row[monthCol]) : null;
    if (!month) {
      invalid.push({
        location: `Sales row ${r + 1} (${code})`,
        reason: `Month is missing or not in YYYY-MM format ("${monthText}").`,
      });
      continue;
    }

    const qty = parseQty(unitsCol >= 0 ? row[unitsCol] : null, "Units Sold");
    if (typeof qty === "string") {
      invalid.push({ location: `Sales row ${r + 1} (${code})`, reason: qty });
      continue;
    }
    const qtyValue = qty ?? 0;

    const stock = stockCol >= 0 ? parseQty(row[stockCol], "Stock on Hand") : null;
    if (typeof stock === "string") {
      invalid.push({ location: `Sales row ${r + 1} (${code})`, reason: stock });
      continue;
    }

    const opening = openingCol >= 0 ? parseQty(row[openingCol], "Opening Stock") : null;
    if (typeof opening === "string") {
      invalid.push({ location: `Sales row ${r + 1} (${code})`, reason: opening });
      continue;
    }
    const received = receivedCol >= 0 ? parseQty(row[receivedCol], "Received") : null;
    if (typeof received === "string") {
      invalid.push({ location: `Sales row ${r + 1} (${code})`, reason: received });
      continue;
    }
    const closing = closingCol >= 0 ? parseQty(row[closingCol], "Closing Stock") : null;
    if (typeof closing === "string") {
      invalid.push({ location: `Sales row ${r + 1} (${code})`, reason: closing });
      continue;
    }
    const adjustments = adjustCol >= 0 ? parseQty(row[adjustCol], "Adjustments") : null;
    if (typeof adjustments === "string") {
      invalid.push({ location: `Sales row ${r + 1} (${code})`, reason: adjustments });
      continue;
    }

    const out = outCol >= 0 ? parseYesNo(row[outCol]) : null;
    if (typeof out === "string") {
      invalid.push({ location: `Sales row ${r + 1} (${code})`, reason: out });
      continue;
    }

    const info = products.get(code);
    if (!info && !missingProductWarned.has(code)) {
      warnings.push(`Sales row ${r + 1}: Product Code "${code}" is not in the Products sheet; using the name from the row.`);
      missingProductWarned.add(code);
    }

    let product = byCode.get(code);
    if (!product) {
      product = {
        sheetRow: r + 1,
        name: cellText(row[nameCol]) || info?.name || code,
        picNo: info?.picNo ?? null,
        code,
        unit: info?.unit ?? null,
        category: info?.category ?? null,
        months: {},
        totalFromColumn: null,
        stockOnHand: {},
        closingStock: {},
        openingStock: {},
        stockReceived: {},
        adjustments: {},
        dataQuality: {},
        stockouts: {},
      };
      byCode.set(code, product);
    } else {
      const rowName = cellText(row[nameCol]);
      if (rowName && rowName !== product.name && !info) {
        warnings.push(
          `Sales row ${r + 1}: product "${code}" appears with a different name ("${rowName}"); using "${product.name}".`,
        );
      }
    }

    if (product.months[month] !== undefined) {
      invalid.push({
        location: `Sales row ${r + 1} (${code})`,
        reason: `Duplicate row for ${month}; only the first value is used.`,
      });
      continue;
    }

    product.months[month] = qtyValue;
    // Month-end stock: the new template's Closing Stock or the legacy Stock
    // on Hand — they mean the same thing, so both maps get the value.
    const monthEndStock = closing ?? stock;
    if (monthEndStock !== null) {
      product.stockOnHand![month] = monthEndStock;
      product.closingStock![month] = monthEndStock;
    }
    if (opening !== null) product.openingStock![month] = opening;
    if (received !== null) product.stockReceived![month] = received;
    if (adjustments !== null) product.adjustments![month] = adjustments;
    if (out === true) product.stockouts![month] = true;

    // Reconciliation needs the movement columns to be meaningful. A lite row
    // (closing stock only) stores the month-end stock for censoring but is
    // never flagged: without opening/received the arithmetic would always
    // read as a false discrepancy.
    const hasMovements = opening !== null || received !== null;
    const quality = hasMovements
      ? checkReconciliation({
          qty: qtyValue,
          opening,
          received,
          closing: monthEndStock,
          adjustments,
        })
      : "ok";
    product.dataQuality![month] = quality;
    if (quality !== "ok") {
      reconcile.checked += 1;
      if (quality === "reconciles") reconcile.reconciles += 1;
      else reconcile.discrepancy += 1;
    }

    monthSet.set(month, monthText || month);
    grandTotal += qtyValue;
  }

  if (byCode.size === 0) {
    warnings.push("Sales sheet: no data rows found.");
    return null;
  }

  const months: ParsedMonth[] = [...monthSet]
    .map(([key, label]) => ({ key, label }))
    .sort((a, b) => a.key.localeCompare(b.key));

  return {
    months,
    products: [...byCode.values()],
    invalid,
    structuralSkipped,
    warnings,
    grandTotal,
    grandTotalFromFile: null,
  };
}

function parseOrders(
  wb: XLSX.WorkBook,
  products: Map<string, ProductInfo>,
  warnings: string[],
): ParsedOrders | null {
  const rows = sheetRows(wb, "Orders");
  if (!rows) return null;

  const header = findHeader(rows, ["Product Code", "Month"]);
  if (!header) {
    warnings.push("Orders sheet: no header row with Product Code and Month; no order data was read.");
    return null;
  }

  const h = header.row;
  const codeCol = colOf(h, "Product Code");
  const nameCol = colAny(h, ["Product Name", "Product"]);
  const monthCol = colOf(h, "Month");
  const catCol = colOf(h, "Category");
  const projectedCol = colAny(h, ["Projected", "Projected Qty"]);
  const orderCol = colAny(h, ["Order", "Ordered", "Order Qty"]);
  const willCol = colAny(h, ["Will Receive", "Will Receive Qty", "Incoming"]);
  const actualCol = colAny(h, ["Actual Stock", "Actual", "Present Stock", "Stock"]);
  const cpCol = colAny(h, ["Cost Price", "CP"]);
  const supCol = colOf(h, "Supplier");

  const invalid: InvalidRow[] = [];
  const byCode = new Map<string, ParsedOrderProduct>();
  const monthSet = new Map<MonthKey, string>();
  const missingProductWarned = new Set<string>();
  const totals: Record<OrderKind, number> = { projected: 0, order: 0, will_receive: 0, actual: 0 };
  let structuralSkipped = 1; // the header row

  const kindColumns: Array<[OrderKind, number, string]> = [
    ["projected", projectedCol, "Projected"],
    ["order", orderCol, "Order"],
    ["will_receive", willCol, "Will Receive"],
    ["actual", actualCol, "Actual Stock"],
  ];

  for (let r = header.index + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    if (isBlankRow(row)) {
      structuralSkipped += 1;
      continue;
    }

    const code = cellText(row[codeCol]);
    if (!code) {
      invalid.push({ location: `Orders row ${r + 1}`, reason: "Product Code is required." });
      continue;
    }

    const monthText = cellText(row[monthCol]);
    const month = monthCol >= 0 ? templateMonth(row[monthCol]) : null;
    if (!month) {
      invalid.push({
        location: `Orders row ${r + 1} (${code})`,
        reason: `Month is missing or not in YYYY-MM format ("${monthText}").`,
      });
      continue;
    }

    const kinds: Partial<Record<OrderKind, number>> = {};
    let hadError = false;
    for (const [kind, col, label] of kindColumns) {
      if (col < 0) continue;
      const q = parseQty(row[col], label);
      if (typeof q === "string") {
        invalid.push({ location: `Orders row ${r + 1} (${code})`, reason: q });
        hadError = true;
      } else if (q !== null) {
        kinds[kind] = q;
      }
    }
    if (hadError) continue;

    if (Object.keys(kinds).length === 0) {
      warnings.push(`Orders row ${r + 1} (${code}, ${month}): all four quantity columns are blank; row skipped.`);
      continue;
    }

    const info = products.get(code);
    if (!info && !missingProductWarned.has(code)) {
      warnings.push(`Orders row ${r + 1}: Product Code "${code}" is not in the Products sheet; using the name from the row.`);
      missingProductWarned.add(code);
    }

    let product = byCode.get(code);
    if (!product) {
      const cp = cpCol >= 0 ? parseMoney(row[cpCol], "Cost Price") : null;
      if (typeof cp === "string") warnings.push(`Orders row ${r + 1} (${code}): ${cp}`);
      const supplierText = supCol >= 0 ? cellText(row[supCol]) : "";
      product = {
        sheet: "Orders",
        sheetRow: r + 1,
        name: cellText(row[nameCol]) || info?.name || code,
        code,
        picNo: info?.picNo ?? null,
        unit: info?.unit ?? null,
        category:
          (catCol >= 0 ? cellText(row[catCol]) : "") ||
          info?.category ||
          "Orders",
        priceRange: null,
        cp: typeof cp === "number" ? cp : info?.cp ?? null,
        supplier: supplierText || info?.supplier || null,
        kinds: {},
      };
      byCode.set(code, product);
    }

    let duplicate = false;
    for (const kind of Object.keys(kinds) as OrderKind[]) {
      if (product.kinds[kind]?.[month] !== undefined) duplicate = true;
    }
    if (duplicate) {
      invalid.push({
        location: `Orders row ${r + 1} (${code})`,
        reason: `Duplicate quantity for ${month}; only the first value is used.`,
      });
      continue;
    }

    for (const kind of Object.keys(kinds) as OrderKind[]) {
      product.kinds[kind] = { ...(product.kinds[kind] ?? {}), [month]: kinds[kind] };
      totals[kind] += kinds[kind] ?? 0;
    }
    monthSet.set(month, monthText || month);
  }

  if (byCode.size === 0) {
    warnings.push("Orders sheet: no data rows found.");
    return null;
  }

  const months: ParsedMonth[] = [...monthSet]
    .map(([key, label]) => ({ key, label }))
    .sort((a, b) => a.key.localeCompare(b.key));

  return {
    months,
    products: [...byCode.values()],
    invalid,
    structuralSkipped,
    warnings,
    totals,
  };
}

function applyStockouts(wb: XLSX.WorkBook, sales: ParsedSales, warnings: string[]): void {
  const rows = sheetRows(wb, "Stockouts");
  if (!rows) return;

  const header = findHeader(rows, ["Product Code", "Month"]);
  if (!header) {
    warnings.push("Stockouts sheet: no header row with Product Code and Month; stockout flags were not read.");
    return;
  }

  const h = header.row;
  const codeCol = colOf(h, "Product Code");
  const monthCol = colOf(h, "Month");
  const byCode = new Map(sales.products.map((p) => [p.code ?? "", p]));

  for (let r = header.index + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    if (isBlankRow(row)) continue;
    const code = cellText(row[codeCol]);
    if (!code) {
      warnings.push(`Stockouts row ${r + 1}: Product Code is required.`);
      continue;
    }
    const monthText = cellText(row[monthCol]);
    const month = monthCol >= 0 ? templateMonth(row[monthCol]) : null;
    if (!month) {
      warnings.push(`Stockouts row ${r + 1}: Month "${monthText}" is not in YYYY-MM format.`);
      continue;
    }
    const product = byCode.get(code);
    if (!product) {
      warnings.push(`Stockouts row ${r + 1}: Product Code "${code}" is not in the Sales sheet; ignored.`);
      continue;
    }
    product.stockouts = product.stockouts ?? {};
    product.stockouts[month] = true;
  }
}

/**
 * Parse a "Current Stock" sheet — one row per product with the quantity in
 * stock right now ("opening stock now"). Also used standalone by the
 * Settings bulk importer on the first sheet of any workbook. When the
 * template's Products catalogue is available, names are resolved from it so
 * the lite sheet (no Product Name column) still shows real names.
 */
export function parseCurrentStockSheet(
  rows: AOA,
  warnings: string[],
  catalogue?: Map<string, string>,
): ParsedCurrentStock | null {
  const header = findHeader(rows, ["Product Code"]);
  if (!header) {
    warnings.push("Current Stock sheet: no header row with Product Code; current stock was not read.");
    return null;
  }

  const h = header.row;
  const codeCol = colOf(h, "Product Code");
  const nameCol = colAny(h, ["Product Name", "Product"]);
  const qtyCol = colAny(h, ["Qty in Stock Now", "Quantity in Stock", "Quantity", "Qty", "Stock Now", "Stock"]);
  const noteCol = colAny(h, ["Notes", "Note"]);

  const invalid: InvalidRow[] = [];
  const products: ParsedCurrentStockRow[] = [];
  const seen = new Set<string>();

  if (qtyCol < 0) {
    warnings.push("Current Stock sheet: no quantity column (Qty in Stock Now); current stock was not read.");
    return null;
  }

  for (let r = header.index + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    if (isBlankRow(row)) continue;
    const code = cellText(row[codeCol]);
    if (!code) {
      invalid.push({ location: `Current Stock row ${r + 1}`, reason: "Product Code is required." });
      continue;
    }
    const qty = parseQty(row[qtyCol], "Qty in Stock Now");
    if (qty === null) {
      invalid.push({ location: `Current Stock row ${r + 1} (${code})`, reason: "Qty in Stock Now is required." });
      continue;
    }
    if (typeof qty === "string") {
      invalid.push({ location: `Current Stock row ${r + 1} (${code})`, reason: qty });
      continue;
    }
    if (seen.has(code)) {
      warnings.push(`Current Stock row ${r + 1}: duplicate Product Code "${code}"; the first row is used.`);
      continue;
    }
    seen.add(code);
    products.push({
      code,
      name:
        (nameCol >= 0 ? cellText(row[nameCol]) : "") ||
        catalogue?.get(code) ||
        code,
      qty,
      note: noteCol >= 0 ? cellText(row[noteCol]) || null : null,
    });
  }

  return { products, invalid, warnings };
}

export function parseTemplateWorkbook(wb: XLSX.WorkBook): TemplateParse {
  const warnings: string[] = [];
  const products = parseProducts(wb, warnings);
  const sales = parseSales(wb, products, warnings);
  const orders = parseOrders(wb, products, warnings);

  const currentRows = sheetRows(wb, "Current Stock");
  const currentStock = currentRows
    ? parseCurrentStockSheet(
        currentRows,
        warnings,
        new Map([...products.values()].map((p) => [p.code, p.name])),
      )
    : null;

  const purchaseRows = sheetRows(wb, "Purchases");
  const purchaseOrders = purchaseRows
    ? parsePurchaseOrdersSheet(purchaseRows, warnings)
    : null;

  let stockoutMonths = 0;
  const reconciliation = { checked: 0, reconciles: 0, discrepancy: 0 };
  if (sales) {
    applyStockouts(wb, sales, warnings);
    for (const product of sales.products) {
      for (const key of Object.keys(product.stockouts ?? {})) {
        if (product.stockouts?.[key]) stockoutMonths += 1;
      }
      for (const quality of Object.values(product.dataQuality ?? {})) {
        if (quality === "reconciles" || quality === "discrepancy") {
          reconciliation.checked += 1;
          if (quality === "reconciles") reconciliation.reconciles += 1;
          else reconciliation.discrepancy += 1;
        }
      }
    }
  }

  if (reconciliation.discrepancy > 0) {
    warnings.push(
      `Stock check: ${reconciliation.discrepancy} of ${reconciliation.checked} rows with stock data do not balance (expected closing = opening + received - units sold + adjustments). They are saved as-is with a discrepancy flag — nothing is changed.`,
    );
  }

  return { sales, orders, currentStock, purchaseOrders, stockoutMonths, reconciliation, warnings };
}
