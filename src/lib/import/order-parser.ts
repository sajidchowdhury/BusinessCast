/**
 * Parser for the yearly order list (Updated_Yearly_Order_List_-_with_CP.xlsx).
 *
 * Real structure (verified against the actual file, 6 sheets, 107 products):
 * - Header rows can repeat mid-sheet (sections); column positions are
 *   re-detected from every header row and otherwise carried over.
 * - "High Range" / "Mid Range" / "Low Range" rows set the price range.
 * - Section titles (e.g. "Others- Gripper") are followed by a range row;
 *   the lookahead below distinguishes them from product openers.
 * - A product block is up to 4 label rows keyed by the Particulars column:
 *   Projected / Order / Will Receive / Present Stock / Actual Sales.
 * - Quirks handled: the opener row itself may carry "Projected" + values
 *   (e.g. BikeX-1), and some blocks (e.g. Pic-180 Moto LED) have month
 *   values directly on the opener row with no Projected row at all.
 */
import {
  type AOA,
  type Cell,
  type InvalidRow,
  type OrderKind,
  type ParsedMonth,
  type ParsedOrders,
  type ParsedOrderProduct,
  cellText,
  parseMonthHeader,
  parseMoney,
  parseQty,
  sumMonths,
} from "./core";

const KIND_MATCH: Array<[OrderKind, RegExp]> = [
  ["projected", /^projected$/i],
  ["order", /^order$/i],
  ["will_receive", /^will\s*receive$/i],
  ["actual", /^(present\s*stock|actual\s*sales)/i],
];

const RANGE_RE = /^(high|mid|low)\s*range$/i;

interface ColMap {
  picCol: number;
  nameCol: number;
  cpCol: number;
  supplierCol: number;
  labelCol: number;
  months: Map<number, ParsedMonth>;
}

const DEFAULT_COLS: ColMap = {
  picCol: 3,
  nameCol: 4,
  cpCol: 5,
  supplierCol: 6,
  labelCol: 7,
  months: new Map(),
};

function isHeaderRow(row: Cell[]): boolean {
  const joined = row.map((c) => cellText(c).toLowerCase()).join(" | ");
  return joined.includes("sl no.") || joined.includes("particulars") ||
    (joined.includes("pic no.") && (joined.includes("pdt name") || joined.includes("product name")));
}

function readHeader(row: Cell[], prev: ColMap): ColMap {
  const map: ColMap = {
    picCol: prev.picCol,
    nameCol: prev.nameCol,
    cpCol: prev.cpCol,
    supplierCol: prev.supplierCol,
    labelCol: prev.labelCol,
    months: new Map(prev.months),
  };
  row.forEach((cell, c) => {
    const t = cellText(cell).toLowerCase();
    if (t === "pic no.") map.picCol = c;
    else if (t === "pdt name" || t === "product name") map.nameCol = c;
    else if (t === "cp") map.cpCol = c;
    else if (t === "supplier") map.supplierCol = c;
    else if (t.includes("particulars")) map.labelCol = c;
    else {
      const key = parseMonthHeader(t);
      if (key) map.months.set(c, { key, label: t });
    }
  });
  return map;
}

function kindOf(text: string): OrderKind | null {
  for (const [kind, re] of KIND_MATCH) if (re.test(text.trim())) return kind;
  return null;
}

function nextNonEmpty(rows: AOA, from: number): number {
  for (let j = from; j < rows.length; j++) {
    const row = rows[j] ?? [];
    if (row.some((c) => cellText(c) !== "")) return j;
  }
  return -1;
}

