"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import type { ForecastResult } from "@/lib/forecast/engine";

type SortKey = "orderQty" | "forecast" | "mape" | "name";

function badge(confidence: ForecastResult["confidence"]): string {
  if (confidence === "High") return "bg-teal-50 text-teal-700 ring-1 ring-teal-200";
  if (confidence === "Medium") return "bg-amber-50 text-amber-700 ring-1 ring-amber-200";
  return "bg-rose-50 text-rose-700 ring-1 ring-rose-200";
}

/**
 * Search, sort and paging live in the URL, so the server reads one page of
 * cached forecasts instead of computing the whole catalogue on every visit.
 */
export default function ForecastTable({
  results,
  total,
  page,
  pages,
  search,
  sort,
  targetName,
  targetDate,
  windowDays,
}: {
  results: ForecastResult[];
  total: number;
  page: number;
  pages: number;
  search: string;
  sort: SortKey;
  targetName: string;
  targetDate: string;
  windowDays: number;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);

  const href = (next: Partial<{ page: number; q: string; sort: SortKey }>) => {
    const params = new URLSearchParams();
    const p = next.page ?? page;
    const q = next.q ?? search;
    const s = next.sort ?? sort;
    if (p > 1) params.set("page", String(p));
    if (q) params.set("q", q);
    if (s !== "orderQty") params.set("sort", s);
    const qs = params.toString();
    return qs ? `/forecast?${qs}` : "/forecast";
  };

  const thLink =
    "inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 hover:text-slate-800";
  const arrow = (key: SortKey) => (sort === key ? " ↓" : "");

  const first = total === 0 ? 0 : (page - 1) * 50 + 1;
  const last = Math.min(page * 50, total);

  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <form action="/forecast" method="get" className="flex w-full max-w-sm items-center gap-2">
          {sort !== "orderQty" ? <input type="hidden" name="sort" value={sort} /> : null}
          <input
            name="q"
            defaultValue={search}
            placeholder="Search product or code"
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-100"
          />
          {search ? (
            <Link href={href({ q: "", page: 1 })} className="text-xs font-medium text-slate-500 hover:text-slate-800">
              Clear
            </Link>
          ) : null}
        </form>
        <p className="text-xs text-slate-500">
          {total === 0
            ? "No products match"
            : `Showing ${first}–${last} of ${total.toLocaleString()} · ${windowDays}-day window before ${targetName} (${targetDate})`}
        </p>
      </div>

      <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200">
        <table className="w-full min-w-[1080px] text-left text-xs">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="px-3 py-2.5">
                <Link href={href({ sort: "name", page: 1 })} className={thLink}>
                  Product{arrow("name")}
                </Link>
              </th>
              <th className="px-3 py-2.5 text-right">Base/mo</th>
              <th
                className="px-3 py-2.5 text-right"
                title="Festival uplift, measured within-season when the season separates (v2), otherwise the combined v1 index"
              >
                Uplift
              </th>
              <th className="px-3 py-2.5 text-right">
                <Link href={href({ sort: "forecast", page: 1 })} className={thLink}>
                  P50{arrow("forecast")}
                </Link>
              </th>
              <th
                className="px-3 py-2.5 text-right"
                title="P90 — the zero-stockout quantity: P50 × (1 + spread)"
              >
                P90
              </th>
              <th className="px-3 py-2.5 text-right">Safety</th>
              <th className="px-3 py-2.5 text-right">Stock</th>
              <th className="px-3 py-2.5 text-right">Arriving</th>
              <th className="px-3 py-2.5 text-right">
                <Link href={href({ sort: "orderQty", page: 1 })} className={thLink}>
                  Order{arrow("orderQty")}
                </Link>
              </th>
              <th className="px-3 py-2.5 text-right">Invest</th>
              <th className="px-3 py-2.5 text-right">Conf.</th>
              <th className="px-3 py-2.5 text-right">
                <Link href={href({ sort: "mape", page: 1 })} className={thLink}>
                  MAPE{arrow("mape")}
                </Link>
              </th>
              <th className="px-3 py-2.5 text-right">Detail</th>
            </tr>
          </thead>
          <tbody>
            {results.map((r) => (
              <Fragment key={r.productId}>
                <tr className="border-t border-slate-100 hover:bg-slate-50/70">
                  <td className="px-3 py-2.5">
                    <p className="font-medium text-slate-800">{r.productName}</p>
                    {r.productCode ? (
                      <p className="text-[10px] text-slate-400">{r.productCode}</p>
                    ) : null}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {r.baseDemand > 0 ? r.baseDemand.toFixed(1) : "—"}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {r.baseDemand > 0 ? (
                      <>
                        {r.festivalIndex.toFixed(2)}×
                        {r.upliftEvidence === "pooled" ? (
                          <span className="ml-1 text-[10px] font-medium text-indigo-600">pooled</span>
                        ) : null}
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-teal-800">
                    {r.forecast.toLocaleString()}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-500">
                    {r.high.toLocaleString()}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {Math.round(r.safetyStock).toLocaleString()}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{r.currentStock.toLocaleString()}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{r.arrivingStock.toLocaleString()}</td>
                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-indigo-700">
                    {r.orderQty.toLocaleString()}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-500">
                    {r.investment === null ? "—" : r.investment.toLocaleString()}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${badge(r.confidence)}`}>
                      {r.confidence}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {r.mape !== null ? (
                      `${r.mape.toFixed(1)}%`
                    ) : r.mapePooled !== null ? (
                      // No window was both fully observed and predicted without
                      // pooled evidence, so this is an upper bound, not accuracy.
                      <span title="Borrowed pooled evidence or an imputed target — an upper bound on skill, not a measured accuracy.">
                        ≈{r.mapePooled.toFixed(1)}%*
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => setExpanded(expanded === r.productId ? null : r.productId)}
                      className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
                    >
                      {expanded === r.productId ? "Hide" : "Why?"}
                    </button>
                  </td>
                </tr>

                {expanded === r.productId && (
                  <tr className="border-t border-slate-100 bg-slate-50/60">
                    <td colSpan={13} className="px-4 py-4">
                      <div className="grid gap-5 lg:grid-cols-2">
                        <div>
                          <p className="text-xs font-semibold text-slate-800">How this number is built</p>
                          <ul className="mt-2 list-disc space-y-1 pl-4 text-xs leading-relaxed text-slate-600">
                            {r.explanation.map((line) => (
                              <li key={line}>{line}</li>
                            ))}
                          </ul>
                        </div>
                        <div>
                          <p className="text-xs font-semibold text-slate-800">Past festival windows</p>
                          {r.indexSamples.length === 0 ? (
                            <p className="mt-2 text-xs text-slate-500">
                              No past festival windows in the data.
                            </p>
                          ) : (
                            <ul className="mt-2 space-y-1.5 text-xs text-slate-600">
                              {r.indexSamples.map((sample) => (
                                <li
                                  key={sample.date}
                                  className="flex flex-wrap justify-between gap-2 rounded-lg bg-white px-2 py-1.5"
                                >
                                  <span>
                                    {sample.festival} {sample.date}
                                    {sample.pooled ? (
                                      <span className="ml-1 rounded bg-indigo-50 px-1 py-0.5 text-[10px] font-semibold text-indigo-700">
                                        pooled
                                      </span>
                                    ) : null}
                                    {sample.censoredMonths > 0 ? (
                                      <span className="ml-1 text-amber-700">
                                        · {sample.censoredMonths} censored
                                        {sample.imputedMonths > 0
                                          ? ` (${sample.imputedMonths} estimated)`
                                          : ""}
                                      </span>
                                    ) : null}
                                  </span>
                                  <span className="tabular-nums">
                                    {sample.ratio === null
                                      ? "no usable data"
                                      : `${sample.ratio.toFixed(2)}× uplift`}
                                    {sample.predicted !== null && sample.actual !== null
                                      ? ` · predicted ${Math.round(sample.predicted)} / actual ${sample.actual}`
                                      : ""}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

      {results.length === 0 && (
        <p className="mt-3 rounded-lg bg-slate-50 p-3 text-center text-xs text-slate-500">
          No products match “{search}”. Clear the search to see every product.
        </p>
      )}

      {pages > 1 ? (
        <nav
          aria-label="Forecast pages"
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
