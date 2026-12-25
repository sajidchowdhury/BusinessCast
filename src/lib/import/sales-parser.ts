/**
 * Parser for the month-wise sales file (totalsalemonthwise.xls).
 *
 * Real structure (verified against the actual file):
 * - One sheet. Row with month headers "01/2025" ... "12/2026" + a "Total" column.
 * - Products come in PAIRS: a product row (product name, e.g. "Signal-Pic 13",
 *   24 month values, file Total column) followed by a "Total" row that carries
 *   the numeric product code in the first column. The two rows hold identical
 *   numbers; only the product row's values are stored.
 * - The last row is a grand-total row (first cell "Total") and must be skipped.
 *
 * All totals are computed by code from the month values, never from the
 * file's Total column.
 */
import {
  type AOA,
  type InvalidRow,
  type ParsedMonth,
  type ParsedSales,
  type ParsedSalesProduct,
  cellText,
  parseMonthHeader,
  parseQty,
  sumMonths,
} from "./core";

const GRAND_TOTAL_PAIRS_MAX = 24; // sales file covers up to 24 months

export interface SalesColumnOverrides {
  /** column index holding the product name (default 1) */
  nameCol?: number;
  /** column index holding the product code on the paired Total row (default 0) */
  codeCol?: number;
}

export function parseSalesSheet(rows: AOA, overrides: SalesColumnOverrides = {}): ParsedSales {
  const invalid: InvalidRow[] = [];
  const warnings: string[] = [];
  const months: ParsedMonth[] = [];
  const products: ParsedSalesProduct[] = [];
  let structuralSkipped = 0;
  let grandTotalFromFile: number | null = null;

  // 1. Find the header row: >= 6 cells that parse as month headers.
  let headerRow = -1;
  const monthCols = new Map<number, ParsedMonth>();
  let totalCol = -1;
  for (let r = 0; r < Math.min(rows.length, 20); r++) {
    const row = rows[r] ?? [];
    const found = new Map<number, ParsedMonth>();
    let total = -1;
    row.forEach((cell, c) => {
      const t = cellText(cell);
      const key = parseMonthHeader(t);
      if (key) found.set(c, { key, label: t });
      if (t.toLowerCase() === "total") total = c;
    });
    if (found.size >= 6) {
      headerRow = r;
      found.forEach((v, k) => monthCols.set(k, v));
      totalCol = total;
      break;
    }
  }
  if (headerRow === -1) {
    return {
      months: [],
      products: [],
      invalid: [
        {
          location: "sheet",
          reason:
            "Could not find a header row with month columns like 01/2025. Is this the month-wise sales file?",
        },
      ],
      structuralSkipped: 0,
      warnings,
      grandTotal: 0,
      grandTotalFromFile: null,
    };
  }
  monthCols.forEach((v) => months.push(v));

  const nameCol = overrides.nameCol ?? 1; // product rows carry the name in column B
  const codeCol = overrides.codeCol ?? 0; // the paired Total row carries the code in column A
  if (totalCol === -1) {
    warnings.push("No 'Total' column found in the header; sanity cross-check against the file's own totals is disabled.");
  } else {
    grandTotalFromFile = 0;
  }

  // 2. Walk the pair rows.
  let r = headerRow + 1;
  while (r < rows.length) {
    const row = rows[r] ?? [];
    const nameText = cellText(row[nameCol]);
    const firstCell = cellText(row[codeCol]);

    // Grand-total row: "Total" in the code column, no product name.
    if (firstCell.toLowerCase() === "total" && !nameText) {
      structuralSkipped += 1;
      r += 1;
      continue;
    }

    // A leftover pair row ("Total" label) without a preceding product row.
    if (!nameText && firstCell.toLowerCase() === "total") {
      structuralSkipped += 1;
      r += 1;
      continue;
    }

    if (!nameText) {
      // Empty filler row.
      if (row.some((c) => cellText(c) !== "")) {
        invalid.push({
          location: `row ${r + 1}`,
          reason: "Row has values but no product name.",
        });
      } else {
        structuralSkipped += 1;
      }
      r += 1;
      continue;
    }

    // Product row: read months.
    const product: ParsedSalesProduct = {
      sheetRow: r + 1,
      name: nameText,
      picNo: null,
      code: null,
      months: {},
      totalFromColumn: null,
    };
    let rowHasError = false;
    for (const [c, m] of monthCols) {
      const q = parseQty(row[c], `Month ${m.label}`);
      if (typeof q === "string") {
        invalid.push({ location: `row ${r + 1} (${nameText})`, reason: q });
        rowHasError = true;
      } else if (q !== null) {
        product.months[m.key] = q;
      }
    }
    if (totalCol >= 0) {
      const t = parseQty(row[totalCol], "Total column");
      if (typeof t === "string") {
        warnings.push(`Row ${r + 1} (${nameText}): ${t}`);
      } else if (t !== null) {
        product.totalFromColumn = t;
        grandTotalFromFile = (grandTotalFromFile ?? 0) + t;
      }
    }
    if (rowHasError) {
      r += 1;
      continue;
    }

    // 3. Expect the paired "Total" row right below, carrying the code.
    const pair = rows[r + 1] ?? [];
    const pairLabel = cellText(pair[nameCol]);
    const pairCode = cellText(pair[codeCol]);
    if (pairLabel.toLowerCase() === "total") {
      product.code = pairCode || null;
      if (!pairCode) {
        warnings.push(`Row ${r + 2}: the Total row under "${nameText}" has no product code.`);
      }
      // Cross-check the pair's month values against the product row.
      let pairSum = 0;
      for (const [c, m] of monthCols) {
        const q = parseQty(pair[c], `Month ${m.label}`);
        if (typeof q === "number") pairSum += q;
      }
      if (Math.abs(pairSum - sumMonths(product.months)) > 0) {
        warnings.push(
          `Row ${r + 2}: the Total row under "${nameText}" sums to ${pairSum} but the product row sums to ${sumMonths(product.months)}; using the product row.`,
        );
      }
      r += 2;
    } else {
      warnings.push(`Row ${r + 2}: expected a "Total" row with the product code under "${nameText}".`);
      r += 1;
    }

    // Split "Signal-Pic 13" into name + pic number.
    const picMatch = product.name.match(/^(.*?)[-\s]*pic\.?\s*(.+)$/i);
    if (picMatch && picMatch[1].trim()) {
      product.name = picMatch[1].trim().replace(/[-\s]+$/, "");
      product.picNo = `Pic-${picMatch[2].trim()}`;
    }
    if (!product.name) {
      invalid.push({
        location: `row ${product.sheetRow}`,
        reason: "Product has a picture code but no name.",
      });
      r += 1;
      continue;
    }
    products.push(product);
  }

  const grandTotal = products.reduce((t, p) => t + sumMonths(p.months), 0);
  void GRAND_TOTAL_PAIRS_MAX;
  return { months, products, invalid, structuralSkipped, warnings, grandTotal, grandTotalFromFile };
}
