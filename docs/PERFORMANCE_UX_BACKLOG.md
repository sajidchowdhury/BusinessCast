# Performance & UX backlog

Date: 2026-12-25 · Status: all five items done
Owner-facing tracker for the "the app is slow and some things are missing" round
of work. Each item has the diagnosis (with the evidence that produced it), the
fix, the files it touches, and an effort estimate. Tick things off here rather
than in `PROGRESS.md`, which tracks the forecasting work.

**How to check a page's load time:** browser DevTools → Network tab → reload.
Count the requests and look at the longest. Every Supabase call in this app is
a separate round trip, so "about 30 requests" is the same thing as "about 3
seconds".

---

## 1. Dashboard takes too long to load — DONE

**Diagnosis.** The dashboard summed the whole database on every request to
render four numbers:

- `sumColumn(supabase, "sales_rows")` paged through every sales row in 1,000-row
  chunks — about 12 round trips for 496 products × 24 months.
- `splitOrderList(supabase)` did the same for every order row, twice over
  (once for procurement, once for stock).
- Three extra `count` queries for products, order rows and imports.

Roughly 30 sequential round trips before the page could render, to produce
numbers that were stale the moment anyone imported a file.

**Fix.** The dashboard is now an import hub and nothing else: one query for the
last 50 imports, then the import wizard and the history list. The four cards
(Units sold, Planned procurement, Stock on hand, Products) are gone, together
with every query behind them.

**Files.** `src/app/(app)/dashboard/page.tsx` (rewritten, 235 → 75 lines).

**Result.** ~30 round trips → 1. Nothing else on the page changed.

**Where the numbers went.** Nowhere, on purpose. Units sold and product counts
belong on Products; the forecast totals belong on Forecast. A dashboard that
recomputes the whole database to show a number nobody acts on is a cost, not a
feature.

---

## 2. Products, Forecast and Planner take too long to load — PRODUCTS DONE

**Diagnosis.** All three pages call `fetchAllRows()`, which pages an entire
table into memory before rendering anything:

| Page | What it loads | Then |
|---|---|---|
| Products | every product + every sales row | classifies every month, renders every row |
| Forecast | every product + every sales row + every order row + stock snapshots | computes a full forecast **per product** on every request |
| Planner | the same, plus purchase orders | builds the buy sheet for every product |

At 496 products × 24 months that is ~12k sales rows per page load, and the
Forecast page additionally runs 496 forecasts (each imputing censored months,
building a season index and scoring past windows) before it can answer. It gets
worse with every month of history — the opposite of what should happen.

**Products — done.** The page now makes **two** queries instead of paging the
whole sales table: one for the catalogue with its unit totals (products is
only hundreds of rows), one for the sales rows behind the visible page. Page
size is 50. Search, sort and the page number live in the URL, so they are
shareable and the server always knows which 50 products to fetch stats for.
ABC is still computed over the whole catalogue, in unit order, so a product's
class does not change as you page.

Requires **migration `0010_product_units.sql`**, which adds
`products.units_sold` and keeps it current with a trigger. Until it is run the
screen shows the usual "one more setup step" notice. The trigger recomputes one
product per affected row (a sum over ~24 rows), so a full 12k-row import takes
a few seconds longer — the trade for a Products screen that opens instantly.

**Forecast — done.** It computed a forecast for all 496 products on every
request (~5-6s of maths on top of the 12k-row fetch). The results are now
stored in `forecast_cache` per (owner, festival, product) and read 50 at a
time. The cache is rebuilt only when the newest sales import or the
settings/calendar key changes, so the page opens instantly after the first
visit following an import. Requires **migration `0011_forecast_cache.sql`**;
without it the page still works, it just recomputes every time and says so.

**Planner — done.** It needed the same forecasts *plus* a leave-one-festival-out
backtest that cost about three times the live forecast, so both are cached:
`forecast_cache` (shared with the Forecast screen, now carrying the buy-sheet
facts per product) and `backtest_cache` for the report. The sheet is built from
the cache in one read; the buy sheet itself is paged 50 rows at a time in the
browser. Requires **migration `0012_planner_cache.sql`**; without it the page
recomputes and still works.

1. **Paginate the query, not the render.** Replace `fetchAllRows` with
   `.range(from, from + 49)` plus a `count: "exact", head: true` request, and
   pass `?page=` through the URL. First paint should show 50 rows.
2. **Search server-side.** `ilike` on name/code, so typing does not re-fetch
   everything.
