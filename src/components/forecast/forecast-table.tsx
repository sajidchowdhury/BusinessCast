"use client";

import { Fragment, useMemo, useState } from "react";
import type { ForecastResult } from "@/lib/forecast/engine";

type SortKey = "name" | "forecast" | "orderQty" | "mape" | "confidence";

const CONFIDENCE_RANK: Record<ForecastResult["confidence"], number> = {
  High: 3,
  Medium: 2,
  Low: 1,
};

function badge(confidence: ForecastResult["confidence"]): string {
  if (confidence === "High") return "bg-teal-50 text-teal-700 ring-1 ring-teal-200";
  if (confidence === "Medium") return "bg-amber-50 text-amber-700 ring-1 ring-amber-200";
  return "bg-rose-50 text-rose-700 ring-1 ring-rose-200";
}

export default function ForecastTable({
  results,
  targetName,
  targetDate,
  windowDays,
}: {
  results: ForecastResult[];
  targetName: string;
  targetDate: string;
  windowDays: number;
}) {
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("orderQty");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [expanded, setExpanded] = useState<string | null>(null);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? results.filter(
          (r) =>
            r.productName.toLowerCase().includes(q) ||
            (r.productCode ?? "").toLowerCase().includes(q),
        )
      : results;
    return [...filtered].sort((a, b) => {
      let cmp = 0;
      if (sortKey === "name") cmp = a.productName.localeCompare(b.productName);
      else if (sortKey === "confidence") cmp = CONFIDENCE_RANK[a.confidence] - CONFIDENCE_RANK[b.confidence];
      else if (sortKey === "mape") cmp = (a.mape ?? a.mapePooled ?? 999) - (b.mape ?? b.mapePooled ?? 999);
      else cmp = a[sortKey] - b[sortKey];
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [results, query, sortKey, sortDir]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "name" ? "asc" : "desc");
    }
  }

  function arrow(key: SortKey) {
    if (sortKey !== key) return "";
    return sortDir === "asc" ? " ↑" : " ↓";
  }

  const thButton =
    "inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 hover:text-slate-800";

  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search product or code"
          className="w-full max-w-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-100"
        />
        <p className="text-xs text-slate-500">
          {rows.length} of {results.length} products · {windowDays}-day window before{" "}
          {targetName} ({targetDate})
        </p>
      </div>

      <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200">
        <table className="w-full min-w-[1080px] text-left text-xs">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="px-3 py-2.5">
                <button type="button" onClick={() => toggleSort("name")} className={thButton}>
                  Product{arrow("name")}
                </button>
              </th>
              <th className="px-3 py-2.5 text-right">Base/mo</th>
              <th className="px-3 py-2.5 text-right" title="Festival uplift, measured within-season when the season separates (v2), otherwise the combined v1 index">Uplift</th>
              <th className="px-3 py-2.5 text-right">
                <button type="button" onClick={() => toggleSort("forecast")} className={thButton}>
                  P50{arrow("forecast")}
                </button>
              </th>
              <th className="px-3 py-2.5 text-right" title="P90 — the zero-stockout quantity: P50 × (1 + spread), spread floored at 25%">P90</th>
              <th className="px-3 py-2.5 text-right">Safety</th>
              <th className="px-3 py-2.5 text-right">Stock</th>
              <th className="px-3 py-2.5 text-right">Arriving</th>
              <th className="px-3 py-2.5 text-right">
                <button type="button" onClick={() => toggleSort("orderQty")} className={thButton}>
                  Order{arrow("orderQty")}
                </button>
              </th>
              <th className="px-3 py-2.5 text-right">Invest</th>
              <th className="px-3 py-2.5 text-right">
                <button type="button" onClick={() => toggleSort("confidence")} className={thButton}>
                  Conf.{arrow("confidence")}
                </button>
              </th>
              <th className="px-3 py-2.5 text-right">
                <button type="button" onClick={() => toggleSort("mape")} className={thButton}>
                  MAPE{arrow("mape")}
                </button>
              </th>
              <th className="px-3 py-2.5 text-right">Detail</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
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
                                <li key={sample.date} className="flex flex-wrap justify-between gap-2 rounded-lg bg-white px-2 py-1.5">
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

      {rows.length === 0 && (
        <p className="mt-3 rounded-lg bg-slate-50 p-3 text-center text-xs text-slate-500">
          No products match “{query}”. Import sales data or clear the search.
        </p>
      )}
    </div>
  );
}
