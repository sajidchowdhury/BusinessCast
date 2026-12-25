"use client";

/**
 * Purchase orders (migration 0008) — manual add/edit for sparse history.
 * Five rows are enough to start: ref, product, order date, qty, sea or air,
 * and the dates the order moved. China quantities never touch the demand
 * forecast; they only feed in-transit stock (open POs with an ETA) and the
 * lead-time report. Bulk entry: "Fill from sheet" reads the template's
 * Purchases sheet (or any sheet with the same headers).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { type ExistingProductLite } from "@/lib/import/duplicates";
import { parsePurchaseOrdersSheet, type PurchaseStatus } from "@/lib/import/purchase-parser";
import { isOpenOrder, type PurchaseOrderLite } from "@/lib/forecast/in-transit";
import * as XLSX from "xlsx";

const PAGE = 1000;
const CHUNK = 250;

interface SavedPO {
  id: string;
  product_id: string;
  ref: string | null;
  order_date: string;
  qty: number;
  mode: string | null;
  ship_date: string | null;
  eta_date: string | null;
  received_date: string | null;
  status: string;
  note: string | null;
}

interface Entry {
  id: string | null; // null = not saved yet
  productId: string;
  ref: string;
  orderDate: string;
  qty: string;
  mode: "" | "sea" | "air";
  shipDate: string;
  etaDate: string;
  receivedDate: string;
  status: PurchaseStatus;
  note: string;
  /** Normalized fields when loaded/created; a mismatch means "changed". */
  snapshot: string;
}

function normalize(e: Omit<Entry, "snapshot">): string {
  return JSON.stringify({
    id: e.id,
    productId: e.productId,
    ref: e.ref.trim(),
    orderDate: e.orderDate,
    qty: e.qty.trim(),
    mode: e.mode,
    shipDate: e.shipDate,
    etaDate: e.etaDate,
    receivedDate: e.receivedDate,
    status: e.status,
    note: e.note.trim(),
  });
}

function toEntry(row: SavedPO): Entry {
  const base: Omit<Entry, "snapshot"> = {
    id: row.id,
    productId: row.product_id,
    ref: row.ref ?? "",
    orderDate: String(row.order_date).slice(0, 10),
    qty: String(row.qty),
    mode: row.mode === "sea" || row.mode === "air" ? row.mode : "",
    shipDate: row.ship_date ? String(row.ship_date).slice(0, 10) : "",
    etaDate: row.eta_date ? String(row.eta_date).slice(0, 10) : "",
    receivedDate: row.received_date ? String(row.received_date).slice(0, 10) : "",
    status:
      row.status === "shipped" || row.status === "received" || row.status === "cancelled"
        ? row.status
        : "ordered",
    note: row.note ?? "",
  };
  return { ...base, snapshot: normalize(base) };
}

function blankEntry(today: string): Entry {
  const base: Omit<Entry, "snapshot"> = {
    id: null,
    productId: "",
    ref: "",
    orderDate: today,
    qty: "",
    mode: "sea",
    shipDate: "",
    etaDate: "",
    receivedDate: "",
    status: "ordered",
    note: "",
  };
  return { ...base, snapshot: normalize(base) };
}

const inputCls =
  "w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs outline-none focus:border-teal-600 focus:ring-1 focus:ring-teal-100";

