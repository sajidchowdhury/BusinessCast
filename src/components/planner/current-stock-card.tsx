"use client";

/**
 * "Opening stock now" — a dated stock count per product (migration 0006).
 * Phase 7: this quick entry lives on the Planner screen (it moved out of
 * Settings), right under the buy sheet it feeds. Quick entry: type the
 * quantities you can see on the shelf, or bulk-fill from a sheet (the
 * template's Current Stock sheet, or any sheet with a Product Code +
 * quantity header). Saving upserts stock_snapshots, one row per product:
 * the latest count replaces the previous one.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { matchExistingProduct, type ExistingProductLite } from "@/lib/import/duplicates";
import { parseCurrentStockSheet } from "@/lib/import/template-parser";
import * as XLSX from "xlsx";

const PAGE = 1000;

interface SnapshotRow {
  product_id: string;
  qty: number;
  as_of_date: string;
  note: string | null;
}

interface Entry {
  qty: string;
  savedQty: number | null;
  asOf: string | null;
  note: string;
}

export default function CurrentStockCard() {
  const router = useRouter();
  const [products, setProducts] = useState<ExistingProductLite[]>([]);
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const supabase = createClient();
        // Products in 1,000-row pages (same loop as the import wizard).
        const { count, error: countError } = await supabase
          .from("products")
          .select("id", { count: "exact", head: true });
        if (countError) throw new Error(countError.message);
        const all: ExistingProductLite[] = [];
        let from = 0;
        while (from < (count ?? 0)) {
          const { data, error: pageError } = await supabase
            .from("products")
            .select("id,name,pic_no,code,source")
            .order("id", { ascending: true })
            .range(from, from + PAGE - 1);
          if (pageError) throw new Error(pageError.message);
          const got = data?.length ?? 0;
          if (got === 0) break;
          all.push(...(data as ExistingProductLite[]));
          from += got;
        }
        // Existing snapshots, when migration 0006 is applied.
        const snapRows: SnapshotRow[] = [];
        try {
          let fromS = 0;
          for (;;) {
            const { data, error: snapError } = await supabase
              .from("stock_snapshots")
              .select("product_id,qty,as_of_date,note")
              .order("product_id", { ascending: true })
              .range(fromS, fromS + PAGE - 1);
            if (snapError) throw new Error(snapError.message);
            const gotS = data?.length ?? 0;
            if (gotS === 0) break;
            snapRows.push(...(data as SnapshotRow[]));
            fromS += gotS;
          }
        } catch {
          // Table missing → treat as no snapshots; saving will error with the
          // 0006 hint below.
        }
        if (!alive) return;
        const next: Record<string, Entry> = {};
        for (const p of all) {
          const snap = snapRows.find((s) => s.product_id === p.id);
          next[p.id] = {
            qty: snap ? String(snap.qty) : "",
            savedQty: snap ? snap.qty : null,
            asOf: snap?.as_of_date ?? null,
            note: snap?.note ?? "",
          };
        }
        setProducts(all);
        setEntries(next);
      } catch (err) {
        if (alive) {
          setError(err instanceof Error ? err.message : "Could not load products.");
        }
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.code ?? "").toLowerCase().includes(q) ||
        (p.pic_no ?? "").toLowerCase().includes(q),
    );
  }, [products, search]);

  const dirtyIds = useMemo(
    () =>
      Object.keys(entries).filter((id) => {
        const e = entries[id];
        const parsed = e.qty.trim() === "" ? null : Number(e.qty);
        const savedValue = e.savedQty === null ? null : e.savedQty;
        return parsed !== savedValue && !(parsed === null && savedValue === null);
      }),
    [entries],
  );

  function setQty(id: string, qty: string) {
    setEntries((prev) => ({
      ...prev,
      [id]: { ...prev[id], qty, note: prev[id]?.note ?? "" },
    }));
    setSaved(false);
  }

  async function onSave() {
    setBusy(true);
    setError(null);
    setNotice(null);
    setSaved(false);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("Your session expired — sign in and try again.");

      const rows = dirtyIds
        .map((id) => {
          const raw = entries[id].qty.trim();
          if (raw === "") return null;
          const qty = Number(raw);
          if (!Number.isInteger(qty) || qty < 0) {
            throw new Error(`Quantity must be a whole number (got "${raw}").`);
          }
          return { productId: id, qty, note: entries[id].note.trim() || null };
        })
        .filter((r): r is { productId: string; qty: number; note: string | null } => r !== null);

      if (rows.length === 0) {
        setNotice("Nothing changed.");
        return;
      }
      const { error: dbError } = await supabase.from("stock_snapshots").upsert(
        rows.map((r) => ({
          owner_id: user.id,
          product_id: r.productId,
          qty: r.qty,
          as_of_date: new Date().toISOString().slice(0, 10),
          note: r.note,
        })),
        { onConflict: "owner_id,product_id" },
      );
      if (dbError) {
        if (/relation .* does not exist|42703/i.test(dbError.message)) {
          throw new Error(
            `${dbError.message} — run supabase/migrations/0006_stock_movements.sql in the Supabase SQL Editor first.`,
          );
        }
        throw new Error(dbError.message);
      }
      setEntries((prev) => {
        const next = { ...prev };
        for (const r of rows) {
          next[r.productId] = {
            ...next[r.productId],
            qty: String(r.qty),
            savedQty: r.qty,
            asOf: new Date().toISOString().slice(0, 10),
            note: r.note ?? "",
          };
        }
        return next;
      });
      setSaved(true);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Saving failed.");
    } finally {
      setBusy(false);
    }
  }

  async function onImportFile(file: File) {
    setError(null);
    setNotice(null);
    try {
      const buffer = await file.arrayBuffer();
      const wb = XLSX.read(buffer, { type: "array" });
      const sheetName = wb.SheetNames.find((n) => n.toLowerCase() === "current stock") ?? wb.SheetNames[0];
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], {
        header: 1,
        raw: true,
        defval: null,
      }) as unknown as never[][];
      const warnings: string[] = [];
      const parsed = parseCurrentStockSheet(rows, warnings);
      if (!parsed || parsed.products.length === 0) {
        throw new Error(
          warnings[0] ?? "No readable rows — the sheet needs a Product Code column and a quantity column.",
        );
      }
      // Fill the inputs that match a product; report the rest.
      const byCode = new Map(products.filter((p) => p.code).map((p) => [p.code as string, p.id]));
      let matched = 0;
      const unmatched: string[] = [];
      setEntries((prev) => {
        const next = { ...prev };
        for (const r of parsed.products) {
          const id = byCode.get(r.code);
          if (id && next[id]) {
            next[id] = { ...next[id], qty: String(r.qty), note: r.note ?? next[id].note };
            matched += 1;
          } else {
            unmatched.push(r.code);
          }
        }
        return next;
      });
      setSaved(false);
      setNotice(
        `Filled ${matched} product${matched === 1 ? "" : "s"} from "${file.name}". Review below, then Save.` +
          (unmatched.length > 0
            ? ` ${unmatched.length} row${unmatched.length === 1 ? "" : "s"} did not match any product and were ignored.`
            : "") +
          (warnings.length > 0 ? ` Note: ${warnings[0]}` : ""),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read this file.");
    }
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Current stock (opening stock now)</h2>
          <p className="mt-1 text-xs text-slate-500">
            What is on the shelf today. The forecast uses this instead of guessing from the
            old order file. Leave blank for products you do not count.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Fill from sheet
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".xlsx,.xls"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onImportFile(f);
              e.target.value = "";
            }}
          />
        </div>
      </div>

      {loading ? (
        <p className="mt-4 text-sm text-slate-500">Loading products...</p>
      ) : products.length === 0 ? (
        <p className="mt-4 text-sm text-slate-500">
          Import your products first (Dashboard → Import), then their current stock can be
          recorded here.
        </p>
      ) : (
        <>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, code or picture number..."
            className="mt-4 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-100"
          />
          <div className="mt-3 max-h-96 overflow-y-auto rounded-lg border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-3 py-2">Product</th>
                  <th className="px-3 py-2">Code</th>
                  <th className="px-3 py-2 w-32 text-right">Qty now</th>
                  <th className="px-3 py-2 w-36">Counted on</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => {
                  const e = entries[p.id];
                  if (!e) return null;
                  return (
                    <tr key={p.id} className="border-t border-slate-100">
                      <td className="px-3 py-1.5">
                        {p.pic_no ? <span className="text-slate-400">{p.pic_no} · </span> : null}
                        {p.name}
                      </td>
                      <td className="px-3 py-1.5 text-slate-500">{p.code ?? "—"}</td>
                      <td className="px-3 py-1.5 text-right">
                        <input
                          type="number"
                          min={0}
                          step={1}
                          value={e.qty}
                          onChange={(ev) => setQty(p.id, ev.target.value)}
                          className="w-24 rounded-md border border-slate-300 px-2 py-1 text-right text-xs outline-none focus:border-teal-600 focus:ring-1 focus:ring-teal-100"
                        />
                      </td>
                      <td className="px-3 py-1.5 text-slate-400">{e.asOf ?? "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {error && <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          {notice && <p className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-600">{notice}</p>}
          {saved && (
            <p className="mt-3 rounded-lg bg-teal-50 p-3 text-sm text-teal-800">
              Saved {dirtyIds.length === 0 ? "— the forecast now uses these counts." : ""}
            </p>
          )}

          <div className="mt-4 flex items-center gap-3">
            <button
              type="button"
              onClick={onSave}
              disabled={busy || loading}
              className="rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy ? "Saving..." : `Save stock${dirtyIds.length > 0 ? ` (${dirtyIds.length} changed)` : ""}`}
            </button>
            <p className="text-xs text-slate-500">
              Counts are saved with today&apos;s date; a new count replaces the old one.
            </p>
          </div>
        </>
      )}
    </section>
  );
}