export function parseOrdersSheet(rows: AOA, sheetName: string): ParsedOrders {
  const invalid: InvalidRow[] = [];
  const warnings: string[] = [];
  const products: ParsedOrderProduct[] = [];
  let structuralSkipped = 0;
  let cols: ColMap = { ...DEFAULT_COLS, months: new Map(DEFAULT_COLS.months) };
  let priceRange: string | null = null;
  const totals: Record<OrderKind, number> = { projected: 0, order: 0, will_receive: 0, actual: 0 };

  const readKindRow = (
    row: Cell[],
    rowIndex: number,
    kind: OrderKind,
    product: ParsedOrderProduct | null,
  ): boolean => {
    let hadError = false;
    const values: Partial<Record<string, number>> = {};
    cols.months.forEach((m, c) => {
      const q = parseQty(row[c], `Month ${m.label}`);
      if (typeof q === "string") {
        invalid.push({
          location: `${sheetName}, row ${rowIndex + 1}${product ? ` (${product.name})` : ""}`,
          reason: q,
        });
        hadError = true;
      } else if (q !== null) {
        values[m.key] = q;
      }
    });
    if (product && Object.keys(values).length > 0) {
      product.kinds[kind] = { ...(product.kinds[kind] ?? {}), ...values };
    }
    return !hadError;
  };

  let r = 0;
  while (r < rows.length) {
    const row = rows[r] ?? [];
    const cells = row.map((c) => cellText(c));

    if (cells.every((t) => t === "")) {
      r += 1;
      continue;
    }

    // Header row: re-detect columns.
    if (isHeaderRow(row)) {
      cols = readHeader(row, cols);
      structuralSkipped += 1;
      r += 1;
      continue;
    }

    const labelText = cells[cols.labelCol] ?? "";
    const kind = kindOf(labelText);

    // Range row (may also carry a kind label on the same row).
    const rangeCell = cells.find((t) => RANGE_RE.test(t));
    if (rangeCell) priceRange = rangeCell.replace(/\s+/g, " ").trim();
    if (rangeCell && !kind) {
      structuralSkipped += 1;
      r += 1;
      continue;
    }

    // Label row for the current product — but only when the row has no
    // product identity of its own. Openers can carry an inline "Projected"
    // (e.g. BikeX-1) or a range word in the pic column; those fall through.
    if (kind) {
      const hasIdentity =
        (cells[cols.picCol] && !RANGE_RE.test(cells[cols.picCol])) ||
        (cells[cols.nameCol] && !RANGE_RE.test(cells[cols.nameCol]));
      if (!hasIdentity) {
        const product = products.length > 0 ? products[products.length - 1] : null;
        if (!product) {
          invalid.push({
            location: `${sheetName}, row ${r + 1}`,
            reason: `Found a "${labelText}" values row before any product row.`,
          });
        } else {
          readKindRow(row, r, kind, product);
        }
        r += 1;
        continue;
      }
    }

    // Lookahead: a product opener is followed by a kind label row (or is a
    // section title followed by a range/header row).
    const j = nextNonEmpty(rows, r + 1);
    if (j !== -1) {
      const nextRow = rows[j] ?? [];
      const nextIsHeader = isHeaderRow(nextRow);
      const nextIsRange = (nextRow.map((c) => cellText(c))).some((t) => RANGE_RE.test(t));
      const nextIsKind = kindOf(cellText(nextRow[cols.labelCol])) !== null;
      if (nextIsHeader || nextIsRange || !nextIsKind) {
        // Not followed by Projected: either a section title, or an opener
        // whose values sit directly on this row.
        const hasMonths = cols.months.size > 0 &&
          [...cols.months.keys()].some((c) => cellText(row[c]) !== "");
        const hasIdentity = cells[cols.picCol] || cells[cols.nameCol];
        if (!hasIdentity) {
          structuralSkipped += 1;
          r += 1;
          continue;
        }
        if (!hasMonths && (nextIsHeader || nextIsRange)) {
          // Section title.
          structuralSkipped += 1;
          r += 1;
          continue;
        }
      }
    }

    // Product opener row.
    const name = cells[cols.nameCol] ?? "";
    const pic = cells[cols.picCol] ?? "";
    if (!name && !pic) {
      structuralSkipped += 1;
      r += 1;
      continue;
    }

    const product: ParsedOrderProduct = {
      sheet: sheetName,
      sheetRow: r + 1,
      name: name || pic,
      picNo: pic || null,
      category: sheetName,
      priceRange,
      cp: null,
      supplier: cells[cols.supplierCol] || null,
      kinds: {},
    };
    const cp = parseMoney(row[cols.cpCol], "Cost price");
    if (typeof cp === "number") product.cp = cp;
    else if (typeof cp === "string") {
      warnings.push(`${sheetName}, row ${r + 1} (${product.name}): ${cp}`);
    }

    // Quirk: opener row itself carries "Projected" (or bare month values).
    const ownKind = kindOf(labelText);
    const hasOwnValues = cols.months.size > 0 &&
      [...cols.months.keys()].some((c) => cellText(row[c]) !== "");
    if (ownKind === "projected") {
      readKindRow(row, r, "projected", product);
    } else if (ownKind) {
      readKindRow(row, r, ownKind, product);
    } else if (hasOwnValues) {
      readKindRow(row, r, "projected", product);
    }
    products.push(product);
    r += 1;
  }

  const monthList: ParsedMonth[] = [];
  {
    const seen = new Set<string>();
    cols.months.forEach((m) => {
      if (!seen.has(m.key)) {
        seen.add(m.key);
        monthList.push(m);
      }
    });
  }

  for (const p of products) {
    for (const k of Object.keys(p.kinds) as OrderKind[]) {
      totals[k] += sumMonths(p.kinds[k] ?? {});
    }
    if (!p.name.trim()) {
      invalid.push({
        location: `${p.sheet}, row ${p.sheetRow}`,
        reason: "Product block has neither a name nor a picture number.",
      });
    }
  }

  return {
    months: monthList,
    products,
    invalid,
    structuralSkipped,
    warnings,
    totals,
  };
}
