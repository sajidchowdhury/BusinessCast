"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export interface ImportRecord {
  id: string;
  kind: string;
  file_name: string;
  sheets: string | null;
  rows_ok: number;
  rows_skipped: number;
  total_units: string | number;
  created_at: string;
  undone_at: string | null;
}

/** Import history with one-click undo. Undo removes exactly that import's rows. */
export default function ImportHistory({ imports }: { imports: ImportRecord[] }) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function undo(rec: ImportRecord) {
    const units = Number(rec.total_units).toLocaleString();
    setBusyId(rec.id);
    setError(null);
    try {
      const supabase = createClient();
      const table =
        rec.kind === "sales" ? "sales_rows" : rec.kind === "purchases" ? "purchase_orders" : "order_rows";

      // How many of this import's rows still exist? A later import may have
      // replaced some of them, and the confirm text must not pretend otherwise.
      const { count, error: countError } = await supabase
        .from(table)
        .select("id", { count: "exact", head: true })
        .eq("import_id", rec.id);
      if (countError) throw new Error(countError.message);
      const remaining = count ?? 0;
      const replaced = Math.max(0, rec.rows_ok - remaining);

      const message =
        replaced > 0
          ? `Undo import of "${rec.file_name}"?\n\n${replaced} of its ${rec.rows_ok} rows were replaced by a later import. Undoing removes the remaining ${remaining} rows (${units} units); the replaced rows stay removed. Undo the later import first if you want them back.`
          : `Undo import of "${rec.file_name}"?\n\nThis permanently deletes its ${remaining} saved rows (${units} units). Other imports are not touched.`;
      if (!window.confirm(message)) return;

      const { error: delError } = await supabase
        .from(table)
        .delete()
        .eq("import_id", rec.id);
      if (delError) throw new Error(delError.message);
      const { error: updError } = await supabase
        .from("imports")
        .update({ undone_at: new Date().toISOString() })
        .eq("id", rec.id);
      if (updError) throw new Error(updError.message);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Undo failed.");
    } finally {
      setBusyId(null);
    }
  }

  if (imports.length === 0) return null;

  return (
    <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="text-base font-semibold">Import history</h2>
      {error && (
        <p className="mt-2 rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>
      )}
      <ul className="mt-3 divide-y divide-slate-100">
        {imports.map((rec) => (
          <li key={rec.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">
                <span
                  className={`mr-2 inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                    rec.kind === "sales"
                      ? "bg-teal-100 text-teal-800"
                      : rec.kind === "purchases"
                        ? "bg-amber-100 text-amber-800"
                        : "bg-indigo-100 text-indigo-800"
                  }`}
                >
                  {rec.kind}
                </span>
                {rec.file_name}
                {rec.undone_at && (
                  <span className="ml-2 text-xs font-normal text-slate-400">(undone)</span>
                )}
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                {new Date(rec.created_at).toLocaleString()} ·{" "}
                {Number(rec.total_units).toLocaleString()} units · {rec.rows_ok} rows
                {rec.rows_skipped > 0 ? ` · ${rec.rows_skipped} skipped` : ""}
              </p>
            </div>
            {!rec.undone_at && (
              <button
                type="button"
                onClick={() => void undo(rec)}
                disabled={busyId === rec.id}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {busyId === rec.id ? "Undoing..." : "Undo"}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
