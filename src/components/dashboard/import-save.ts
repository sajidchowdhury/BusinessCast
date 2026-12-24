"use client";

import type { ExistingProductLite } from "@/lib/import/duplicates";
import { matchExistingProduct, normalizeName, normalizePic } from "@/lib/import/duplicates";
import {
  type AOA,
  type MonthKey,
  type OrderKind,
  type ParsedOrders,
  type ParsedSales,
  type ParsedOrderProduct,
  type ParsedSalesProduct,
} from "@/lib/import/core";
import { parseSalesSheet } from "@/lib/import/sales-parser";
import { parseOrdersSheet } from "@/lib/import/order-parser";
import * as XLSX from "xlsx";

/** Shared plumbing for the import wizard: parsing, mapping, saving, undo. */

export interface SheetParse {
  name: string;
  sales?: ParsedSales;
  orders?: ParsedOrders;
}

export function columnLetter(index: number): string {
  let s = "";
  let n = index;
  while (n >= 0) {
    s = String.fromCharCode((n % 26) + 65) + s;
    n = Math.floor(n / 26) - 1;
  }
  return s;
}

export async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function readWorkbook(buffer: ArrayBuffer): XLSX.WorkBook {
  return XLSX.read(buffer, { type: "array" });
}

export function sheetAOA(wb: XLSX.WorkBook, name: string): AOA {
  return XLSX.utils.sheet_to_json(wb.Sheets[name], {
    header: 1,
    raw: true,
    defval: null,
  }) as AOA;
}

/** Parse every sheet of a workbook as an order file. */
export function parseOrdersWorkbook(wb: XLSX.WorkBook): SheetParse[] {
  return wb.SheetNames.map((name) => ({
    name,
    orders: parseOrdersSheet(sheetAOA(wb, name), name),
  })).filter((s) => (s.orders?.products.length ?? 0) > 0 || (s.orders?.invalid.length ?? 0) > 0);
}

export interface CombinedOrders {
  months: { key: MonthKey; label: string }[];
  products: ParsedOrderProduct[];
  invalid: ParsedOrders["invalid"];
  warnings: string[];
  structuralSkipped: number;
  totals: Record<OrderKind, number>;
}

/** Combine selected per-sheet order parses into one dataset. */
export function combineOrders(sheetParses: SheetParse[], selected: Set<string>): CombinedOrders {
  const out: CombinedOrders = {
    months: [],
    products: [],
    invalid: [],
    warnings: [],
    structuralSkipped: 0,
    totals: { projected: 0, order: 0, will_receive: 0, actual: 0 },
  };
  const monthKeys = new Map<MonthKey, string>();
  for (const sp of sheetParses) {
    if (!selected.has(sp.name) || !sp.orders) continue;
    const p = sp.orders;
    out.products.push(...p.products);
    out.invalid.push(...p.invalid);
    out.warnings.push(...p.warnings);
    out.structuralSkipped += p.structuralSkipped;
    for (const k of Object.keys(p.totals) as OrderKind[]) out.totals[k] += p.totals[k];
    for (const m of p.months) monthKeys.set(m.key, m.label);
  }
  out.months = [...monthKeys].map(([key, label]) => ({ key, label })).sort((a, b) => a.key.localeCompare(b.key));
  return out;
}

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------

interface SaveProgress {
  rows: number;
  totalRows: number;
  units: number;
  totalUnits: number;
  products: number;
  totalProducts: number;
}

const CHUNK = 250;

function chunks<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

type Supabase = ReturnType<typeof import("@/lib/supabase/client").createClient>;

export async function fetchAllProducts(supabase: Supabase): Promise<ExistingProductLite[]> {
  const all: ExistingProductLite[] = [];
  let from = 0;
  for (;;) {
    const { data, error } = await supabase
      .from("products")
      .select("id,name,pic_no,code,source")
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    all.push(...(data ?? []));
    if (!data || data.length < 1000) break;
    from += 1000;
  }
  return all;
}

/** Rows already stored for the covered months, for replace-by-(product,month). */
async function fetchExistingRowKeys(
  supabase: Supabase,
  table: "sales_rows" | "order_rows",
  months: string[],
): Promise<string[]> {
  const ids: string[] = [];
  const monthSet = new Set(months);
  let from = 0;
  for (;;) {
    const { data, error } = await supabase
      .from(table)
      .select("id,month")
      .in("month", months)
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const row of data ?? []) {
      const m = String(row.month).slice(0, 7);
      if (monthSet.has(m)) ids.push(row.id);
    }
    if (!data || data.length < 1000) break;
    from += 1000;
  }
  return ids;
}

