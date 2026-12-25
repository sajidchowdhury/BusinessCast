"use client";

/**
 * The buy-sheet table (Phase 7): per-item P50/P90, stock cover, both
 * order quantities, the shutdown-aware sea/air order-by dates, risk and
 * data-quality badges, confidence and the "Why?" expansion — with search,
 * sorting (ABC-A first by default) and the .xlsx export that emits exactly
 * these numbers.
 */
import { Fragment, useMemo, useState } from "react";
import {
  plannerRisk,
  type PlannerPayload,
  type PlannerRow,
} from "@/lib/forecast/planner";
import { downloadBuySheet } from "@/lib/export/buy-sheet";

type SortKey =
  | "abc"
  | "name"
  | "p50"
  | "p90"
  | "cover"
  | "order"
  | "zso"
  | "confidence";

const ABC_RANK: Record<PlannerRow["abc"], number> = { A: 0, B: 1, C: 2 };

const CONFIDENCE_RANK: Record<PlannerRow["confidence"], number> = {
  High: 3,
  Medium: 2,
  Low: 1,
};

function confidenceBadge(confidence: PlannerRow["confidence"]): string {
  if (confidence === "High") return "bg-teal-50 text-teal-700 ring-1 ring-teal-200";
  if (confidence === "Medium") return "bg-amber-50 text-amber-700 ring-1 ring-amber-200";
  return "bg-rose-50 text-rose-700 ring-1 ring-rose-200";
}

function abcBadge(abc: PlannerRow["abc"]): string {
  if (abc === "A") return "bg-teal-50 text-teal-700 ring-1 ring-teal-200";
  if (abc === "B") return "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200";
  return "bg-slate-100 text-slate-600 ring-1 ring-slate-200";
}

