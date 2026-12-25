# PROGRESS

## Status snapshot — 2026-12-25, after the accuracy review

**The software is done and the forecast is now honest; the data is still the
bottleneck.** 229 tests green, `tsc --noEmit` clean, migrations 0001–0009
present.

### What changed today

Commit `04a1083` on `main` makes the accuracy claims honest:

- **D-3** — a window whose demand was partly imputed is no longer scored
  against that imputation. Only fully observed windows count.
- **D-4** — the pooled festival ratio used to include the window it was
  predicting. `mape` is now strictly out-of-sample; the wider figure is exposed
  as `mapePooled` and labelled an upper bound on skill. Confidence cannot reach
  High on pooled evidence alone.
- **D-5** — the P90 band took the variance of one or two ratios (zero with one
  window) and collapsed to a 25% floor. It now takes the widest of the floor,
  the backtest error, the uplift variance and the 90th percentile of realised
  error, on both paths. Measured coverage 63–79% → 68–86%.
- **D-9/D-10** — `unit` and `category` are written on both import paths. They
  were parsed and the columns existed (migration 0006), but neither save path
  stored them.

**Effect on the screen:** with 24 months of history no product has a single
out-of-sample window, so `mape` is null for all 240 simulated products. The
Forecast page now says "not measured yet" instead of quoting 10.3% where the
realised error was 32.0%. Forecast values are unchanged — only what the app
claims about them.

### What was tried and rejected, with numbers

| Change | Measured result | Verdict |
|---|---|---|
| Season index from de-festivalised months (audit D-1) | WAPE 18.4% → 22.2%; 21.4% → 29.4% with 30% stockouts | Reverted — the uplift rests on 1–2 windows, too noisy to divide out |
| Learned trend on both paths (audit D-7) | WAPE 18.1% → 22.7% | Reverted — a Theil–Sen slope from two annual medians is pure noise |
| Per-event windows from `pre_days` (audit D-2) | Bias −2.9% → −10.4%; forecast level shifts ~30% | Deferred — a product decision about the Eid window, not a bug fix |

The correction that matters: **audit D-1 is a data problem, not an estimator
problem.** Monthly seasonality for festival months cannot be identified from
24 months of history. More years is the fix.

### Also done today: performance and UX round

`docs/PERFORMANCE_UX_BACKLOG.md` tracks it. Done: the dashboard no longer sums
the whole database (one query instead of ~30), Products pages 50 at a time and
fetches sales rows only for the visible page (needs migration 0010), the
calendar can create and delete events, the redundant current-stock card is off
Settings, and Forecast and Planner serve 50 rows from caches that rebuild only
after an import or a settings change (migrations 0011 and 0012), and purchase
orders import from Excel with a shipped demo template (migration 0013). The
performance and UX backlog is complete.

### Highest-value data to add next (with the measured effect)

1. **Current stock now** — every order quantity currently assumes zero on hand.
2. **Monthly closing stock, A-items** — switches censoring detection on; this is
   what makes the model beat last year's window.
3. **A third year of sales** — WAPE 18.4% → 15.3%, and High confidence becomes
   reachable.
4. **Real purchase orders** — five rows unlock in-transit and lead-time learning.
5. **Product category on every product** — enables pooling for the tail.

---

## Status snapshot — 2026-12-25, before the accuracy review

**Where we are: the software is done; the data is not.** All 8 phases of the
festival roadmap (`docs/FORECAST_ROADMAP.md`) are code complete. Verified
today in this working copy: **221 tests green** (8 real-file sanity tests
skipped — they need the real files in `data/`), `tsc --noEmit` clean, all
migrations 0001–0009 present in `supabase/migrations/`.

### Completion board

| Track | Status | What remains |
|---|---|---|
| Code (roadmap phases 1–8) | **8 / 8 complete** | nothing queued |
| Test & type health | **221 green, typecheck clean** (re-verified 2026-12-25) | keep green on every change |
| Schema in Supabase | migrations 0001–0009 written; 0006–0009 **must be run in the Supabase SQL editor** — the repo cannot see whether you already did | run any of 0006/0007/0008/0009 not yet applied (all idempotent) |
| Real data loaded | **sales + China order list only** (see reliability below); stock columns, POs, current stock, lead times have no real data yet | owner checklist §8 of the roadmap |
| Outputs usable today | Planner, buy sheet, export, timeline all run — but on sales-only evidence: wide P50–P90 ranges, pooled badges, calendar defaults | feed the inputs below |