export default function PurchaseOrdersCard() {
  const router = useRouter();
  const [products, setProducts] = useState<ExistingProductLite[]>([]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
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

        const pos: SavedPO[] = [];
        try {
          let fromP = 0;
          for (;;) {
            const { data, error: poError } = await supabase
              .from("purchase_orders")
              .select(
                "id,product_id,ref,order_date,qty,mode,ship_date,eta_date,received_date,status,note",
              )
              .order("order_date", { ascending: false })
              .order("created_at", { ascending: false })
              .range(fromP, fromP + PAGE - 1);
            if (poError) throw new Error(poError.message);
            const gotP = data?.length ?? 0;
            if (gotP === 0) break;
            pos.push(...(data as SavedPO[]));
            fromP += gotP;
          }
        } catch {
          // Table missing → treat as none; saving errors with the 0008 hint.
        }

        if (!alive) return;
        setProducts(all);
        setEntries(pos.map(toEntry));
      } catch (err) {
        if (alive) {
          setError(err instanceof Error ? err.message : "Could not load purchase orders.");
        }
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  function patch(index: number, changes: Partial<Entry>) {
    setEntries((prev) =>
      prev.map((e, i) => {
        if (i !== index) return e;
        const next = { ...e, ...changes };
        return { ...next, snapshot: e.snapshot }; // snapshot only changes on save
      }),
    );
    setNotice(null);
  }

  const changed = useMemo(
    () => entries.filter((e) => normalize(e) !== e.snapshot),
    [entries],
  );

  // Live in-transit summary, computed with the same rule as the forecast.
  const summary = useMemo(() => {
    const lites: PurchaseOrderLite[] = [];
    for (const e of entries) {
      if (!e.productId || e.orderDate === "") continue;
      const qty = Number(e.qty);
      if (!Number.isFinite(qty) || qty < 0) continue;
      lites.push({
        productId: e.productId,
        ref: e.ref.trim() || null,
        qty,
        mode: e.mode === "sea" || e.mode === "air" ? e.mode : null,
        orderDate: e.orderDate,
        shipDate: e.shipDate || null,
        etaDate: e.etaDate || null,
        receivedDate: e.receivedDate || null,
        status: e.status,
      });
    }
    const open = lites.filter(isOpenOrder);
    return {
      openCount: open.length,
      openUnits: open.reduce((t, p) => t + p.qty, 0),
      undatedUnits: open.filter((p) => !p.etaDate).reduce((t, p) => t + p.qty, 0),
    };
  }, [entries]);

  function validate(e: Entry, index: number): string | null {
    const where = e.ref.trim() ? `order "${e.ref.trim()}"` : `row ${index + 1}`;
    if (!e.productId) return `${where}: pick a product.`;
    if (!e.orderDate) return `${where}: the order date is required.`;
    const qty = Number(e.qty.trim());
    if (e.qty.trim() === "" || !Number.isInteger(qty) || qty < 0) {
      return `${where}: qty must be a whole number (got "${e.qty.trim()}").`;
    }
    return null;
  }

  function payload(e: Entry, ownerId: string) {
    return {
      owner_id: ownerId,
      product_id: e.productId,
      ref: e.ref.trim() || null,
      order_date: e.orderDate,
      qty: Number(e.qty.trim()),
      mode: e.mode === "sea" || e.mode === "air" ? e.mode : null,
      ship_date: e.shipDate || null,
      eta_date: e.etaDate || null,
      received_date: e.receivedDate || null,
      status: e.status,
      note: e.note.trim() || null,
    };
  }

  async function onSave() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("Your session expired — sign in and try again.");

      for (let i = 0; i < entries.length; i++) {
        const problem = validate(entries[i], i);
        if (problem) throw new Error(problem);
      }

      const toInsert = changed.filter((e) => e.id === null);
      const toUpdate = changed.filter((e) => e.id !== null);

      for (let i = 0; i < toInsert.length; i += CHUNK) {
        const group = toInsert.slice(i, i + CHUNK);
        const { data, error: dbError } = await supabase
          .from("purchase_orders")
          .insert(group.map((e) => payload(e, user.id)))
          .select("id");
        if (dbError) throw dbErrorHint(dbError);
        if (data) {
          for (let k = 0; k < (data as { id: string }[]).length; k++) {
            group[k].id = (data as { id: string }[])[k].id;
          }
        }
      }

      for (const e of toUpdate) {
        if (!e.id) continue;
        const { error: dbError } = await supabase
          .from("purchase_orders")
          .update(payload(e, user.id))
          .eq("id", e.id);
        if (dbError) throw dbErrorHint(dbError);
      }

      // Freeze the now-saved values as the new snapshot.
      setEntries((prev) =>
        prev.map((e) => ({ ...e, snapshot: normalize(e) })),
      );
      setNotice(
        toInsert.length + toUpdate.length === 0
          ? "Nothing changed."
          : `Saved ${toInsert.length + toUpdate.length} purchase order${
              toInsert.length + toUpdate.length === 1 ? "" : "s"
            }. The forecast now counts open orders with an ETA as arriving stock.`,
      );
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Saving failed.");
    } finally {
      setBusy(false);
    }
  }

  function dbErrorHint(dbError: { message: string; code?: string }): Error {
    if (/relation .* does not exist|42703|purchase_orders/i.test(dbError.message)) {
      return new Error(
        `${dbError.message} — run supabase/migrations/0008_purchase_orders.sql in the Supabase SQL Editor first.`,
      );
    }
    if (dbError.code === "23505" || /duplicate key|unique/i.test(dbError.message)) {
      return new Error(
        `${dbError.message} — a purchase order with that Ref already exists; each Ref can be used once.`,
      );
    }
    return new Error(dbError.message);
  }

  async function onDelete(index: number) {
    const entry = entries[index];
    if (!entry.id) {
      // Not saved yet — just drop the row.
      setEntries((prev) => prev.filter((_, i) => i !== index));
      return;
    }
    if (!window.confirm(`Delete purchase order ${entry.ref.trim() || "(no ref)"}? This cannot be undone.`)) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const supabase = createClient();
      const { error: dbError } = await supabase
        .from("purchase_orders")
        .delete()
        .eq("id", entry.id);
      if (dbError) throw dbErrorHint(dbError);
      setEntries((prev) => prev.filter((_, i) => i !== index));
      setNotice("Purchase order deleted.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed.");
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
      const sheetName =
        wb.SheetNames.find((n) => n.toLowerCase() === "purchases") ?? wb.SheetNames[0];
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], {
        header: 1,
        raw: true,
        defval: null,
      }) as unknown as never[][];
      const warnings: string[] = [];
      const parsed = parsePurchaseOrdersSheet(rows, warnings);
      if (!parsed || parsed.orders.length === 0) {
        throw new Error(
          warnings[0] ??
            "No readable rows — the sheet needs Product Code, Order Date and Qty columns.",
        );
      }
      const invalidNote =
        parsed.invalid.length > 0
          ? ` ${parsed.invalid.length} row${parsed.invalid.length === 1 ? "" : "s"} had problems and were skipped (see the template rules).`
          : "";

      const byCode = new Map(
        products.filter((p) => p.code).map((p) => [p.code as string, p.id]),
      );
      let matched = 0;
      const unmatched: string[] = [];

      setEntries((prev) => {
        const next = [...prev];
        for (const r of parsed.orders) {
          const productId = byCode.get(r.code);
          if (!productId) {
            unmatched.push(r.code);
            continue;
          }
          matched += 1;
          // Same Ref → update that row; otherwise append a new one.
          const existingIdx = r.ref
            ? next.findIndex((e) => e.ref.trim() !== "" && e.ref.trim() === r.ref)
            : -1;
          const changes = {
            productId,
            orderDate: r.orderDate,
            qty: String(r.qty),
            mode: (r.mode ?? "") as Entry["mode"],
            shipDate: r.shipDate ?? "",
            etaDate: r.etaDate ?? "",
            receivedDate: r.receivedDate ?? "",
            status: r.status,
            note: r.note ?? "",
          };
          if (existingIdx >= 0) {
            next[existingIdx] = { ...next[existingIdx], ...changes };
          } else {
            next.push({
              id: null,
              ref: r.ref ?? "",
              ...changes,
              snapshot: "imported", // never equal to normalize() → counts as changed
            });
          }
        }
        return next;
      });
      setNotice(
        `Filled ${matched} order${matched === 1 ? "" : "s"} from "${file.name}". Review below, then Save.` +
          (unmatched.length > 0
            ? ` ${unmatched.length} row${unmatched.length === 1 ? "" : "s"} did not match any product code and were ignored.`
            : "") +
          invalidNote,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read this file.");
    }
  }

  const today = new Date().toISOString().slice(0, 10);

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Purchase orders (China shipments)</h2>
          <p className="mt-1 text-xs text-slate-500">
            What you ordered from China and when it should arrive. These numbers are never
            treated as demand — the forecast only subtracts open orders with an ETA from
            what you need to buy, and learns your real lead times.
          </p>
          {summary.openCount > 0 && (
            <p className="mt-1 text-xs text-slate-500">
              <strong>{summary.openCount}</strong> open order
              {summary.openCount === 1 ? "" : "s"} ({summary.openUnits.toLocaleString()}{" "}
              units){summary.undatedUnits > 0 ? `, ${summary.undatedUnits.toLocaleString()} without an ETA yet` : ""}.
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Fill from sheet
          </button>
          <button
            type="button"
            onClick={() => {
              setEntries((prev) => [...prev, blankEntry(today)]);
              setNotice(null);
            }}
            className="rounded-lg border border-teal-300 bg-teal-50 px-3 py-2 text-xs font-medium text-teal-800 hover:bg-teal-100"
          >
            Add order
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
        <p className="mt-4 text-sm text-slate-500">Loading purchase orders...</p>
      ) : products.length === 0 ? (
        <p className="mt-4 text-sm text-slate-500">
          Import your products first (Dashboard → Import), then purchase orders can be
          recorded here.
        </p>
      ) : entries.length === 0 ? (
        <p className="mt-4 text-sm text-slate-500">
          No purchase orders yet. Add one, or fill from the template&apos;s Purchases
          sheet — order date, qty, sea or air, and the expected arrival are enough.
        </p>
      ) : (
        <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full min-w-[900px] text-left text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="px-2 py-2">Product</th>
                <th className="px-2 py-2 w-24">Ref</th>
                <th className="px-2 py-2 w-32">Order date</th>
                <th className="px-2 py-2 w-20 text-right">Qty</th>
                <th className="px-2 py-2 w-20">Mode</th>
                <th className="px-2 py-2 w-32">Ship date</th>
                <th className="px-2 py-2 w-32">ETA</th>
                <th className="px-2 py-2 w-32">Received</th>
                <th className="px-2 py-2 w-28">Status</th>
                <th className="px-2 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e, index) => (
                <tr
                  key={e.id ?? `new-${index}`}
                  className={`border-t border-slate-100 ${normalize(e) !== e.snapshot ? "bg-amber-50/60" : ""}`}
                >
                  <td className="px-2 py-1.5">
                    <select
                      value={e.productId}
                      onChange={(ev) => patch(index, { productId: ev.target.value })}
                      className={inputCls}
                    >
                      <option value="">Pick a product...</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.pic_no ? `${p.pic_no} · ` : ""}
                          {p.name}
                          {p.code ? ` (${p.code})` : ""}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-1.5">
                    <input
                      type="text"
                      value={e.ref}
                      onChange={(ev) => patch(index, { ref: ev.target.value })}
                      placeholder="PO-123"
                      className={inputCls}
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <input
                      type="date"
                      value={e.orderDate}
                      onChange={(ev) => patch(index, { orderDate: ev.target.value })}
                      className={inputCls}
                    />
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={e.qty}
                      onChange={(ev) => patch(index, { qty: ev.target.value })}
                      className={`${inputCls} text-right`}
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <select
                      value={e.mode}
                      onChange={(ev) => patch(index, { mode: ev.target.value as Entry["mode"] })}
                      className={inputCls}
                    >
                      <option value="">—</option>
                      <option value="sea">sea</option>
                      <option value="air">air</option>
                    </select>
                  </td>
                  <td className="px-2 py-1.5">
                    <input
                      type="date"
                      value={e.shipDate}
                      onChange={(ev) => patch(index, { shipDate: ev.target.value })}
                      className={inputCls}
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <input
                      type="date"
                      value={e.etaDate}
                      onChange={(ev) => patch(index, { etaDate: ev.target.value })}
                      className={inputCls}
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <input
                      type="date"
                      value={e.receivedDate}
                      onChange={(ev) => patch(index, { receivedDate: ev.target.value })}
                      className={inputCls}
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <select
                      value={e.status}
                      onChange={(ev) =>
                        patch(index, { status: ev.target.value as PurchaseStatus })
                      }
                      className={inputCls}
                    >
                      <option value="ordered">ordered</option>
                      <option value="shipped">shipped</option>
                      <option value="received">received</option>
                      <option value="cancelled">cancelled</option>
                    </select>
                  </td>
                  <td className="px-2 py-1.5 text-center">
                    <button
                      type="button"
                      onClick={() => void onDelete(index)}
                      disabled={busy}
                      className="rounded-md px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-40"
                      title="Delete this purchase order"
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {error && <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-600">{notice}</p>}

      {entries.length > 0 && (
        <div className="mt-4 flex items-center gap-3">
          <button
            type="button"
            onClick={onSave}
            disabled={busy || loading}
            className="rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy
              ? "Saving..."
              : `Save${changed.length > 0 ? ` (${changed.length} changed)` : ""}`}
          </button>
          <p className="text-xs text-slate-500">
            Changed rows are highlighted. Open orders with an ETA are subtracted from the
            forecast&apos;s arriving stock the moment they are saved.
          </p>
        </div>
      )}
    </section>
  );
}