export default function PlannerTable({
  payload,
  rows,
  stockAsOf,
  windowDays,
  businessName,
}: {
  payload: PlannerPayload;
  rows: PlannerRow[];
  stockAsOf: string | null;
  windowDays: number;
  businessName: string | null;
}) {
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("abc");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [expanded, setExpanded] = useState<string | null>(null);
  // 50 rows per page keeps the DOM small; the full list is still in memory
  // for search, sort and the Excel export.
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 50;

  const decorated = useMemo(
    () => rows.map((r) => ({ ...r, risk: plannerRisk(r) })),
    [rows],
  );

  const view = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? decorated.filter(
          (r) =>
            r.productName.toLowerCase().includes(q) ||
            (r.productCode ?? "").toLowerCase().includes(q),
        )
      : decorated;
    return [...filtered].sort((a, b) => {
      let cmp = 0;
      if (sortKey === "abc") {
        cmp = ABC_RANK[a.abc] - ABC_RANK[b.abc] || b.recommendedOrder - a.recommendedOrder;
      } else if (sortKey === "name") {
        cmp = a.productName.localeCompare(b.productName);
      } else if (sortKey === "cover") {
        cmp =
          a.currentStock + a.arrivingStock - (b.currentStock + b.arrivingStock);
      } else if (sortKey === "confidence") {
        cmp = CONFIDENCE_RANK[a.confidence] - CONFIDENCE_RANK[b.confidence];
      } else {
        const value = (r: (typeof decorated)[number]) =>
          sortKey === "order"
            ? r.recommendedOrder
            : sortKey === "zso"
              ? r.zeroStockoutOrder
              : r[sortKey];
        cmp = value(a) - value(b);
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [decorated, query, sortKey, sortDir]);

  const pages = Math.max(1, Math.ceil(view.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const shown = view.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      // Names read top-down; numbers read biggest-first.
      setSortDir(key === "name" || key === "abc" ? "asc" : "desc");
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
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(1);
          }}
          placeholder="Search product or code"
          className="w-full max-w-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-100"
        />
        <div className="flex items-center gap-3">
          <p className="text-xs text-slate-500">
            {view.length.toLocaleString()} of {rows.length.toLocaleString()} products · page{" "}
            {current} of {pages} · ABC-A first · stock counted{" "}
            {stockAsOf ?? "not yet"}
          </p>
          <button
            type="button"
            onClick={() =>
              downloadBuySheet(payload, decorated, {
                stockAsOf,
                windowDays,
                businessName,
              })
            }
            className="rounded-lg bg-teal-700 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-800"
          >
            Export buy sheet (.xlsx)
          </button>
        </div>
      </div>

      <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200">
        <table className="w-full min-w-[1180px] text-left text-xs">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="px-3 py-2.5">
                <button type="button" onClick={() => toggleSort("name")} className={thButton}>
                  Product{arrow("name")}
                </button>
              </th>
              <th className="px-3 py-2.5">
                <button type="button" onClick={() => toggleSort("abc")} className={thButton}>
                  ABC{arrow("abc")}
                </button>
              </th>
              <th className="px-3 py-2.5 text-right">
                <button type="button" onClick={() => toggleSort("p50")} className={thButton} title="P50 — the engine's median window demand">
                  P50{arrow("p50")}
                </button>
              </th>
              <th className="px-3 py-2.5 text-right">
                <button type="button" onClick={() => toggleSort("p90")} className={thButton} title="P90 — the zero-stockout quantity: P50 × (1 + spread)">
                  P90{arrow("p90")}
                </button>
              </th>
              <th className="px-3 py-2.5 text-right">
                <button type="button" onClick={() => toggleSort("cover")} className={thButton} title="Current stock + in-transit on open POs">
                  Stock+PO{arrow("cover")}
                </button>
              </th>
              <th className="px-3 py-2.5 text-right">
                <button type="button" onClick={() => toggleSort("order")} className={thButton} title="Recommended order on the P50 number">
                  Order{arrow("order")}
                </button>
              </th>
              <th className="px-3 py-2.5 text-right">
                <button type="button" onClick={() => toggleSort("zso")} className={thButton} title="Order that also covers P90">
                  Zero-st.{arrow("zso")}
                </button>
              </th>
              <th className="px-3 py-2.5 text-right" title="Sea order-by date — China-shutdown aware">
                By sea
              </th>
              <th className="px-3 py-2.5 text-right" title="Air order-by date — China-shutdown aware">
                By air
              </th>
              <th className="px-3 py-2.5 text-right">
                <button type="button" onClick={() => toggleSort("confidence")} className={thButton}>
                  Conf.{arrow("confidence")}
                </button>
              </th>
              <th className="px-3 py-2.5">Risk</th>
              <th className="px-3 py-2.5 text-right">Detail</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <Fragment key={r.productId}>
                <tr className="border-t border-slate-100 hover:bg-slate-50/70">
                  <td className="px-3 py-2.5">
                    <p className="font-medium text-slate-800">{r.productName}</p>
                    <p className="text-[10px] text-slate-400">
                      {r.productCode ?? "—"}
                      {r.undatedUnits > 0 ? (
                        <span className="ml-1 font-medium text-amber-700">
                          · {r.undatedUnits.toLocaleString()} undated PO
                        </span>
                      ) : null}
                    </p>
                  </td>
                  <td className="px-3 py-2.5">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${abcBadge(r.abc)}`}>
                      {r.abc}
                    </span>
                    {r.censoredShare > 0 ? (
                      <span
                        className="ml-1 text-[10px] text-amber-700"
                        title={`${r.censoredMonths} of ${r.monthsObserved} months were censored (stockout or zero stock) — demand estimated, never read as low`}
                      >
                        {r.censoredShare}% cens.
                      </span>
                    ) : null}
                    {r.qualityFlags > 0 ? (
                      <span
                        className="ml-1 text-[10px] text-rose-700"
                        title={`${r.qualityFlags} month(s) failed the opening/received/sold reconciliation`}
                      >
                        · recon {r.qualityFlags}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-teal-800">
                    {r.p50.toLocaleString()}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-500">
                    {r.p90.toLocaleString()}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {(r.currentStock + r.arrivingStock).toLocaleString()}
                  </td>
                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-indigo-700">
                    {r.recommendedOrder.toLocaleString()}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">
                    {r.zeroStockoutOrder.toLocaleString()}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {payload.timeline.chains.sea.orderDate}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {payload.timeline.chains.air.orderDate}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${confidenceBadge(r.confidence)}`}>
                      {r.confidence}
                    </span>
                    {r.upliftEvidence === "pooled" ? (
                      <span className="ml-1 text-[10px] font-medium text-indigo-600" title="Uplift borrowed from other products' windows of this festival">
                        pooled
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2.5">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        r.risk.stockoutRisk === "high"
                          ? "bg-rose-50 text-rose-700 ring-1 ring-rose-200"
                          : r.risk.stockoutRisk === "medium"
                            ? "bg-amber-50 text-amber-700 ring-1 ring-amber-200"
                            : r.risk.leftoverRisk
                              ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200"
                              : "bg-slate-50 text-slate-500 ring-1 ring-slate-200"
                      }`}
                    >
                      {r.risk.label}
                    </span>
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
                    <td colSpan={12} className="px-4 py-4">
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
                          <p className="text-xs font-semibold text-slate-800">This row on the sheet</p>
                          <ul className="mt-2 space-y-1.5 text-xs text-slate-600">
                            <li className="rounded-lg bg-white px-2 py-1.5">
                              Cover = current {r.currentStock.toLocaleString()} + in-transit{" "}
                              {r.arrivingStock.toLocaleString()} ={" "}
                              {(r.currentStock + r.arrivingStock).toLocaleString()} units.
                            </li>
                            <li className="rounded-lg bg-white px-2 py-1.5">
                              Order {r.recommendedOrder.toLocaleString()} = P50 + safety − cover ·
                              Zero-stockout order {r.zeroStockoutOrder.toLocaleString()} = P90 + safety − cover.
                            </li>
                            <li className="rounded-lg bg-white px-2 py-1.5">
                              Risk <strong>{r.risk.label}</strong>
                              {r.risk.stockoutRisk === "high"
                                ? " — the shelf cannot cover the median forecast."
                                : r.risk.stockoutRisk === "medium"
                                  ? " — the shelf covers P50 but not P90."
                                  : r.risk.leftoverRisk
                                    ? " — the shelf already covers P90; more stock is likely to strand."
                                    : " — the shelf covers the P90 range."}
                            </li>
                            {r.investment !== null ? (
                              <li className="rounded-lg bg-white px-2 py-1.5">
                                Investment {r.investment.toLocaleString()} = order × cost price.
                              </li>
                            ) : null}
                          </ul>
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

      {pages > 1 ? (
        <nav
          aria-label="Planner pages"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <p className="text-slate-500">
            Page {current} of {pages} · {view.length.toLocaleString()} products
          </p>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setPage(current - 1)}
              disabled={current <= 1}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-600 hover:border-teal-600 disabled:cursor-not-allowed disabled:text-slate-300"
            >
              ← Previous
            </button>
            <span className="px-2 text-slate-400">
              {current} / {pages}
            </span>
            <button
              type="button"
              onClick={() => setPage(current + 1)}
              disabled={current >= pages}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-600 hover:border-teal-600 disabled:cursor-not-allowed disabled:text-slate-300"
            >
              Next →
            </button>
          </div>
        </nav>
      ) : null}

      {view.length === 0 && (
        <p className="mt-3 rounded-lg bg-slate-50 p-3 text-center text-xs text-slate-500">
          No products match “{query}”.
        </p>
      )}
    </div>
  );
}