**Time-critical note:** Eid-ul-Fitr 2027's order-by dates (sea 2026-12-14,
air 2026-12-13) are **already in the past** — the timeline page will show
them Late. The first festival with an actionable window is **Eid-ul-Azha
2027: sea order-by ≈ 17 Feb 2027, air later** — eight weeks out. Current
stock + sea/air lead times should be in Settings before then.

### How reliable is the data, honestly

Graded from the two real files (totalsalemonthwise.xls, Updated Yearly Order
List — with CP.xlsx) and the schema. Percentages computed from the real
sales file; totals cross-checked against the parser's own numbers
(1,359,613 units).

| Input | State | Reliability | Effect on forecasts |
|---|---|---|---|
| Monthly sales (24 months, 2025-01…2026-12, 496 products, 1,359,613 units) | **loaded / verified** | **Good for the top, thin beyond**: 478 products sell at all; median product sells in only ~7 of 24 months; just 134 (28%) have ≥ 12 active months, 42 (9%) ≥ 18. 68% of product-month cells are zero. | Base demand is solid for ABC-A (77 items ≈ 80% of units; top-20 ≈ 56%); long-tail products lean on pooled evidence and stay Low/Medium confidence by design. |
| Stock per month (opening / received / closing) | **schema ready, zero real rows** | Missing | Stockout censoring currently catches only explicit flags and zero months; imputation runs but has little to key on. |
| Current stock "now" (stock_snapshots) | **schema ready, not entered** | Missing | Order quantities fall back to the legacy snapshot or zero — every recommendation degrades until this is filled. **Cheapest big win.** |
| Purchase orders (dates, mode, ETA, received) | **schema ready, table empty**; the China list's "Actual" column is 0 across all 108 products | Missing | In-transit is empty and lead-time learning never starts — order-by dates use Settings guesses (sea 35 / air 7). |
| Festival calendar BD + CN | **seeded 2025–2028** with real announced dates where they exist | Good; 2027–2028 Islamic and China dates are `expected` estimates | Order-by dates shift automatically when you correct a date after moon sighting. |
| Sea/air/customs lead times | **defaults only** (sea 35 / air 7 / customs 7) | Unverified guesses | The Eid-2027 deadlines are only as good as these numbers. |

**Bottom line:** today's output is a *directionally right, honestly wide*
plan for the ~77 A-items and a pooled guess for the rest. The engine never
hides this (P50/P90, pooled badges, confidence caps, backtest verdict that
names where last-year-copy wins) — but the ranges stay wide until the four
missing inputs above exist.

### Highest-value data to add next (ranked by accuracy gained per hour spent)

1. **Current stock now** — Planner quick-entry, one pass over the warehouse,
   with the as-of date. Fixes every order quantity immediately.
2. **Closing stock per month, A-items only, going forward** + tick known
   past stockout months (the Stockouts sheet). Closing = 0 is what turns
   censoring detection on; 77 products is a realistic monthly habit.
3. **Start recording real POs** (order date, qty, sea/air, ETA) — five
   orders unlock in-transit; received dates unlock lead-time learning.
4. **Confirm real lead times** in Settings (sea / air / customs) — one
   conversation with your forwarder.
5. **Any pre-2025 sales history** — each extra year adds one festival
   window per kind; today every uplift factor rests on 1–2 observations.
   This is the single biggest statistical lever.
6. Confirm 2027 dates after moon sighting / the China State Council
   announcement (Calendar screen, two minutes each).
7. Optional: product categories — lets sparse products borrow category
   evidence (backlog item, not built).

### Excel import — simplified (template v3, built 2026-12-25)

**Done.** The input burden is cut to the data the forecast actually consumes;
all safety rails (preview, per-row reasons, duplicate handling, idempotent
re-import, history/undo) stay. The Sales sheet's monthly habit is now 4
optional-beyond-3 columns — Code, Month, Units Sold, Closing Stock (0 =
stockout censoring trigger), Out of Stock? — with Opening/Received/
Adjustments kept as optional full-stock columns, and Product Name resolved
from the Products sheet instead of retyped every row. Closing-only rows are
never flagged as discrepancies. Details in the work log below.

---

## Work log (oldest at the bottom)