async function deleteByIdChunks(supabase: Supabase, table: string, ids: string[]) {
  for (const chunk of chunks(ids, 300)) {
    const { error } = await supabase.from(table).delete().in("id", chunk);
    if (error) throw new Error(error.message);
  }
}

/** Roll back a failed import: remove its rows and its history entry. */
export async function rollbackImport(
  supabase: Supabase,
  importId: string,
  kind: "sales" | "orders",
) {
  const table = kind === "sales" ? "sales_rows" : "order_rows";
  await supabase.from(table).delete().eq("import_id", importId);
  await supabase.from("imports").delete().eq("id", importId);
}

export interface SalesSaveInput {
  supabase: Supabase;
  ownerId: string;
  parsed: ParsedSales;
  skipped: Set<number>;
  fileHash: string;
  fileName: string;
  onProgress: (p: Partial<SaveProgress>) => void;
}

export interface SaveResult {
  importId: string;
  totalUnits: number;
  rows: number;
  productsCreated: number;
  skippedDuplicates: number;
}

export async function saveSalesImport(input: SalesSaveInput): Promise<SaveResult> {
  const { supabase, ownerId, parsed, skipped, fileHash, fileName, onProgress } = input;
  const kept: ParsedSalesProduct[] = parsed.products.filter((_, i) => !skipped.has(i));

  // 1. Import record first, so every row can carry its import id.
  const { data: imp, error: impError } = await supabase
    .from("imports")
    .insert({
      owner_id: ownerId,
      kind: "sales",
      file_name: fileName,
      file_hash: fileHash,
      sheets: "Sheet 1",
      rows_ok: 0,
      rows_skipped: parsed.invalid.length + skipped.size,
      total_units: 0,
    })
    .select("id")
    .single();
  if (impError) throw new Error(impError.message);
  const importId = imp.id as string;

  try {
    onProgress({ totalProducts: kept.length, products: 0, rows: 0, totalRows: 0, units: 0, totalUnits: parsed.grandTotal });

    // 2. Reuse existing products (by code / pic / name) or create new ones.
    const existing = await fetchAllProducts(supabase);
    const productIds: string[] = new Array(kept.length);
    const toCreate: Array<{ index: number; payload: Record<string, unknown> }> = [];
    kept.forEach((p, i) => {
      const match = matchExistingProduct({ name: p.name, picNo: p.picNo, code: p.code }, existing);
      if (match) {
        productIds[i] = match.id;
      } else {
        toCreate.push({
          index: i,
          payload: {
            owner_id: ownerId,
            name: p.name,
            pic_no: p.picNo,
            code: p.code,
            source: "sales",
          },
        });
      }
    });
    let created = 0;
    for (const group of chunks(toCreate, CHUNK)) {
      const { data, error } = await supabase
        .from("products")
        .insert(group.map((g) => g.payload))
        .select("id");
      if (error) throw new Error(error.message);
      (data ?? []).forEach((row, k) => {
        productIds[group[k].index] = row.id as string;
      });
      created += group.length;
      onProgress({ products: created });
    }

    // 3. One row per product per month.
    const rows: Record<string, unknown>[] = [];
    for (const [i, p] of kept.entries()) {
      for (const key of Object.keys(p.months) as MonthKey[]) {
        rows.push({
          owner_id: ownerId,
          product_id: productIds[i],
          month: `${key}-01`,
          qty: p.months[key] ?? 0,
          import_id: importId,
        });
      }
    }
    onProgress({ totalRows: rows.length });

    // 4. Replace semantics: delete stored rows for the same (product, month)
    //    before inserting, so re-uploading can never double the totals.
    const coveredMonths = [...new Set(rows.map((r) => r.month as string))];
    const staleIds = await fetchExistingRowKeys(supabase, "sales_rows", coveredMonths);
    await deleteByIdChunks(supabase, "sales_rows", staleIds);

    // 5. Insert in visible chunks so the progress bar actually moves.
    let done = 0;
    let units = 0;
    for (const group of chunks(rows, CHUNK)) {
      const { error } = await supabase.from("sales_rows").insert(group);
      if (error) throw new Error(error.message);
      done += group.length;
      units += group.reduce((t, r) => t + (r.qty as number), 0);
      onProgress({ rows: done, units });
    }

    // 6. Finalize the import record.
    const { error: updError } = await supabase
      .from("imports")
      .update({
        rows_ok: rows.length,
        rows_skipped: parsed.invalid.length + skipped.size,
        total_units: parsed.grandTotal,
      })
      .eq("id", importId);
    if (updError) throw new Error(updError.message);

    return {
      importId,
      totalUnits: parsed.grandTotal,
      rows: rows.length,
      productsCreated: created,
      skippedDuplicates: skipped.size,
    };
  } catch (err) {
    await rollbackImport(supabase, importId, "sales");
    throw err;
  }
}