3. **Forecast on demand.** Compute the forecast for the visible page only.
   The per-product maths is cheap; doing it 496 times per request is not.
4. **Cache the result.** A `forecast_results` table keyed by
   `(product_id, festival, import_id)` — invalidated whenever an import lands —
   turns the Forecast page into a read. This is also the audit trail the
   original spec asked for.
5. **Planner** follows the same shape once Forecast is done.

**Effort.** Products took one session. Forecast and Planner are 1–2 more:
they need the same treatment plus, for Forecast, either per-page computation or
a `forecast_results` cache table keyed by `(product_id, festival, import_id)`.
Doing the maths for 496 products on every request is the remaining cost there.

**Acceptance.** Each page under 1.5 s with 500 products and 24 months; the
first 50 rows visible without waiting for the rest; search returns in under
300 ms.

**Do not** add a loading spinner to hide this. A spinner makes a slow page feel
slower; the query is the problem.

---

## 3. Calendar: no way to create or delete a festival — DONE

**Diagnosis.** The editor could edit a date and revert an override, but there
was no way to add a festival the built-in calendar does not have (a new year, a
regional event) and no way to remove a row you had added.

**Fix.**

- **Add event** — region (Bangladesh / China), kind, display name, start, end,
  pre-days, note, and three flags (affects demand, affects supply, factories
  closed). Inserts an owner row; the resolver shows owner rows next to the
  seed, and an owner row in an existing `(region, kind, year)` bucket overrides
  the built-in date exactly like an in-place edit.
- **Delete vs revert** — an owner row that shadows a built-in row offers
  "Revert to built-in"; one you created yourself offers "Delete", because there
  is nothing to fall back to. The server computes which is which from
  `DEFAULT_CALENDAR_EVENTS`.

**Files.** `src/app/(app)/calendar/calendar-editor.tsx`,
`src/app/(app)/calendar/page.tsx`.

**Known limit.** A new kind is stored and displayed but is **not** scored on the
Forecast screen — only `eid_fitr`, `eid_azha` and `durga_puja` are
(`DEMAND_FESTIVAL_KINDS` in `src/lib/calendar-defaults.ts`). Making a new kind
forecastable needs that constant plus the forecast selector changed; it is
listed as item 5 below.

---

## 4. Purchase orders: Excel import and a demo template — PLANNED

**Diagnosis.** Purchase orders can only be typed one row at a time. There is a
"Fill from sheet" button that reads a pasted sheet, but no file import and no
template telling the owner what the columns mean.

**Fix.**

1. Add a **Purchases** sheet to the import template with the columns the parser
   already understands: Ref, Product Code, Order Date, Qty, Mode (sea/air),
   Ship Date, ETA, Received Date, Status, Note.
2. Add a **purchase-orders import** to the dashboard wizard as a fourth kind
   alongside sales, orders and stock — same preview, same per-row reasons, same
   undo.
3. Ship a **demo template** `public/templates/BusinessCast_Purchase_Orders_Template.xlsx`
   with three filled example rows (one ordered, one shipped, one received) so
   the format is obvious without reading code.
4. Move the **Purchase orders** card off Settings and onto the Dashboard, next
   to the other imports, where someone looking for "how do I get my POs in"
   will actually find it.

**Effort.** 1–2 sessions. The parser (`src/lib/import/purchase-parser.ts`)
already exists; this is mostly plumbing and a template file.

---

## 5. "Current stock (opening stock now)" on Settings — DONE

**Diagnosis.** A card pointing at the Planner, duplicating something the Excel
import already handles through the Closing Stock / Stock on Hand columns.

**Fix.** Removed, along with its link. Stock comes from the import.

**Files.** `src/app/(app)/settings/page.tsx`.

---

## Order of work

| # | Item | State | Effort |
|---|---|---|---|
| 1 | Dashboard load time | **Done** | — |
| 5 | Current-stock card | **Done** | — |
| 3 | Calendar create / delete | **Done** | — |
| 2 | Products pagination + search | **Done** | — |
| 2 | Forecast pagination + caching | **Done** | — |
| 2 | Planner cache + pagination | **Done** | — |
| 4 | Purchase-order Excel import + template | Then | 1–2 sessions |
| 3 | Make a new calendar kind forecastable | Backlog | 1 session |

## What not to do

- **Do not cache the dashboard totals** — they were removed because they cost
  more than they were worth, not because caching was hard.
- **Do not paginate by rendering everything and hiding rows with CSS.** The
  database query has to return fewer rows.
- **Do not add a "load more" spinner on top of the full fetch** and call it
  lazy loading.