- Template v3 — simplified Excel input, nothing the forecast needs removed.
  The Sales sheet drops Product Name (resolved from the Products sheet by
  code) and puts the monthly habit first: Product Code, Month, Units Sold,
  Closing Stock, Out of Stock? — with Opening / Received / Adjustments kept
  as optional full-stock columns (F-H) for owners who keep complete records.
  Current Stock drops Product Name too (parseCurrentStockSheet gains an
  optional catalogue param that resolves names from Products). Parser
  refinement: reconciliation runs only when Opening or Received is filled —
  a closing-only row stores the month-end stock for stockout censoring but
  is never flagged (previously every lite row read as a false discrepancy:
  expected closing = 0 + 0 − qty). README and Example sheets rewritten
  around the monthly habit; the wizard's template detection is unchanged
  (isTemplateWorkbook still keys on the Sales + Orders headers). 225 tests
  green (4 new: lite layout, name resolution, closing-only never flagged,
  mixed sheet still reconciles), typecheck + production build clean. No
  migration, no new dependency. Owner to do: download the new template and
  use it from the next month; old v2 files still import unchanged.
- Phase 8 (festival roadmap) code complete: data-layer integration
  verification — the first tests for the wiring under the screens. All seven
  phases tested their pure modules, but the Planner screen carried ~310 lines
  of untestable data assembly inside the RSC, and the pagination loop every
  screen depends on had no test. Three additions. (1) A test-only stub
  Supabase client (src/lib/supabase/stub-client.ts): the exact PostgREST
  slice the read paths call — head-count, ordered+paged selects, plain
  selects, maybeSingle — over in-memory tables, with per-table error
  injection that distinguishes a missing table (42P01) from a missing column
  (42703) and a query log the tests assert on. (2) The Planner loader moved
  verbatim out of the page into src/lib/forecast/planner-page-data.ts:
  loadPlannerPage(client, { festivalParam, today }) returns a discriminated
  outcome (settings-error / data-error / no-target / ready) and the page is
  now a thin renderer — moved, not rewritten, zero behaviour change.
  (3) Tests: fetchAllRows' 1,000-row page loop (1,250 rows → exactly two
  pages at the right ranges, empty table issues no data query, null-count
  guard, both error paths), settingsFromRow's full mapping including the
  documented null-numeric edge, and 14 loader integration tests that build
  the §6 definition-of-done flow from DB-shaped rows: the Eid-ul-Fitr 2027
  worked example end-to-end (sea order-by 2026-12-14 unshifted; air
  2026-12-13 pulled 29 days by the CNY closure, warning carried into the
  payload notices), snapshot → order-actual → zero stock fallbacks, PO
  in-transit with ETA filtering plus the will_receive fallback, ABC ranking
  by the exact 80/95% rule, censor counting, missing 0006/0007/0008
  fallbacks (the built-in calendar still shifts air 29 days), every setup
  hint (0005/0006/0004/0002–0004), unknown errors verbatim, the eid_azha
  selector with the sea chain clipping the CNY tail (shift 3, air
  unshifted), no-target past the last festival, and an empty product list.
  221 tests green (was 194), typecheck + build clean, production boot
  smoke-tested. No migration, no engine change, no new dependency. Owner to
  do: nothing — this phase only makes the existing screens provably wired.
