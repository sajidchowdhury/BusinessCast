"use client";

/**
 * Purchase orders import — the fourth import box on the dashboard.
 *
 * Reads an Excel file, finds the sheet that carries the Purchases headers
 * (Product Code, Order Date, Qty), shows every row it parsed and every row it
 * rejected before anything is written, then saves. Saved rows are undoable
 * from the import history like any other import.
 */
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { parsePurchaseOrdersSheet, type ParsedPurchaseOrderRow } from "@/lib/import/purchase-parser";
import { readWorkbook, savePurchaseOrdersImport, sha256Hex, sheetAOA } from "./import-save";

type Phase = "pick" | "preview" | "saving" | "done" | "error";

interface Preview {
  fileName: string;
  sheetName: string;
  fileHash: string;
  orders: ParsedPurchaseOrderRow[];
  invalid: Array<{ location: string; reason: string }>;
  warnings: string[];
}

export default function PurchaseOrdersImport() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>("pick");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ saved: number; units: number; created: number; skipped: number } | null>(null);

  function reset() {
    setPhase("pick");
    setPreview(null);
    setError(null);
    setResult(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  async function onFile(file: File) {
    setError(null);
    setResult(null);
    setPhase("preview");
    try {
      const buffer = await file.arrayBuffer();
      const hash = await sha256Hex(buffer);
      const wb = readWorkbook(buffer);
      const warnings: string[] = [];

      let parsed: ReturnType<typeof parsePurchaseOrdersSheet> = null;
      let sheetName = "";
      for (const name of wb.SheetNames) {
        const attempt = parsePurchaseOrdersSheet(sheetAOA(wb, name), warnings);
        if (attempt) {
          parsed = attempt;
          sheetName = name;
          break;
        }
      }

      if (!parsed) {
        setPhase("error");
        setError(
          "No Purchases sheet found. The sheet needs a header row with Product Code, Order Date and Qty — download the template below to see the format.",
        );
        return;
      }

      setPreview({
        fileName: file.name,
        sheetName,
        fileHash: hash,
        orders: parsed.orders,
        invalid: parsed.invalid,
        warnings,
      });
    } catch (e) {
      setPhase("error");
      setError(e instanceof Error ? e.message : "Could not read that file.");
    }
  }

  async function save() {
    if (!preview || preview.orders.length === 0) return;
    setPhase("saving");
    setError(null);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("Your session expired — sign in and try again.");

      const out = await savePurchaseOrdersImport({
        supabase,
        ownerId: user.id,
        fileName: preview.fileName,
        fileHash: preview.fileHash,
        sheetName: preview.sheetName,
        orders: preview.orders,
      });
      setResult({ saved: out.saved, units: out.units, created: out.createdProducts, skipped: out.skipped });
      setPhase("done");
      router.refresh();
    } catch (e) {
      setPhase("error");
      setError(e instanceof Error ? e.message : "Saving failed.");
    }
  }

  const units = preview?.orders.reduce((t, o) => t + o.qty, 0) ?? 0;

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Purchase orders (China shipments)</h2>
          <p className="mt-1 text-xs text-slate-500">
            Order date, quantity, sea or air, ETA. These never affect demand — they
            only count stock already on its way and teach the lead-time report.
          </p>
        </div>
        <a
          href="/templates/BusinessCast_Purchase_Orders_Template.xlsx"
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:border-teal-600 hover:text-teal-800"
        >
          Download template
        </a>
      </div>

      {phase === "pick" || phase === "error" ? (
        <div className="mt-4">
          <input
            ref={inputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void onFile(file);
            }}
            className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-teal-700 file:px-4 file:py-2 file:text-sm file:font-semibold file:text-white hover:file:bg-teal-800"
          />
          {error ? <p className="mt-3 rounded-lg bg-red-50 p-3 text-xs text-red-700">{error}</p> : null}
        </div>
      ) : null}

      {phase === "preview" && preview ? (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <p>
              <strong className="text-slate-800">{preview.fileName}</strong> · sheet “{preview.sheetName}”
            </p>
            <p>
              {preview.orders.length} valid row{preview.orders.length === 1 ? "" : "s"} ·{" "}
              {units.toLocaleString()} units
              {preview.invalid.length > 0 ? (
                <span className="ml-2 text-amber-700">
                  {preview.invalid.length} rejected (not saved)
                </span>
              ) : null}
            </p>
          </div>

          {preview.warnings.length > 0 ? (
            <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-amber-700">
              {preview.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          ) : null}

          <div className="max-h-72 overflow-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-[11px]">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-2 py-1.5">Ref</th>
                  <th className="px-2 py-1.5">Product</th>
                  <th className="px-2 py-1.5">Ordered</th>
                  <th className="px-2 py-1.5 text-right">Qty</th>
                  <th className="px-2 py-1.5">Mode</th>
                  <th className="px-2 py-1.5">ETA</th>
                  <th className="px-2 py-1.5">Status</th>
                </tr>
              </thead>
              <tbody>
                {preview.orders.map((o) => (
                  <tr key={`${o.sheetRow}-${o.code}`} className="border-t border-slate-100">
                    <td className="px-2 py-1.5 text-slate-500">{o.ref ?? "—"}</td>
                    <td className="px-2 py-1.5 text-slate-800">{o.name ?? o.code}</td>
                    <td className="px-2 py-1.5 text-slate-500">{o.orderDate}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{o.qty.toLocaleString()}</td>
                    <td className="px-2 py-1.5 text-slate-500">{o.mode ?? "—"}</td>
                    <td className="px-2 py-1.5 text-slate-500">{o.etaDate ?? "—"}</td>
                    <td className="px-2 py-1.5 text-slate-500">{o.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {preview.invalid.length > 0 ? (
            <ul className="max-h-32 space-y-0.5 overflow-auto rounded-lg bg-amber-50 p-2 text-[11px] text-amber-800">
              {preview.invalid.map((row) => (
                <li key={`${row.location}-${row.reason}`}>
                  {row.location}: {row.reason}
                </li>
              ))}
            </ul>
          ) : null}

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={save}
              disabled={preview.orders.length === 0}
              className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
            >
              Save {preview.orders.length} purchase order{preview.orders.length === 1 ? "" : "s"}
            </button>
            <button
              type="button"
              onClick={reset}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              Cancel
            </button>
            <p className="text-[11px] text-slate-500">
              A re-import of the same reference replaces the older row.
            </p>
          </div>
        </div>
      ) : null}

      {phase === "done" && result ? (
        <div className="mt-4 rounded-lg bg-emerald-50 p-3 text-xs text-emerald-800">
          <p className="font-semibold">
            Saved {result.saved} purchase order{result.saved === 1 ? "" : "s"} ·{" "}
            {result.units.toLocaleString()} units
          </p>
          <p className="mt-1">
            {result.created > 0
              ? `${result.created} new product${result.created === 1 ? "" : "s"} created. `
              : ""}
            {result.skipped > 0 ? `${result.skipped} row${result.skipped === 1 ? "" : "s"} skipped — no matching product. ` : ""}
            Undo from the import history below.
          </p>
          <button
            type="button"
            onClick={reset}
            className="mt-2 rounded-lg border border-emerald-300 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
          >
            Import another file
          </button>
        </div>
      ) : null}

      {phase === "saving" ? <p className="mt-4 text-xs text-slate-500">Saving…</p> : null}
    </section>
  );
}
