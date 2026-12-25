"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import AnimatedNumber from "./animated-number";
import {
  type CurrentStockRow,
  type SheetParse,
  columnLetter,
  combineOrders,
  fetchAllProducts,
  matchExistingProduct,
  parseOrdersWorkbook,
  readWorkbook,
  saveCurrentStock,
  saveOrdersImport,
  saveSalesImport,
  sha256Hex,
  sheetAOA,
} from "./import-save";
import {
  type MonthKey,
  type ParsedOrderProduct,
  type ParsedSales,
  sumMonths,
} from "@/lib/import/core";
import type { ParsedCurrentStock } from "@/lib/import/template-parser";
import {
  fillMissingMonths,
  missingMonths,
} from "@/lib/import/continuity";
import {
  sumOrderKinds,
  sumOrdersTotal,
  sumSalesProducts,
} from "@/lib/import/plan";
import { parseSalesSheet } from "@/lib/import/sales-parser";
import { findDuplicateGroups } from "@/lib/import/duplicates";
import { isTemplateWorkbook, parseTemplateWorkbook } from "@/lib/import/template-parser";

type Phase = "pick" | "parsing" | "mapping" | "preview" | "saving" | "done" | "error";

interface Props {
  kind: "sales" | "orders";
  open: boolean;
  onClose: () => void;
}

interface Progress {
  rows: number;
  totalRows: number;
  units: number;
  totalUnits: number;
  products: number;
  totalProducts: number;
}