export interface OrdersSaveInput {
  supabase: Supabase;
  ownerId: string;
  combined: CombinedOrders;
  skipped: Set<number>;
  fileHash: string;
  fileName: string;
  onProgress: (p: Partial<SaveProgress>) => void;
}

export async function saveOrdersImport(input: OrdersSaveInput): Promise<SaveResult> {
  const { supabase, ownerId, combined, skipped, fileHash, fileName, onProgress } = input;
  const kept = combined.products.filter((_, i) => !skipped.has(i));
  const totalUnits = combined.totals.projected + combined.totals.order + combined.totals.will_receive;

  const { data: imp, error: impError } = await supabase
    .from("imports")
    .insert({
      owner_id: ownerId,
      kind: "orders",
      file_name: fileName,
      file_hash: fileHash,
      sheets: "",
      rows_ok: 0,
      rows_skipped: combined.invalid.length + skipped.size,
      total_units: totalUnits,
    })
    .select("id")
    .single();
  if (impError) throw new Error(impError.message);
  const importId = imp.id as string;

  try {
    onProgress({ totalProducts: kept.length, products: 0, rows: 0, totalRows: 0, units: 0, totalUnits });

    const existing = await fetchAllProducts(supabase);
    const productIds: string[] = new Array(kept.length);
    const toCreate: Array<{ index: number; payload: Record<string, unknown> }> = [];
    kept.forEach((p, i) => {
      const match = matchExistingProduct({ name: p.name, picNo: p.picNo }, existing);
      if (match) {
        productIds[i] = match.id;
      } else {
        toCreate.push({
          index: i,
          payload: {
            owner_id: ownerId,
            name: p.name,
            pic_no: p.picNo,
            category: p.category,
            price_range: p.priceRange,
            cp: p.cp,
            supplier: p.supplier,
            source: "orders",
          },
        });
      }
    });
    let created = 0;
    for (const group of chunks(toCreate, CHUNK)) {
      const { data, error } = await supabase
        .from("products")
        .insert(group.map((g) => g.payload))
        .select("id");
      if (error) throw new Error(error.message);
      (data ?? []).forEach((row, k) => {
        productIds[group[k].index] = row.id as string;
      });
      created += group.length;
      onProgress({ products: created });
    }

    const rows: Record<string, unknown>[] = [];
    for (const [i, p] of kept.entries()) {
      for (const kind of Object.keys(p.kinds) as OrderKind[]) {
        for (const key of Object.keys(p.kinds[kind] ?? {}) as MonthKey[]) {
          const qty = p.kinds[kind]?.[key];
          if (qty === undefined) continue;
          rows.push({
            owner_id: ownerId,
            product_id: productIds[i],
            kind,
            month: `${key}-01`,
            qty,
            import_id: importId,
          });
        }
      }
    }
    onProgress({ totalRows: rows.length });

    const coveredMonths = [...new Set(rows.map((r) => r.month as string))];
    const staleIds = await fetchExistingRowKeys(supabase, "order_rows", coveredMonths);
    await deleteByIdChunks(supabase, "order_rows", staleIds);

    let done = 0;
    let units = 0;
    for (const group of chunks(rows, CHUNK)) {
      const { error } = await supabase.from("order_rows").insert(group);
      if (error) throw new Error(error.message);
      done += group.length;
      units += group.reduce((t, r) => t + (r.qty as number), 0);
      onProgress({ rows: done, units });
    }

    const { error: updError } = await supabase
      .from("imports")
      .update({
        rows_ok: rows.length,
        rows_skipped: combined.invalid.length + skipped.size,
        total_units: totalUnits,
        sheets: [...new Set(kept.map((p) => p.category))].join(", "),
      })
      .eq("id", importId);
    if (updError) throw new Error(updError.message);

    return {
      importId,
      totalUnits,
      rows: rows.length,
      productsCreated: created,
      skippedDuplicates: skipped.size,
    };
  } catch (err) {
    await rollbackImport(supabase, importId, "orders");
    throw err;
  }
}

export { matchExistingProduct, normalizeName, normalizePic };
