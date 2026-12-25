"use client";

import { useMemo, useState } from "react";
import Link from "next/link";

export interface ProductRow {
  id: string;
  name: string;
  code: string | null;
  pic: string | null;
  category: string | null;
  units: number;
  share: number;
  abc: "A" | "B" | "C";
  /** Censoring report (Phase 4): months observed and months censored. */
  monthsObserved: number;
  censoredMonths: number;
  censoredShare: number;
  likelyPartialMonths: number;
}

type SortKey = "name" | "units" | "share";

function abcBadge(abc: "A" | "B" | "C"): string {
  if (abc === "A") return "bg-teal-50 text-teal-700 ring-1 ring-teal-200";
  if (abc === "B") return "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200";
  return "bg-slate-100 text-slate-600 ring-1 ring-slate-200";
}

export default function ProductTable({
  rows,
  grandTotal,
}: {
  rows: ProductRow[];
  grandTotal: number;
}) {
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("units");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? rows.filter(
          (r) =>
            r.name.toLowerCase().includes(q) ||
            (r.code ?? "").toLowerCase().includes(q) ||
            (r.category ?? "").toLowerCase().includes(q),
        )
      : rows;
    return [...filtered].sort((a, b) => {
      let cmp = 0;
      if (sortKey === "name") cmp = a.name.localeCompare(b.name);
      else cmp = a[sortKey] - b[sortKey];
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [rows, query, sortKey, sortDir]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir(key === "name" ? "asc" : "desc");
    }
  }

  const thButton =
    "inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 hover:text-slate-800";
  const arrow = (key: SortKey) => (sortKey === key ? (sortDir === "asc" ? " ↑" : " ↓") : "");

  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search product, code or category"
          className="w-full max-w-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-100"
        />
        <p className="text-xs text-slate-500">
          {visible.length} of {rows.length} products · {grandTotal.toLocaleString()} units
        </p>
      </div>

      <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200">
        <table className="w-full min-w-[900px] text-left text-xs">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="px-3 py-2.5">
                <button type="button" onClick={() => toggleSort("name")} className={thButton}>
                  Product{arrow("name")}
                </button>
              </th>
              <th className="px-3 py-2.5">Code</th>
              <th className="px-3 py-2.5">Pic</th>
              <th className="px-3 py-2.5">Category</th>
              <th className="px-3 py-2.5 text-right">
                <button type="button" onClick={() => toggleSort("units")} className={thButton}>
                  Units{arrow("units")}
                </button>
              </th>
              <th className="px-3 py-2.5 text-right">
                <button type="button" onClick={() => toggleSort("share")} className={thButton}>
                  Share{arrow("share")}
                </button>
              </th>
              <th className="px-3 py-2.5 text-right">ABC</th>
              <th className="px-3 py-2.5 text-right">Censored</th>
              <th className="px-3 py-2.5 text-right">Forecast</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={row.id} className="border-t border-slate-100 hover:bg-slate-50/70">
                <td className="px-3 py-2.5 font-medium text-slate-800">{row.name}</td>
                <td className="px-3 py-2.5 text-slate-500">{row.code ?? "—"}</td>
                <td className="px-3 py-2.5 text-slate-500">{row.pic ?? "—"}</td>
                <td className="px-3 py-2.5 text-slate-500">{row.category ?? "—"}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{row.units.toLocaleString()}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{row.share.toFixed(1)}%</td>
                <td className="px-3 py-2.5 text-right">
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${abcBadge(row.abc)}`}>
                    {row.abc}
                  </span>
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  {row.monthsObserved === 0 ? (
                    <span className="text-slate-400">—</span>
                  ) : (
                    <span
                      title={
                        `${row.censoredMonths} of ${row.monthsObserved} months censored (${row.censoredShare}%)` +
                        (row.likelyPartialMonths > 0
                          ? ` · ${row.likelyPartialMonths} more likely partial`
                          : "")
                      }
                      className={
                        row.censoredMonths > 0
                          ? "font-medium text-amber-700"
                          : "text-slate-400"
                      }
                    >
                      {row.censoredMonths} of {row.monthsObserved} ({row.censoredShare}%)
                    </span>
                  )}
                </td>
                <td className="px-3 py-2.5 text-right">
                  <Link
                    href="/forecast"
                    className="text-[11px] font-medium text-teal-700 hover:underline"
                  >
                    Open forecast
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {visible.length === 0 && (
        <p className="mt-3 rounded-lg bg-slate-50 p-3 text-center text-xs text-slate-500">
          No products match “{query}”. Import sales data or clear the search.
        </p>
      )}
    </div>
  );
}
