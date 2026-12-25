# PROGRESS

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