export default function ImportWizard({ kind, open, onClose }: Props) {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("pick");
  const [error, setError] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [fileHash, setFileHash] = useState("");
  const [sheetParses, setSheetParses] = useState<SheetParse[]>([]);
  const [selectedSheets, setSelectedSheets] = useState<Set<string>>(new Set());
  const [salesRaw, setSalesRaw] = useState<{ wb: ExcelWb; sheet: string } | null>(null);
  const [nameCol, setNameCol] = useState(1);
  const [codeCol, setCodeCol] = useState(0);
  const [skipped, setSkipped] = useState<Set<number>>(new Set());
  const [isTemplate, setIsTemplate] = useState(false);
  const [stockoutMonths, setStockoutMonths] = useState(0);
  const [reconciliation, setReconciliation] = useState<{
    checked: number;
    reconciles: number;
    discrepancy: number;
  }>({ checked: 0, reconciles: 0, discrepancy: 0 });
  const [filledRows, setFilledRows] = useState(0);
  const [fileGapMonths, setFileGapMonths] = useState<string[]>([]);
  const [currentStockParsed, setCurrentStockParsed] = useState<ParsedCurrentStock | null>(null);
  const [progress, setProgress] = useState<Progress>({
    rows: 0, totalRows: 0, units: 0, totalUnits: 0, products: 0, totalProducts: 0,
  });
  const [result, setResult] = useState<{ units: number; rows: number; created: number; note?: string | null } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // Guard against a double-click starting two saves before React re-renders.
  const savingRef = useRef(false);
  const isSales = kind === "sales";

  const reset = useCallback(() => {
    setPhase("pick");
    setError(null);
    setFileName("");
    setFileHash("");
    setSheetParses([]);
    setSelectedSheets(new Set());
    setSalesRaw(null);
    setNameCol(1);
    setCodeCol(0);
    setSkipped(new Set());
    setIsTemplate(false);
    setStockoutMonths(0);
    setReconciliation({ checked: 0, reconciles: 0, discrepancy: 0 });
    setFilledRows(0);
    setFileGapMonths([]);
    setCurrentStockParsed(null);
    setResult(null);
    setProgress({ rows: 0, totalRows: 0, units: 0, totalUnits: 0, products: 0, totalProducts: 0 });
  }, []);

  // Reset while hidden, so the next open starts clean without flashing the
  // previous import's "done" screen for a frame.
  useEffect(() => {
    if (!open) reset();
  }, [open, reset]);

  async function handleFile(file: File) {
    setError(null);
    setFileName(file.name);
    setPhase("parsing");
    try {
      const buffer = await file.arrayBuffer();
      const hash = await sha256Hex(buffer);
      setFileHash(hash);
      const wb = readWorkbook(buffer);

      // Clean template: one row per product per month with fixed headers.
      // It replaces the original paired/sectioned files, so skip mapping.
      if (isTemplateWorkbook(wb)) {
        const parsed = parseTemplateWorkbook(wb);
        setIsTemplate(true);
        setStockoutMonths(parsed.stockoutMonths);
        setReconciliation(parsed.reconciliation);
        setCurrentStockParsed(parsed.currentStock);
        setFilledRows(0);
        setFileGapMonths([]);
        if (isSales) {
          if (!parsed.sales) throw new Error("This template has no readable Sales rows.");
          // Continuity: a skipped month inside a product's own span is filled
          // with qty 0 flagged 'missing' — unobserved demand, never low demand.
          const filled = fillMissingMonths(parsed.sales.products);
          setFilledRows(filled.rowsAdded);
          setFileGapMonths(filled.fileGaps);
          setSheetParses([{ name: "Sales", sales: { ...parsed.sales, products: filled.products } }]);
          setSelectedSheets(new Set(["Sales"]));
        } else {
          if (!parsed.orders) throw new Error("This template has no readable Orders rows.");
          setSheetParses([{ name: "Orders", orders: parsed.orders }]);
          setSelectedSheets(new Set(["Orders"]));
        }
        setPhase("preview");
        return;
      }
      setIsTemplate(false);
      setStockoutMonths(0);
      setReconciliation({ checked: 0, reconciles: 0, discrepancy: 0 });
      setCurrentStockParsed(null);

      if (isSales) {
        const sheet = wb.SheetNames[0];
        setSalesRaw({ wb, sheet });
        const parsed = parseSalesSheet(sheetAOA(wb, sheet), { nameCol, codeCol });
        setSheetParses([{ name: sheet, sales: parsed }]);
        setSelectedSheets(new Set([sheet]));
      } else {
        const parses = parseOrdersWorkbook(wb);
        if (parses.length === 0) {
          throw new Error("No readable sheets found — is this the yearly order list?");
        }
        setSheetParses(parses);
        setSelectedSheets(new Set(parses.map((s) => s.name)));
      }
      setPhase("mapping");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read this file.");
      setPhase("error");
    }
  }

  // Re-parse the sales sheet when column mapping changes.
  function reparseSales(nextNameCol: number, nextCodeCol: number) {
    if (!salesRaw) return;
    setNameCol(nextNameCol);
    setCodeCol(nextCodeCol);
    // Product indices change when the mapping changes, so old skip choices
    // must not carry over to different products.
    setSkipped(new Set());
    const parsed = parseSalesSheet(sheetAOA(salesRaw.wb, salesRaw.sheet), {
      nameCol: nextNameCol,
      codeCol: nextCodeCol,
    });
    setSheetParses([{ name: salesRaw.sheet, sales: parsed }]);
  }

  // Combined dataset for the chosen sheets.
  const salesParsed: ParsedSales | null = useMemo(() => {
    if (!isSales) return null;
    return sheetParses[0]?.sales ?? null;
  }, [isSales, sheetParses]);

  const ordersCombined = useMemo(() => {
    if (isSales) return null;
    return combineOrders(sheetParses, selectedSheets);
  }, [isSales, sheetParses, selectedSheets]);

  const allProducts: Array<{ name: string; picNo: string | null }> = useMemo(() => {
    if (isSales) return salesParsed?.products ?? [];
    return ordersCombined?.products ?? [];
  }, [isSales, salesParsed, ordersCombined]);

  const invalidRows = isSales ? salesParsed?.invalid ?? [] : ordersCombined?.invalid ?? [];
  const fileWarnings = (isSales ? salesParsed?.warnings : ordersCombined?.warnings) ?? [];
  const dupGroups = useMemo(() => findDuplicateGroups(allProducts), [allProducts]);

  // Products the user kept after the duplicate decision. Totals and the sample
  // table describe exactly what will be saved, never the whole file.
  const keptSales = useMemo(
    () => (salesParsed ? salesParsed.products.filter((_, i) => !skipped.has(i)) : []),
    [salesParsed, skipped],
  );
  // Legacy (non-template) files: months the file skips entirely. A gap is
  // shown and must be acknowledged before saving — never filled silently.
  const legacyGaps = useMemo(() => {
    if (!isSales || isTemplate || !salesParsed) return [];
    const months = new Set<string>();
    for (const p of salesParsed.products) {
      for (const k of Object.keys(p.months)) months.add(k);
    }
    return missingMonths([...months]);
  }, [isSales, isTemplate, salesParsed]);
  const keptOrders = useMemo(
    () => (ordersCombined ? ordersCombined.products.filter((_, i) => !skipped.has(i)) : []),
    [ordersCombined, skipped],
  );
  const keptProducts = isSales ? keptSales : keptOrders;

  // The file's full computed total, used only for the sanity cross-check.
  const parsedTotal = isSales
    ? salesParsed?.grandTotal ?? 0
    : ordersCombined
      ? sumOrdersTotal(ordersCombined.products)
      : 0;
  // What this import will actually store.
  const keptTotal = isSales ? sumSalesProducts(keptSales) : sumOrdersTotal(keptOrders);
  const keptKinds = useMemo(() => sumOrderKinds(keptOrders), [keptOrders]);
  const keptMonthRows = isSales
    ? keptSales.reduce((t, p) => t + Object.keys(p.months).length, 0)
    : keptOrders.reduce(
        (t, p) => t + Object.values(p.kinds).reduce((u, m) => u + Object.keys(m ?? {}).length, 0),
        0,
      );
  const grandTotalFromFile = salesParsed?.grandTotalFromFile ?? null;
  const totalsMatch =
    grandTotalFromFile === null ? null : grandTotalFromFile === parsedTotal;

  function toggleSkip(index: number) {
    setSkipped((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }

  async function confirmSave() {
    if (savingRef.current) return;
    savingRef.current = true;
    setError(null);
    try {
      const supabase = createClient();

      // Warn before re-importing a file that is byte-for-byte identical to an
      // earlier one. Replace-by-(product, month) keeps totals from doubling,
      // but the user should know this is a repeat.
      const { data: prior } = await supabase
        .from("imports")
        .select("file_name,created_at")
        .eq("file_hash", fileHash)
        .eq("kind", isSales ? "sales" : "orders")
        .is("undone_at", null)
        .limit(1);
      if (prior && prior.length > 0) {
        const when = new Date(prior[0].created_at).toLocaleString();
        const ok = window.confirm(
          `This exact file was already imported on ${when}.\n\nImporting it again replaces the same product-month rows, so totals will not double. Continue?`,
        );
        if (!ok) return;
      }

      setPhase("saving");
      setProgress({ rows: 0, totalRows: 0, units: 0, totalUnits: keptTotal, products: 0, totalProducts: keptProducts.length });
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Your session expired — sign in and try again.");

      // Legacy file with month gaps: the user must acknowledge that a missing
      // month is not a zero-sales month before anything is stored.
      if (isSales && !isTemplate && legacyGaps.length > 0) {
        const ok = window.confirm(
          `This file skips ${legacyGaps.length} month${legacyGaps.length === 1 ? "" : "s"}: ${legacyGaps.join(", ")}.\n\nA missing month is not a zero-sales month. The app will not invent rows for it, but forecasts will treat those months as unobserved. Continue?`,
        );
        if (!ok) return;
      }

      const onProgress = (p: Partial<Progress>) =>
        setProgress((prev) => ({ ...prev, ...p }));

      let stockNote: string | null = null;
      const res = isSales && salesParsed
        ? await saveSalesImport({
            supabase,
            ownerId: user.id,
            parsed: salesParsed,
            skipped,
            fileHash,
            fileName,
            sheetName: sheetParses[0]?.name,
            onProgress,
          })
        : ordersCombined
          ? await saveOrdersImport({
              supabase,
              ownerId: user.id,
              combined: ordersCombined,
              skipped,
              fileHash,
              fileName,
              onProgress,
            })
          : null;
      if (!res) throw new Error("Nothing to save.");

      // Template with a Current Stock sheet: save "opening stock now"
      // snapshots for the products that were actually kept.
      if (isSales && isTemplate && currentStockParsed && currentStockParsed.products.length > 0) {
        const keptCodes = new Set(
          keptSales.map((p) => p.code).filter((c): c is string => Boolean(c)),
        );
        const wanted = currentStockParsed.products.filter((r) => keptCodes.has(r.code));
        if (wanted.length > 0) {
          const existing = await fetchAllProducts(supabase);
          const rows: CurrentStockRow[] = [];
          const unmatched: string[] = [];
          for (const r of wanted) {
            const match = matchExistingProduct({ name: r.name, picNo: null, code: r.code }, existing);
            if (match) rows.push({ productId: match.id, qty: r.qty, note: r.note });
            else unmatched.push(r.code);
          }
          if (rows.length > 0) {
            const saved = await saveCurrentStock({
              supabase,
              ownerId: user.id,
              rows,
              asOfDate: new Date().toISOString().slice(0, 10),
            });
            stockNote = `Current stock saved for ${saved.saved} product${saved.saved === 1 ? "" : "s"}`;
            if (unmatched.length > 0) {
              stockNote += `; ${unmatched.length} row${unmatched.length === 1 ? "" : "s"} skipped (product not in this import)`;
            }
          }
        }
      }

      setResult({ units: res.totalUnits, rows: res.rows, created: res.productsCreated, note: stockNote });
      setPhase("done");
      router.refresh();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Saving failed.";
      setError(
        /opening_stock|closing_stock|other_adjustments|data_quality|stock_snapshots/i.test(message)
          ? `${message} — run supabase/migrations/0006_stock_movements.sql in the Supabase SQL Editor.`
          : /stock_on_hand|stockout|42703/i.test(message)
            ? `${message} — run supabase/migrations/0004_stockouts.sql in the Supabase SQL Editor.`
            : message,
      );
      setPhase("error");
    } finally {
      savingRef.current = false;
    }
  }

  if (!open) return null;

  const sampleProducts = keptProducts.slice(0, 10);

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/50 p-4 backdrop-blur-sm sm:p-8">
      <div className="animate-rise-in mx-auto w-full max-w-3xl rounded-2xl border border-slate-200 bg-white shadow-xl">
        <header className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <div>
            <h2 className="text-lg font-bold tracking-tight">
              {isSales ? "Import sales file" : "Import order list"}
            </h2>
            <p className="text-xs text-slate-500">{fileName || "Step-by-step import"}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={phase === "saving"}
            className="rounded-lg px-3 py-1.5 text-sm text-slate-500 hover:bg-slate-100 disabled:opacity-40"
          >
            Close
          </button>
        </header>

        <div className="space-y-5 px-6 py-5">
          {error && (
            <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>
          )}

          {/* Step 1: pick a file */}
          {phase === "pick" && (
            <div>
              <p className="text-sm text-slate-600">
                {isSales
                  ? "Upload your original month-wise sales file, or the Sales sheet of the clean template."
                  : "Upload your original yearly order list, or the Orders sheet of the clean template."}
              </p>
              <button
                type="button"
                onClick={() => fileInput.current?.click()}
                className="mt-3 w-full rounded-xl border-2 border-dashed border-teal-300 bg-teal-50/50 px-4 py-10 text-center text-sm font-medium text-teal-800 hover:border-teal-400 hover:bg-teal-50"
              >
                Choose an Excel file
                <span className="mt-1 block text-xs font-normal text-slate-500">
                  Original files and the clean template both work. Parsed on your device.
                </span>
              </button>
              <a
                href="/templates/BusinessCast_Import_Template.xlsx"
                download
                className="mt-3 block text-center text-xs font-medium text-teal-700 underline hover:text-teal-800"
              >
                Download the clean import template (.xlsx)
              </a>
              <p className="mt-1 text-center text-[11px] text-slate-400">
                One row per product per month — simpler than the original files.
              </p>
              <input
                ref={fileInput}
                type="file"
                accept={isSales ? ".xls,.xlsx" : ".xlsx,.xls"}
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleFile(f);
                }}
              />
            </div>
          )}

          {phase === "parsing" && (
            <p className="py-8 text-center text-sm text-slate-500">Reading file...</p>
          )}

          {/* Step 2: mapping */}
          {phase === "mapping" && isSales && salesParsed && (
            <div className="space-y-4">
              <h3 className="text-sm font-semibold">Check the detected columns</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-sm">
                  <span className="font-medium text-slate-700">Product name column</span>
                  <select
                    value={nameCol}
                    onChange={(e) => reparseSales(Number(e.target.value), codeCol)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((c) => (
                      <option key={c} value={c}>Column {columnLetter(c)}</option>
                    ))}
                  </select>
                </label>
                <label className="block text-sm">
                  <span className="font-medium text-slate-700">Product code column</span>
                  <select
                    value={codeCol}
                    onChange={(e) => reparseSales(nameCol, Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((c) => (
                      <option key={c} value={c}>Column {columnLetter(c)}</option>
                    ))}
                  </select>
                </label>
              </div>
              <p className="text-sm text-slate-600">
                Detected <strong>{salesParsed.months.length}</strong> month columns
                {" "}({salesParsed.months[0]?.label} → {salesParsed.months[salesParsed.months.length - 1]?.label}),
                {" "}<strong>{salesParsed.products.length}</strong> products.
              </p>
              <MappingIssues parsed={salesParsed} />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setPhase("preview")}
                  className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
                >
                  Continue to preview
                </button>
              </div>
            </div>
          )}

          {phase === "mapping" && !isSales && sheetParses.length > 0 && (
            <div className="space-y-4">
              <h3 className="text-sm font-semibold">Choose the sheets to import</h3>
              <div className="space-y-2">
                {sheetParses.map((sp) => {
                  const p = sp.orders!;
                  const checked = selectedSheets.has(sp.name);
                  return (
                    <label
                      key={sp.name}
                      className={`flex cursor-pointer items-center justify-between rounded-lg border p-3 text-sm ${
                        checked ? "border-teal-300 bg-teal-50/50" : "border-slate-200"
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            const next = new Set(selectedSheets);
                            if (checked) next.delete(sp.name);
                            else next.add(sp.name);
                            setSelectedSheets(next);
                            // Sheet selection changes the product indices.
                            setSkipped(new Set());
                          }}
                          className="h-4 w-4 accent-teal-700"
                        />
                        <span className="font-medium">{sp.name}</span>
                      </span>
                      <span className="text-xs text-slate-500">
                        {p.products.length} products · {p.months.length} months
                      </span>
                    </label>
                  );
                })}
              </div>
              {ordersCombined && (
                <p className="text-sm text-slate-600">
                  {ordersCombined.products.length} products total ·{" "}
                  {ordersCombined.months.length} months
                  {" "}({ordersCombined.months[0]?.label} →{" "}
                  {ordersCombined.months[ordersCombined.months.length - 1]?.label})
                </p>
              )}
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={selectedSheets.size === 0}
                  onClick={() => setPhase("preview")}
                  className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  Continue to preview
                </button>
              </div>
            </div>
          )}

          {/* Step 3: preview */}
          {phase === "preview" && (
            <div className="space-y-5">
              {isTemplate && (
                <p className="rounded-lg bg-teal-50 p-3 text-sm text-teal-800">
                  Template format detected — columns were read from the{" "}
                  {isSales ? "Sales" : "Orders"} sheet. Review the totals below.
                </p>
              )}
              {isTemplate && stockoutMonths > 0 && (
                <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
                  {stockoutMonths} product-month{stockoutMonths === 1 ? "" : "s"} marked out of
                  stock. The forecast will treat these as censored demand, not low demand.
                </p>
              )}
              {isTemplate && reconciliation.checked > 0 && (
                <div
                  className={`rounded-lg p-3 text-xs ${
                    reconciliation.discrepancy > 0
                      ? "bg-amber-50 text-amber-800"
                      : "bg-teal-50 text-teal-800"
                  }`}
                >
                  Stock check — {reconciliation.reconciles} of {reconciliation.checked} rows
                  balance (closing = opening + received − units sold + adjustments).
                  {reconciliation.discrepancy > 0
                    ? ` ${reconciliation.discrepancy} row${reconciliation.discrepancy === 1 ? "" : "s"} do NOT balance — they are saved as-is with a discrepancy flag, nothing is changed.`
                    : " Every row balances."}
                </div>
              )}
              {isTemplate && filledRows > 0 && (
                <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
                  {filledRows} month row{filledRows === 1 ? "" : "s"} were skipped inside a
                  product&apos;s own history. They were added as qty 0 flagged
                  &quot;missing&quot; — the forecast treats them as unobserved, not as zero
                  demand.
                </p>
              )}
              {isTemplate && fileGapMonths.length > 0 && (
                <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
                  No product has any row for: {fileGapMonths.join(", ")}.
                </p>
              )}
              {!isTemplate && legacyGaps.length > 0 && (
                <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
                  This file skips {legacyGaps.length} month{legacyGaps.length === 1 ? "" : "s"}
                  (" {legacyGaps.join(", ")} "). Saving asks you to confirm — a missing month
                  is never treated as zero sales.
                </p>
              )}
              {fileWarnings.length > 0 && (
                <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
                  <p className="font-medium">Notes from the file</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4">
                    {fileWarnings.slice(0, 8).map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Live totals — these describe what will be saved */}
              <div className="grid gap-3 sm:grid-cols-3">
                <PreviewCard label="Products" value={keptProducts.length} />
                <PreviewCard label="Month rows" value={keptMonthRows} />
                <PreviewCard label="Total units" value={keptTotal} highlight />
              </div>

              {skipped.size > 0 && (
                <p className="rounded-lg bg-slate-50 p-2 text-xs text-slate-600">
                  {skipped.size} product{skipped.size === 1 ? "" : "s"} unticked —{" "}
                  {(parsedTotal - keptTotal).toLocaleString()} units excluded from this
                  import. Existing data for those products is left untouched.
                </p>
              )}

              {isSales && grandTotalFromFile !== null && (
                <div
                  className={`rounded-lg p-3 text-sm ${
                    totalsMatch
                      ? "bg-teal-50 text-teal-800"
                      : "bg-amber-50 text-amber-800"
                  }`}
                >
                  Sanity check — the file&apos;s own Total column says{" "}
                  <strong>{grandTotalFromFile.toLocaleString()}</strong>; the app
                  computed <strong>{parsedTotal.toLocaleString()}</strong> from the
                  month cells.{" "}
                  {totalsMatch
                    ? "They match."
                    : "They differ — check the invalid rows below before saving."}
                </div>
              )}

              {!isSales && ordersCombined && (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <PreviewCard label="Projected" value={keptKinds.projected} />
                  <PreviewCard label="Ordered" value={keptKinds.order} />
                  <PreviewCard label="Will receive" value={keptKinds.will_receive} />
                  <PreviewCard label="Actual stock" value={keptKinds.actual} />
                </div>
              )}

              {/* Invalid rows — never silently skipped */}
              {invalidRows.length > 0 && (
                <div>
                  <h3 className="text-sm font-semibold text-red-700">
                    {invalidRows.length} row{invalidRows.length === 1 ? "" : "s"} with problems
                    (not saved)
                  </h3>
                  <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto rounded-lg border border-red-100 bg-red-50/60 p-2 text-xs text-red-700">
                    {invalidRows.map((row, i) => (
                      <li key={i}>
                        <span className="font-medium">{row.location}:</span> {row.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Duplicates — user decides */}
              {dupGroups.length > 0 && (
                <div>
                  <h3 className="text-sm font-semibold text-amber-700">
                    Possible duplicates — you decide
                  </h3>
                  <p className="text-xs text-slate-500">
                    Untick a product to leave it out of this import.
                  </p>
                  <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto rounded-lg border border-amber-100 bg-amber-50/60 p-2 text-xs">
                    {dupGroups.map((g) => (
                      <li key={g.key}>
                        <p className="font-medium text-amber-800">{g.reason}</p>
                        <ul className="mt-1 space-y-0.5 pl-3">
                          {g.indices.map((idx) => {
                            const p = allProducts[idx];
                            return (
                              <li key={idx} className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={!skipped.has(idx)}
                                  onChange={() => toggleSkip(idx)}
                                  className="h-3.5 w-3.5 accent-teal-700"
                                />
                                <span className={skipped.has(idx) ? "text-slate-400 line-through" : ""}>
                                  {p.picNo ? `${p.picNo} · ` : ""}
                                  {p.name}
                                  {" · "}
                                  {isSales
                                    ? `${sumMonths((p as unknown as { months: Partial<Record<MonthKey, number>> }).months).toLocaleString()} units`
                                    : `${(p as unknown as ParsedOrderProduct).category}`}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Structural rows skipped (headers, titles) */}
              {(salesParsed?.structuralSkipped ?? 0) + (ordersCombined?.structuralSkipped ?? 0) > 0 && (
                <p className="text-xs text-slate-500">
                  {(salesParsed?.structuralSkipped ?? 0) + (ordersCombined?.structuralSkipped ?? 0)}{" "}
                  structural rows (headers, section titles, the grand-total row) were
                  ignored — they contain no product data.
                </p>
              )}

              {/* Sample rows, max 10 (project rule) */}
              {sampleProducts.length > 0 && (
                <div>
                  <h3 className="text-sm font-semibold">
                    First {sampleProducts.length} of {keptProducts.length} products
                  </h3>
                  <div className="mt-2 overflow-x-auto rounded-lg border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-500">
                        <tr>
                          <th className="px-2 py-1.5">Pic</th>
                          <th className="px-2 py-1.5">Name</th>
                          {isSales && <th className="px-2 py-1.5">Code</th>}
                          <th className="px-2 py-1.5 text-right">Units</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sampleProducts.map((p, i) => (
                          <tr key={i} className="border-t border-slate-100">
                            <td className="px-2 py-1.5">{p.picNo ?? "—"}</td>
                            <td className="px-2 py-1.5">{p.name}</td>
                            {isSales && (
                              <td className="px-2 py-1.5">
                                {(p as unknown as { code?: string | null }).code ?? "—"}
                              </td>
                            )}
                            <td className="px-2 py-1.5 text-right">
                              {isSales
                                ? sumMonths((p as unknown as { months: Partial<Record<MonthKey, number>> }).months).toLocaleString()
                                : Object.values((p as unknown as { kinds: Record<string, Partial<Record<MonthKey, number>>> }).kinds)
                                    .reduce((t, m) => t + sumMonths(m ?? {}), 0)
                                    .toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPhase("mapping")}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={confirmSave}
                  className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
                >
                  Save {keptProducts.length} products
                </button>
              </div>
            </div>
          )}

          {/* Step 4: saving with live animation */}
          {phase === "saving" && (
            <div className="space-y-4 py-4">
              <div className="flex items-center justify-between text-sm font-medium">
                <span>Saving to your database...</span>
                <span className="tabular-nums text-slate-500">
                  {progress.rows.toLocaleString()} / {progress.totalRows.toLocaleString()} rows
                </span>
              </div>
              <div className="h-3 overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-teal-600 to-emerald-500 transition-all duration-300"
                  style={{
                    width: `${progress.totalRows ? Math.round((progress.rows / progress.totalRows) * 100) : 8}%`,
                  }}
                >
                  <div className="animate-shimmer h-full w-full" />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="rounded-lg bg-slate-50 p-3">
                  <p className="text-xs text-slate-500">Products</p>
                  <p className="text-lg font-bold tabular-nums">
                    {progress.products}/{progress.totalProducts}
                  </p>
                </div>
                <div className="rounded-lg bg-slate-50 p-3">
                  <p className="text-xs text-slate-500">Rows</p>
                  <p className="text-lg font-bold tabular-nums">
                    {progress.rows}/{progress.totalRows}
                  </p>
                </div>
                <div className="rounded-lg bg-slate-50 p-3">
                  <p className="text-xs text-slate-500">Units saved</p>
                  <p className="text-lg font-bold tabular-nums text-teal-700">
                    {progress.units.toLocaleString()}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Step 5: done */}
          {phase === "done" && result && (
            <div className="py-4 text-center">
              <div className="animate-pop-in mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-teal-100 text-3xl">
                ✓
              </div>
              <h3 className="mt-3 text-lg font-bold">Import complete</h3>
              <p className="mt-1 text-sm text-slate-600">
                <AnimatedNumber value={result.units} className="text-3xl font-extrabold text-teal-700" />
                {" "}units across {result.rows.toLocaleString()} rows
                {result.created > 0 ? ` · ${result.created} new products` : ""}
              </p>
              {result.note && (
                <p className="mx-auto mt-2 max-w-sm rounded-lg bg-teal-50 p-2 text-xs text-teal-800">
                  {result.note}
                </p>
              )}
              <button
                type="button"
                onClick={onClose}
                className="mt-4 rounded-lg bg-teal-700 px-6 py-2.5 text-sm font-semibold text-white hover:bg-teal-800"
              >
                Back to dashboard
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

type ExcelWb = ReturnType<typeof readWorkbook>;

function PreviewCard({
  label,
  value,
  highlight = false,
}: {
  label: string;
  value: number;
  highlight?: boolean;
}) {
  return (
    <div
      className={`rounded-xl border p-4 text-center ${
        highlight ? "border-teal-200 bg-teal-50/60" : "border-slate-200 bg-white"
      }`}
    >
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <AnimatedNumber
        value={value}
        className={`mt-1 block text-2xl font-bold ${highlight ? "text-teal-700" : ""}`}
      />
    </div>
  );
}

function MappingIssues({
  parsed,
}: {
  parsed: { invalid: { location: string; reason: string }[]; warnings: string[] };
}) {
  if (parsed.invalid.length === 0 && parsed.warnings.length === 0) return null;
  return (
    <div className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
      {parsed.invalid.length > 0 && (
        <p className="font-medium">
          {parsed.invalid.length} rows could not be read — details on the next step.
        </p>
      )}
      {parsed.warnings.slice(0, 3).map((w, i) => (
        <p key={i}>{w}</p>
      ))}
    </div>
  );
}