- Phase 7 (festival roadmap) code complete — ALL 7 PHASES DONE: the Festival
  Planner screen plus the honest-accuracy report behind it. New pure module
  src/lib/forecast/backtest.ts runs leave-one-festival-out across every past
  window of the target kind: each window is predicted from months strictly
  before it (histories truncated; pooled festival ratios REBUILT per cutoff so
  a window never borrows a later one), by three models — engine v2, seasonal
  naive (the previous occurrence's window actual), 3-month moving average ×
  window months — scored with MAE / WAPE / MAPE, every percentage floored at
  max(actual, 1); censored months count at their imputed demand and a window
  only scores when every month it touches has a value. The report names every
  product where last-year-copy beats the engine on MAE and the Planner says so
  in plain words (the honest-verdict test asserts the exact case). The Planner
  page joins the Phase 6 payload (buildPlannerPayload, now carrying the
  engine's explanation lines) with the ABC rank from total units sold
  (A = top 80%, same rule as Products; rows pre-sorted ABC-A first, biggest
  order first), per-product censor-share and reconciliation-flag chips, and
  pure plannerRisk(): stockout risk when cover < P50, "Short of P90" between
  P50 and P90, leftover risk once cover reaches P90 (P50 = 0 rows stay calm).
  The buy-sheet table has search, sorting and the Why? expansion; Export
  writes the sheet with the bundled SheetJS — src/lib/export/buy-sheet.ts is
  one pure AOA builder consumed by both the screen and the .xlsx, and its
  TOTAL row equals payload.totals (asserted by test, so screen and export
  cannot drift). The stock as-of date shows on the sheet and in the export;
  Current-stock quick entry moved from Settings into the Planner (Settings
  keeps a pointer card). 194 tests green (18 new: 9 backtest — metrics with
  the floor, flat-history three-way tie, naive-beats-engine verdict, pooled
  evidence for a young product with 2 contributors, leave-one-window-out
  isolation, incomplete-window exclusion — 3 export, and 6 planner: 5 risk-chip
  boundary cases plus the explanation carry), typecheck + build clean. No
  migration: everything is read-time. Owner to do: open Planner, pick
  Eid-ul-Fitr 2027, read the buy sheet, export it, and read the backtest
  verdict.
- Phase 6 (festival roadmap) code complete: sea/air order decision &
  China-shutdown-aware timeline. src/lib/timeline.ts is now a dual-mode
  buildTimeline(): a sea chain and an air chain per festival, both working
  backwards from need_by (festival − stock_ready_days) through customs and
  the mode's shipping days, and both fed the China shutdown calendar
  (shutdownWindows from calendar_events). A closure that overlaps a chain's
  PRODUCTION window pulls that chain's order-by earlier by every closure
  day inside [order_by, need_by] (one literal §4 step 6 shift) and raises a
  named warning; a closure that only overlaps shipping/customs does not
  shift — the Eid-ul-Fitr 2027 sea chain finishes production Jan 13, before
  the CNY closure starts, so sea stays Dec 14 while air is pulled from
  Jan 11 to Dec 13 (29 days) with the collision warning. The timeline page
  shows up to 6 upcoming festivals, each with both order-by dates, an
  On time / Urgent / Late badge per mode, an "N days earlier — factory
  closure" chip, the full warning sentence, and expandable step chains per
  mode; the "closures not applied yet" footnote is gone. New pure
  src/lib/forecast/planner.ts joins Phase 5 orders + Phase 2 in-transit +
  Phase 6 order-by dates into one PlannerPayload for the Phase 7 screen:
  per item P50/P90, current + arriving + undated PO units, recommended
  order (engine) and zero-stockout order max(0, P90 + safety − current −
  arriving, ceiled like the engine), totals, and notices that carry the
  collision warnings and the undated-PO callout; POs remain never-demand.
  Settings screen drops the legacy single shipping-days field (the DB
  column stays, marked LEGACY in migration 0009) and shows sea/air with
  plain-English hints. Migration 0009_settings_lead_times.sql: idempotent
  guard re-adding sea_shipping_days/air_shipping_days (0008 added them as
  the PO-report baseline) plus column comments; no table changes, no RLS
  changes beyond the re-stated grants. 176 tests green (18 new: 11 timeline
  — dual chain math, CNY 2027 §4 reproduction, Azha sea-clip case, distinct
  -day counting across overlapping closures, shipping-only closure ignored —
  and 7 planner), typecheck + build clean. Owner to do: run 0009 in
  Supabase, set real sea/air days in Settings.
- Phase 5 (festival roadmap) code complete: festival forecast engine v2 —
  season × festival separation with honest ranges. New pure module
  src/lib/forecast/season.ts: a month-of-year season index learned from clean
  months only (censored months and festival-window months never inform it),
  shrunk toward 1 by evidence (weight n/(n+2)), plus a damped Theil–Sen trend
  on annual clean medians (×0.8 damping, clamped −30%/+50%). The engine now
  measures the festival uplift WITHIN season (audit D-3 closed): each past
  window's demand is compared against season-expected demand (base × Σ season
  index over the window's usable months), so a festival moving between
  seasons transfers only the festival effect — asserted by a synthetic 3-year
  test where Eid moves Feb→Jul and both windows yield exactly 3.0× while the
  seasonal profile differs (the July forecast is 607 vs 900 had Eid stayed in
  February). When the evidence cannot support separation (fewer than 2 clean
  months per window month type, or fewer than 2 own windows with no pooled
  evidence) the engine falls back to the v1 combined index and says so —
  every pre-existing numeric expectation still passes unchanged. Products
  with fewer than 2 usable own windows borrow the pooled festival-kind ratio
  (buildPooledFestivalRatios, median across products' windows, trusted with
  ≥ 2 contributing products), flagged `pooled` in the "Why?" and on the
  backtest sample — the pooled first window now scores, so High confidence is
  reachable with 2 windows (audit D-7). Output gains P50/P90: P90 = P50 ×
  (1 + spread) with spread = max(25% floor, observed uplift variance) — the
  zero-stockout quantity. The learned trend wins over the manual growth
  setting only when it has 2+ clean years (§4 step 3 gate). Forecast table
  shows P50 and P90 columns and a pooled badge; the "Why?" names base,
  season, uplift (own or pooled), trend and evidence counts. Confidence rules
  unchanged. Output stays festival-window only (no monthly grid). No
  migration needed — everything is computed at read time. 162 tests green
  (20 new: moving festival, shrinkage, pooled flags, spread, trend gate,
  pooled builder), typecheck + build clean.
- Phase 4 (festival roadmap) code complete: stockout detection & demand
  imputation. New pure module src/lib/forecast/imputation.ts classifies every
  product-month as clean / censored / likely-partial — censored = manual
  stockout flag, closing_stock = 0, legacy stock_on_hand = 0, or a
  continuity-filled 'missing' month; likely-partial = closing stock below ~1
  day of typical sales with no receipts that month (flagged, sales kept as
  observed). Censored demand is estimated from similar clean months: the
  product's own month-type median when it has ≥ 2, else the overall clean
  level × a pooled month-type ratio across all products (trusted with ≥ 2
  contributors), else the single same-type month, else the overall median,
  else nothing (excluded and reported). Everything is computed at read time —
  no sales row is ever modified (asserted by test). The engine's base and
  festival windows now read the imputed series instead of skipping censored
  months (audit B7 closed): a stockout month no longer drags the base down
  and a festival window containing one can score in the backtest. Backtest
  integrity: window-month imputations use a cutoff of the month before the
  window starts, so a window never helps estimate itself; the default pool is
  months ≤ t plus same-month-type history. Products page gains a per-product
  censoring column ("3 of 24 (12%)") and an all-products summary; the
  forecast "Why?" reports the share and per-month estimates ("2025-06: 140").
  142 tests green (28 new: classification rules, estimator preference chain,
  pooled ratios, no-lookahead, stability, immutability, engine integration),
  typecheck + build clean. No migration needed — imputed demand is derived,
  never stored.
- Phase 3 (festival roadmap) code complete: migration 0007 creates
  calendar_events — global seed rows (owner_id null, 80 rows for 2025–2028)
  plus owner overrides, region 'BD' demand events / 'CN' supply events, with
  pre_days, shutdown flag, source chip (fixed / announced / expected /
  estimated / planning) and owner-only RLS that still lets every signed-in
  user read the global rows. Seeded from real announcements: Ramadan 2026
  starts Feb 19 with Eid Mar 21 (BD), CNY 2027 Feb 6 with shutdown window
  Jan 25 – Feb 22, Golden Weeks Oct 1–7 — the Eid-2027 sea order deadline
  Phase 6 needs. Override rule: an owner row replaces the global rows of the
  same (region, kind, year of start_date), because moving a date after moon
  sighting IS the edit. festivals.ts is DB-backed (loadCalendarEvents never
  throws; demandFestivals reproduces the exact pre-Phase-3 list when the
  table is missing, so the forecast engine's behaviour is unchanged) and
  every Eid-ul-Fitr pre_days is the exact distance back to that year's
  Ramadan start, so the window starts at Ramadan start, not a fixed N days.
  New Calendar screen: two-region view, year switcher 2025–2028, inline
  date/pre-days/note editing saved as owner rows, "Revert to built-in",
  moon-sighting hints; layout countdown and forecast selector chips read the
  same resolved calendar. 114 tests green (20 new: resolver, Eid month shift
  2025→2028, shutdown windows, fallback equivalence, and a consistency test
  that keeps the TS seed mirror in step with the SQL seed), typecheck + build
  clean. Owner to do: run 0007 in Supabase, then confirm the 'expected'
  dates on the calendar screen after moon sighting / the State Council
  announcement.
- Phase 2 (festival roadmap) code complete: migration 0008 creates
  purchase_orders (ref, product, order date, qty, sea/air mode, ship date,
  ETA, received date, status; one PO per ref per owner, blank refs are
  quick entries) with owner-only RLS + grants, and adds sea_shipping_days /
  air_shipping_days (35 / 7 defaults) to business_settings. New pure module
  src/lib/forecast/in-transit.ts: arrivingBefore() = open POs
  (ordered/shipped) with ETA ≤ date per product — the ONLY arriving-stock
  source when a product has POs (will_receive fallback stays for legacy
  data; order_rows.projected is never used); openWithoutEta() reports
  ordered-but-undated units on the forecast page; leadTimeReport() averages
  the last 5 completed orders per mode vs the Settings days and only
  reports, never overwrites. Purchases sheet added to the template (parser
  accepts ISO / DD/MM/YYYY / Excel serial dates; duplicate-ref warning);
  Settings gains a Purchase orders card (add / edit / delete rows, fill
  from sheet, changed-row highlight) and the lead-time report block.
  Dashboard honesty fix (audit D-8): the old "Order-list units" card that
  added projected + ordered + will_receive + actual together is split into
  "Planned procurement (projected + order)" and "Stock on hand" (latest
  Actual Stock per product) — the China projection no longer sits next to
  sales. 102 tests green (26 new: parser, arrivingBefore, lead-time),
  typecheck + build clean. Owner to do: run 0008 in Supabase, add five
  real orders on Settings → Purchase orders.
- Phase 1 (festival roadmap) code complete: migration 0006 adds
  opening_stock / stock_received / closing_stock / other_adjustments /
  data_quality to sales_rows, unit to products, and the stock_snapshots
  table ("opening stock now", owner-only RLS). New pure module
  src/lib/import/continuity.ts: per-row reconciliation
  (closing = opening + received - sold + adjustments, flagged never
  corrected) and the month-continuity validator (template path fills
  skipped months inside a product's span as qty 0 'missing'; legacy files
  must acknowledge gaps). Template v2: Sales sheet gains Opening /
  Received / Closing / Adjustments; new Current Stock sheet; Settings has
  a Current Stock card (editable table + fill-from-sheet). Forecast reads
  stock_snapshots with fallback to the old order-file actual snapshot;
  isCensored treats 'missing' months as censored. 76 tests green
  (19 new), typecheck + build clean. Owner to do: run 0006 in Supabase,
  import one month with the new template.
- Step 2 (Excel import): done. Dashboard wizard for both files: column mapping,
  preview with per-row reasons, file-total sanity check (sales 1,359,613),
  duplicate keep/skip, animated save progress, history with undo.
  Re-import replaces only the same (product, month) rows, so totals never
  double; skipped products are excluded from the saved total; an identical
  file warns before saving. Migration 0002: products, sales_rows, order_rows,
  imports (owner-only RLS). 42 vitest tests, including real-file sanity and the
  template parser.
- Build fix: `xlsx` is a dependency. After pulling, run `npm install` (or
  `npm ci`) and clear `.next` if Turbopack cached an old resolution.
- Setup fix: migration 0003 grants the `authenticated` role table access.
  Projects with custom default privileges otherwise fail business setup with
  `permission denied for table businesses` (42501); the form now shows the
  real database message instead of "Something went wrong".
- Clean import template: `public/templates/BusinessCast_Import_Template.xlsx`
  (also in download/). One row per product per month with Products, Sales,
  Orders, Stockouts and Example sheets. The wizard detects it and skips column
  mapping; the template parser has 13 tests (42 total). Migration 0004 adds
  `stock_on_hand` and `stockout` to `sales_rows`.
- Architecture decision: five connected engines (Event & Holiday, Demand
  Forecasting, Inventory, Logistics, Procurement & Capital) with a lost-sales
  rule from day one — observed sales and demand estimate are separate series,
  and censored months are imputed instead of treated as low demand. Recorded
  in SPEC section 5; no code yet (Step 3/5).
- Auth hardening (step 1): done. Confirm password, friendly errors,
  PKCE callback hardening, proxy.ts per Next 16, logout everywhere.
- Step 0 (SPEC Q&A): draft spec written, 10 questions pending.
- Forecast audit: docs/FORECAST_AUDIT.md — every requirement (A–H) checked
  against code; ~40–50% complete; critical gaps: no opening/closing/received
  columns, no season×festival separation, one scored window per product.
- Direction change (owner decision): festival-wise recommendations only, not
  year-round. Full-year monthly grid deferred to backlog. New inputs agreed:
  monthly opening/closing stock, current stock, purchase history, BD + China
  festival calendars, sea/air lead times. Phased plan in
  docs/FORECAST_ROADMAP.md (7 phases, tracking board with acceptance
  criteria) — implementation starts at Phase 1 after owner approval.
- Next: run migrations 0003 and 0004, save the business profile, import the
  real files or the clean template, check the dashboard totals (sales 1,359,613
  units), then Step 3.
