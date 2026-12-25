"use client";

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

type SortKey = "name" | "units";

function abcBadge(abc: "A" | "B" | "C"): string {
  if (abc === "A") return "bg-teal-50 text-teal-700 ring-1 ring-teal-200";
  if (abc === "B") return "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200";
  return "bg-slate-100 text-slate-600 ring-1 ring-slate-200";
}

/**
 * Search, sort and paging live in the URL, so the server fetches one page of
 * products and only their sales rows. The old table filtered and sorted a
 * fully-loaded catalogue in the browser, which meant shipping every row.
 */
export default function ProductTable({
  rows,
  grandTotal,
  total,
  page,
  pages,
  search,
  sort,
}: {
  rows: ProductRow[];
  grandTotal: number;
  /** Products matching the current search, across all pages. */
  total: number;
  page: number;
  pages: number;
  search: string;
  sort: SortKey;
}) {
  const thButton =
    "inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 hover:text-slate-800";
  const arrow = (key: SortKey) => (sort === key ? " ↓" : "");
  const href = (next: Partial<{ page: number; q: string; sort: SortKey }>) => {
    const params = new URLSearchParams();
    const p = next.page ?? page;
    const q = next.q ?? search;
    const s = next.sort ?? sort;
    if (p > 1) params.set("page", String(p));
    if (q) params.set("q", q);
    if (s === "name") params.set("sort", "name");
    const qs = params.toString();
    return qs ? `/products?${qs}` : "/products";
  };

  const first = total === 0 ? 0 : (page - 1) * 50 + 1;
  const last = Math.min(page * 50, total);

  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <form action="/products" method="get" className="flex w-full max-w-sm items-center gap-2">
          {sort === "name" ? <input type="hidden" name="sort" value="name" /> : null}
          <input
            name="q"
            defaultValue={search}
            placeholder="Search product, code or category"
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-100"
          />
          {search ? (
            <Link
              href={href({ q: "", page: 1 })}
              className="text-xs font-medium text-slate-500 hover:text-slate-800"
            >
              Clear
            </Link>
          ) : null}
        </form>
        <p className="text-xs text-slate-500">
          {total === 0
            ? "No products match"
            : `Showing ${first}–${last} of ${total.toLocaleString()} · ${grandTotal.toLocaleString()} units`}
        </p>
      </div>

      <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200">
        <table className="w-full min-w-[900px] text-left text-xs">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="px-3 py-2.5">
                <Link href={href({ sort: "name", page: 1 })} className={thButton}>
                  Product{arrow("name")}
                </Link>
              </th>
              <th className="px-3 py-2.5">Code</th>
              <th className="px-3 py-2.5">Pic</th>
              <th className="px-3 py-2.5">Category</th>
              <th className="px-3 py-2.5 text-right">
                <Link href={href({ sort: "units", page: 1 })} className={thButton}>
                  Units{arrow("units")}
                </Link>
              </th>
              <th className="px-3 py-2.5 text-right">Share</th>
              <th className="px-3 py-2.5 text-right">ABC</th>
              <th className="px-3 py-2.5 text-right">Censored</th>
              <th className="px-3 py-2.5 text-right">Forecast</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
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

      {rows.length === 0 && (
        <p className="mt-3 rounded-lg bg-slate-50 p-3 text-center text-xs text-slate-500">
          No products match “{search}”. Import sales data or clear the search.
        </p>
      )}

      {pages > 1 ? (
        <nav
          aria-label="Products pages"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <p className="text-slate-500">
            Page {page} of {pages}
          </p>
          <div className="flex items-center gap-1">
            {page > 1 ? (
              <Link
                href={href({ page: page - 1 })}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-600 hover:border-teal-600"
              >
                ← Previous
              </Link>
            ) : (
              <span className="cursor-not-allowed rounded-lg border border-slate-100 px-3 py-1.5 text-slate-300">
                ← Previous
              </span>
            )}
            <span className="px-2 text-slate-400">
              {page} / {pages}
            </span>
            {page < pages ? (
              <Link
                href={href({ page: page + 1 })}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-600 hover:border-teal-600"
              >
                Next →
              </Link>
            ) : (
              <span className="cursor-not-allowed rounded-lg border border-slate-100 px-3 py-1.5 text-slate-300">
                Next →
              </span>
            )}
          </div>
        </nav>
      ) : null}
    </div>
  );
}
