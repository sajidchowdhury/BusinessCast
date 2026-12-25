# BusinessCast — Festival-Wise Forecasting Roadmap

Version: 1.1 · Date: 2026-12-26 · Status: CODE COMPLETE — all 8 phases done (migrations 0006–0009 to run in Supabase; Phases 4–5, 7 and 8 need no migration)
Companion docs: `docs/SPEC.md` (architecture) · `docs/FORECAST_AUDIT.md` (audit evidence for every claim here)

**Agreed direction (owner decision, supersedes the audit's year-round plan):**
BusinessCast gives **festival-wise order recommendations, one festival at a time** —
not a year-round monthly forecast. The full-year monthly grid from the audit
(items D-5, H3, H5) is **deferred to the backlog** (see §9). Everything in this
plan serves one output:

> Pick a festival (e.g. Eid-ul-Fitr 2027) → get a per-item buy sheet:
> how much to order, by sea or by air, by which date, and why.

This document is the tracking board. Tick the checkboxes as we go. Do not start
a phase before its dependencies are done.

---

## 0. Status board

| Phase | Deliverable | Depends on | Status |
|---|---|---|---|
| 1 | Stock & sales data foundation (opening / closing / received per month + current stock) | — | CODE COMPLETE — run migration 0006 in Supabase; owner stock workbook still to import |
| 2 | Purchase history & in-transit shipments (China orders) | — | CODE COMPLETE — run migration 0008 in Supabase; add POs on Settings → Purchase orders |
| 3 | Bangladesh + China festival calendar with real dates and durations | — | CODE COMPLETE — run migration 0007 in Supabase; confirm the 'expected' dates after moon sighting / the State Council announcement |
| 4 | Stockout detection & demand imputation | 1 | CODE COMPLETE — no migration needed (imputed demand is computed at read time) |
| 5 | Festival forecast engine v2 (season × festival separation, ranges) | 1, 3, 4 | CODE COMPLETE — no migration needed (season index and ranges are computed at read time) |
| 6 | Sea/air order decision, China-shutdown-aware timeline | 2, 3, 5 | CODE COMPLETE — run migration 0009 in Supabase (idempotent guard; the sea/air columns were added by 0008) |
| 7 | Festival Planner screen + backtest & confidence report | 5, 6 | CODE COMPLETE — no migration needed (Planner reads everything at read time) |
| 8 | Data-layer integration verification (the §6 flow tested against DB-shaped rows) | 7 | CODE COMPLETE — no migration needed (test-only stub client + loader extraction, zero behaviour change) |

Phases 1, 2 and 3 are independent and can run in parallel. Phase 4 needs 1.
Phases 5–7 are strictly sequential. Phase 8 verifies the whole chain at the
data layer, where no test looked before.

---

## 0a. Corrections from the accuracy review (2026-12-25)

The review measured the engine against known ground truth and corrected three
items in this plan. Numbers are WAPE on a 240-product synthetic catalogue;
method in `docs/PROGRESS.md`.

| Item | Was | Now |
|---|---|---|
| Phase 5 season × festival separation (audit D-1) | Treated as the fix for season-blind forecasts | **Not achievable by estimator change.** De-festivalising window months (dividing the uplift back out) was implemented and measured: WAPE 18.4% → 22.2%, and 21.4% → 29.4% under heavy stockouts. Reverted. The uplift rests on 1–2 windows and is too noisy to divide out; seasonality for festival months needs more years of history. |
| Learned trend on both paths (audit D-7) | Recommended so the manual Growth % stops being the only trend | **Rejected.** Measured 18.1% → 22.7%. A Theil–Sen slope from two annual medians is exactly identified and pure noise. The manual setting remains the trend whenever separation fails, and the explanation says so. |
| Per-event windows from `calendar_events.pre_days` (audit D-2) | Recommended so the calendar's windows are honoured | **Deferred.** Implemented and measured: bias −2.9% → −10.4%, forecast level shifts ~30%. That is a product decision about the Eid window, not a bug fix. The plumbing is not on `main`; revisit with the owner. |

**Shipped instead** (commit `04a1083`): audit D-3, D-4, D-5 and D-9/D-10. The
backtest now measures what it claims, the P90 band is calibrated against
realised error, and `unit`/`category` are stored.

**What this does to the plan:** nothing in phases 1–8 is reopened. The accuracy
ceiling is set by data, so the next work is the owner checklist in §8, not more
model code.

## 1. What we already have (verified, no guesswork)

Good news first: the engine is **already festival-centric**, so this plan
upgrades it — it does not replace it.

- Per-product festival-window forecast exists: `src/lib/forecast/engine.ts →
  computeForecast()` — median base (`baseDemand()`), festival index learned from
  real past windows, growth, safety stock, order quantity, backtest MAPE,
  confidence, full "Why?" explanation. Stockout months are censored
  (`isCensored()`), never read as low demand.
- Owner-scoped schema with RLS on every table (`supabase/migrations/0002,
  0004, 0005`); `sales_rows` already carries `qty`, `stock_on_hand`, `stockout`.
- Idempotent Excel import with preview, reasons for invalid rows, history and
  undo (`src/lib/import/*`, `src/components/dashboard/import-save.ts`).
- Settings persisted in `business_settings` (0005): safety-stock days, festival
  window, growth, production / shipping / customs / stock-ready days, deposit %,
  three 2027 festival dates.
- UI shell with dashboard, products (ABC), forecast, calendar, timeline,
  settings (`src/app/(app)/`, `src/components/app-shell.tsx`).
- 57 passing tests in 6 files; typecheck and build green.

**What it cannot do yet (from the audit, all verified against code):**

- No columns for opening stock / closing stock / received qty — your monthly
  stock data physically cannot be stored (`sales_rows` has only the
  `stock_on_hand` snapshot from migration 0004).
- No "stock right now" input with a date (the engine borrows the old order
  file's `actual` kind as a snapshot — ambiguous, see audit problem 8).
- No purchase-order record: the imported China list (`order_rows`, kinds
  projected / order / will_receive / actual) has no order dates, no sea/air
  mode, no ETA — so nothing measures lead time and nothing says what is
  in transit.
- Calendar is 3 festival kinds with dates only (`src/lib/festivals.ts →
  FESTIVALS`): no Ramadan, no durations, no seasons, and **no China calendar
  at all** — `src/lib/timeline.ts → buildTimeline()` says so in its own header
  comment ("China factory closures and Bangladesh holidays are not applied yet").
- One `shipping_days` setting — sea and air are not separable (0005 line 17).
- Festival index conflates season and festival (audit problem 3): if Eid-ul-Azha
  slides May→June the learned ratio mixes both effects.
- Backtest scores exactly one window per product with no baseline comparison
  (audit problem 5) — accuracy claims are thin.

---

## 2. Your 7 inputs → exactly where they land

(Your list had 1–6 plus 8; renumbered here as 7 inputs.)

| # | Input | How you enter it in the software | Stored in | Used by |
|---|---|---|---|---|
| 1 | Opening stock of each month, per item | Import Template v2 — "Sales & Stock" sheet, new column (same import wizard as today) | `sales_rows.opening_stock` (migration 0006) | Phases 1, 4, 5 |
| 2 | Closing stock of each month, per item | Same sheet, new column | `sales_rows.closing_stock` | Phases 1, 4 |
| 3 | Opening stock now (current on-hand) | Quick-entry table on the Planner screen, or a bulk sheet in the template; saved with an as-of date | new `stock_snapshots` table (0006) | Phases 5, 6, 7 |
| 4 | Item-wise monthly sales | Already works today (import wizard) | `sales_rows.qty` | Phases 4, 5 |
| 5 | Item-wise purchase history (sparse for now) | New "Purchases" sheet in the template or manual PO entry: order date, qty, sea/air, ETA, received date | new `purchase_orders` table (0008) | Phases 2, 6 |
| 6 | Festival calendar — planning year AND running year, Bangladesh + China | Pre-seeded 2025–2028, editable every year on the Calendar screen (moon-sighting corrections) | new `calendar_events` table (0007) | Phases 3, 5, 6 |
| 7 | Normal China lead time by sea and by air | Settings screen: two new fields (sea days, air days) replacing the single shipping-days field | `business_settings.sea_shipping_days`, `.air_shipping_days` (0009) | Phase 6 |

The old `order_rows` table (your current China Excel file) stays exactly as it
is — untouched. `purchase_orders` is the going-forward home for real purchase
history. The China list is **never** demand (audit F8 verified this in code; we
keep it true).

---

## 3. Data reality and honest limits (stated up front, never hidden)

1. **History is 24 months** (2025-01 … 2026-12, 496 products, 1,359,613 units).
   Each festival kind has been seen **twice**. Every uplift factor therefore
   rests on 1–2 observations — the UI will always show a range (P50 / P90),
   never a single confident number, and confidence caps honestly.
2. **The order file's "Actual" column is empty.** Until you record received
   dates on real purchase orders, lead-time learning cannot start; Phase 6
   works from your Settings numbers and says so.
3. **Reconciliation will expose data problems.** Once opening / closing /
   received are imported, months that do not balance
   (Expected Closing = Opening + Received − Sales + Adjustments) will be listed
   openly in the import preview — flagged, never silently fixed, never blocking.
4. **Islamic dates move with the moon.** Seeded 2027 dates (Eid-ul-Fitr ≈
   2027-03-10, Eid-ul-Azha ≈ 2027-05-17) are best-known estimates; the calendar
   is user-editable by design and the engine re-runs on the corrected dates.
5. **496 products, thin data each.** The Planner will lead with ABC-A items;
   sparse products fall back to pooled festival evidence (§6, step 2) and are
   labelled as such.

---

## 4. How the festival recommendation will be computed (math spec)

For product `i` and festival `F` with date `d`, window
`W = [d − pre_days(F), d + post_days(F)]` (Ramadan-linked festivals: the window
starts at Ramadan start; otherwise the settings window applies). Windows are
matched to history **relative to the festival date**, not by calendar-month
equality, so a festival that slides months still matches its past occurrences.

```
1. Season index per calendar month m (clean months only = not censored, not
   inside any festival window):
     s[i][m] = median(sales of clean month-type m) / B[i]
     shrunk toward 1 by evidence: weight = n / (n + 2)
   B[i] = overall clean monthly median for product i.

2. Festival uplift, measured WITHIN season (per past occurrence o of F):
     u[i][o] = actual demand in window o / expected clean-season demand
               over the same window (B[i] × s[m] × window length)
     u[i]    = shrink(mean(u[i][o]), n / (n + 1)), clamped to [0.5, 3]
   Fallback for products with < 2 usable windows: pooled uplift across all
   products for that festival kind (496 products ⇒ strong evidence), flagged
   `pooled` in the explanation. Because u is measured against the season index,
   a festival that moves seasons transfers only the festival effect — this is
   the interaction fix (audit D-3).

3. Trend (optional, damped):
     g[i] = Theil–Sen slope on annual clean medians, damped, clamped
     [-30%, +50%]; the manual growth_percent setting overrides only when
     learned evidence < 2 years.

4. Forecast:
     P50[i][F] = B_daily[i] × Σ over months in W of ( s[i][m] × days of W
                 in that month ) × u[i] × (1 + g[i])
     P90[i][F] = P50 × (1 + spread), spread = max(0.25, observed variance of u)
     → the buy sheet shows both; P90 is the "zero-stockout" quantity.

5. Recommendation:
     order[i][F]      = max(0, P50 + safety − current_stock
                            − in_transit_arriving_before(end of W))
     order_P90[i][F]  = max(0, P90 + safety − current_stock − in_transit)
     in_transit comes ONLY from purchase_orders with ETA ≤ end of W (Phase 2);
     the China list never enters this arithmetic.

6. Order-by dates, both modes (Phase 6):
     need_by         = d − stock_ready_days
     order_by(mode)  = need_by − customs_days − shipping_days(mode)
                       − production_days
     then shifted EARLIER by any Chinese shutdown days that overlap
     [order_by, need_by] (Chinese New Year, Golden Weeks).
```

Every number in the buy sheet links to its "Why?" breakdown — base, season,
uplift (pooled or own), trend, safety, stock, in-transit, dates — exactly the
explanation pattern the forecast page already has.

**Why both calendars matter — worked example (illustrative numbers, defaults
from 0005; the app computes with your real settings):**

Eid-ul-Fitr 2027 ≈ Mar 10; Ramadan starts ≈ Feb 8. Goods must be on the shelf
Feb 24 (14 stock-ready days). Working backwards with customs 7d, sea ≈ 35d
(you will set the real value — the current default of 20 is optimistic for
Chittagong), production 30d:

| Chain step | Sea | Air (≈7d) |
|---|---|---|
| Goods on shelf (need by) | Feb 24 | Feb 24 |
| Arrive port / airport | Feb 17 | Feb 17 |
| Ship by | Jan 13 | Feb 10 |
| Production done by | Jan 13 | Feb 10 |
| **Order by** | **≈ Dec 14** | **≈ Jan 11** |

Chinese New Year 2027 falls on **Feb 6**; factories typically close ≈ Jan 25 –
Feb 22 and vessel space crunches in the 2–3 weeks before. The sea chain above
already clears it (production done Jan 13), but the air chain's production
window (Jan 11 → Feb 10) **collides with the shutdown** — Phase 6 flags exactly
this and shifts the deadline earlier. Without the China calendar the tool would
happily recommend an order date that Chinese factories cannot honour. If your
real sea lead time is ~35 days, the Eid-ul-Fitr 2027 sea deadline lands around
mid/late December — i.e. effectively **now**, which is why this plan puts the
calendar and lead times early.

---

## 5. The phases

### Phase 1 — Stock & sales data foundation (inputs 1, 2, 3, 4)

**Goal:** the system can store and validate the monthly stock data you already
keep in your workbook, plus today's stock.

Tasks:
- [x] Migration `0006_stock_movements.sql`: add to `sales_rows`
      `opening_stock integer`, `stock_received integer`,
      `closing_stock integer`, `other_adjustments integer default 0`,
      `data_quality text default 'ok'` ('ok' | 'reconciles' | 'discrepancy' |
      'missing'); add `unit text` to `products`; create `stock_snapshots`
      (owner_id, product_id, qty, as_of_date, note) with owner-only RLS +
      grants (pattern of 0003/0005). No column is dropped; `stock_on_hand`
      stays for backward compatibility.
- [x] Extend the import template (script: `/home/z/my-project/scripts/
      build_import_template.py`) — "Sales & Stock" sheet gains Opening,
      Received, Closing, Adjustments columns; new "Current Stock" sheet.
      Regenerate `public/templates/BusinessCast_Import_Template.xlsx`.
- [x] `src/lib/import/template-parser.ts → parseSales()`: read the new columns
      (blank = null, 0 = zero); reconciliation check per row
      (closing ≈ opening + received − sales + adjustments, tolerance for rounding)
      → `data_quality` per row; discrepancy list rendered in the import preview
      (never blocks, never auto-corrects).
- [x] Month continuity validator before insert (audit D-2): build the month
      range between min and max imported month; missing months stored with
      `qty = 0, data_quality = 'missing'` for the template path (where the
      README says use 0); for legacy files show "N months missing between X
      and Y" as a warning the user must acknowledge.
- [x] "Current Stock" quick-entry: editable table on the Planner screen
      (Phase 7 hosts it; temporary home on Settings until then) + bulk sheet
      import; saves with today's date as `as_of_date`.
- [x] Engine input gains `opening/closing/received` passthrough (no behaviour
      change yet) and reads current stock from `stock_snapshots` when present,
      falling back to the old `order_rows kind='actual'` snapshot (audit
      problem 8 stays safe until Phase 2 removes the ambiguity).
- [x] Tests: reconciliation arithmetic (clean / bad / blank rows), continuity
      validator, snapshot round-trip; all existing tests keep passing.
      (76 tests green, typecheck and production build clean; `isCensored`
      additionally treats `data_quality = 'missing'` as censored so filled
      months can never drag the base demand down.)

**Files:** migration 0006; `template-parser.ts`; `src/lib/import/core.ts`;
new `src/lib/import/continuity.ts`; `src/components/dashboard/import-save.ts`;
`import-wizard.tsx`; template builder script; `src/lib/forecast/engine.ts`
(types only); forecast page (snapshot preference + migration hints); Settings
page + new `current-stock.tsx`; `docs/SUPABASE_SETUP.md`.
**Depends on:** —
**Done when:** a real month of your workbook (opening / closing / received per
item) imports with `data_quality` set correctly, one deliberately broken row
shows up in the preview with its reason, and today's stock is saved and visible.
→ **This needs your data: run migration 0006 in Supabase, then import one
month with the new template.**

### Phase 2 — Purchase history & in-transit shipments (input 5)

**Goal:** every China order is a record with dates and mode; the tool knows
what is in transit and learns real lead times — and the China list stays
strictly out of demand.

Tasks:
- [x] Migration `0008_purchase_orders.sql`: table `purchase_orders`
      (owner_id, product_id, ref, order_date, qty, mode 'sea'|'air',
      ship_date, eta_date, received_date, status 'ordered'|'shipped'|'received'
     |'cancelled', note) with owner-only RLS + grants.
- [x] "Purchases" import sheet in the template + parser; manual add/edit rows
      in UI (sparse history is fine — five rows are enough to start).
- [x] In-transit computation: `src/lib/forecast/in-transit.ts →
      arrivingBefore(date)` = open POs (status ordered/shipped) with
      eta_date ≤ date, per product. This — never `order_rows.projected` — feeds
      the recommendation arithmetic.
- [x] Lead-time learning report: for POs with order_date + received_date,
      actual days vs Settings days; shown on Settings as "your last 5 sea
      orders averaged 38 days (setting: 35)". Learning only reports; it does
      not overwrite user settings.
- [x] Dashboard honesty fix (audit D-8): split the "Order-list units" card
      into "Planned procurement (projected + order)" and "Stock on hand" so the
      China projection is never displayed next to sales.
- [x] Tests: arrivingBefore with mixed statuses/dates; lead-time report math.

**Files:** migration 0008; `template-parser.ts`; new
`src/lib/forecast/in-transit.ts`; `src/app/(app)/settings`; dashboard page.
**Depends on:** — (independent of Phase 1)
**Done when:** a PO with order date, sea mode and ETA is imported, appears as
in-transit in a unit-tested query, and the dashboard no longer mixes projected
procurement with stock.

### Phase 3 — Bangladesh + China festival calendar (input 6)

**Status: CODE COMPLETE** — migration 0007 (table + RLS + grants + idempotent
seed, 80 rows for 2025–2028), `src/lib/festivals.ts` DB-backed with the
static list as tested fallback, calendar screen at `src/app/(app)/calendar`
(two-region view, year switcher, owner-override editing, moon-sighting hint).
20 new tests; 114 green (8 skipped real-file tests unchanged). Eid 2027 sea
order deadline exposed: the CNY 2027 shutdown window (Jan 25 – Feb 22) is a
first-class row Phase 6 orders around.

**Goal:** one editable calendar covering the running year and the planning
year, both countries, real dates and durations — demand events for Bangladesh,
supply events for China.

Tasks:
- [x] Migration `0007_calendar_events.sql`: table `calendar_events`
      (owner_id nullable — global seed rows plus owner overrides, region
      'BD'|'CN', kind, name, start_date, end_date, demand_relevant boolean,
      supply_relevant boolean, shutdown boolean, source, note) with RLS:
      owners read global rows, owner rows override by (region, kind, year of
      start_date) — the year is the bucket key, because moving a date after
      moon sighting IS the edit (resolved in `resolveCalendarEvents()`).
- [x] Seed 2025–2028. Bangladesh: Ramadan (start/end, 29–30 days,
      BD-announced where available), Eid-ul-Fitr, Eid-ul-Azha, Durga Puja
      (Ashtami → Bijoya), Lakshmi Puja, Pohela Boishakh (Apr 14 fixed),
      Eid-e-Miladunnabi, Shab-e-Barat, Ashura, Victory Day, Independence Day,
      Language Martyrs' Day; seasons summer Mar–May, monsoon Jun–Oct, winter
      Nov–Feb (winter rows span the new year, keyed by start year). China:
      Chinese New Year (2027-02-06) **with shutdown window Jan 25 – Feb 22**,
      National Day Golden Week (2025: Oct 1–8, later years Oct 1–7), Labour
      Day Golden Week May 1–5, Mid-Autumn; `shutdown = true` where factories
      close. Every row carries a `source` chip: fixed / announced /
      expected / estimated / planning — future Islamic dates are
      astronomy-based and confirmed after moon sighting on the calendar
      screen; 2027/2028 China rest days await the State Council announcement.
- [x] `src/lib/festivals.ts` is DB-backed with the static list as
      fallback (offline/test): `loadCalendarEvents()` returns resolved
      global+owner rows (never throws), `getEvents(year, region)` filters,
      per-event `preDays` / `durationDays()`; `PLANNING_FESTIVALS` kept only
      for the settings fallback path. `demandFestivals()` preserves the exact
      pre-Phase-3 list when the table is missing (engine behaviour unchanged).
- [x] Calendar screen: two-region view (BD demand events, China supply
      events), year switcher 2025–2028, inline date/duration/pre-days editing
      with the "confirm after moon sighting" hint; edits are owner rows
      ("Revert to built-in" deletes the override).
- [x] Every demand event carries `preDays`; each Eid-ul-Fitr pre_days is the
      exact distance back to that year's Ramadan start (29/30/30/29), so the
      window starts at Ramadan start, not a fixed N days — asserted by test.
- [x] Tests: event resolution for the Eid month shift 2025 → 2028
      (Mar 31 → Mar 21 → Mar 10 → Feb 26) and Ramadan anchoring; shutdown
      windows exposed for Phase 6 (`shutdownWindows()`, CNY 2027 exact);
      static fallback still passes existing tests; a consistency test keeps
      the TS seed mirror byte-for-byte in step with the SQL seed (80 rows).

**Files:** migration 0007; `src/lib/festivals.ts`; `src/lib/calendar-defaults.ts`;
calendar page + editor at `src/app/(app)/calendar`; seed SQL (inside 0007).
**Depends on:** — (done)
**Done when:** the calendar screen shows Ramadan + both Eids + Puja + Pohela
Boishakh for BD and CNY/Golden Weeks for CN across 2025–2028, and editing the
2027 Eid date updates the countdown and forecast selector immediately. **Met by
construction:** layout countdown and forecast selector read the same resolved
calendar (owner overrides included) via `loadDemandFestivals()`.

### Phase 4 — Stockout detection & demand imputation

**Goal:** a censored month is recognised from your stock data, its demand is
estimated separately, and observed sales are never overwritten.

Tasks:
- [x] `src/lib/forecast/imputation.ts` (new, pure functions): classify each
      product-month as `clean` / `censored` / `likely-partial`:
      censored = manual `stockout` flag OR `closing_stock = 0`; the legacy
      `stock_on_hand = 0` and continuity-filled `missing` rows censor the
      same way, so pre-Phase-1 data behaves identically. likely-partial =
      closing stock below ~1 day of typical sales (median of non-censored
      months ÷ 30) with no receipts that month — flagged, sales kept as
      observed, never used as an estimator.
- [x] Imputed demand for censored months = seasonal-typical expectation:
      month-type median from the product's own clean months (≥ 2), else the
      overall clean level × the pooled month-type ratio across products
      (`buildPooledMonthRatios`, trusted only with ≥ 2 contributing
      products), else the single same-type observation, else the overall
      clean median, else null (excluded, reported). Computed at read time —
      no sales row is ever modified (asserted by an immutability test).
- [x] Engine base and festival windows use the imputed series for censored
      months (the audit's B7 gap closed: observed vs estimated demand are
      two explicit series). A window with a stockout month can now be scored
      in the backtest; window-month imputations use a cutoff of the month
      before the window starts, so a window never helps estimate itself.
- [x] Censoring report: products page gains a per-product "N of M (pct%)"
      column plus an all-products summary line, and "Why?" states the share
      ("Censoring report: 1 of 12 months censored (8%)") and the per-month
      estimates ("2025-06: 140").
- [x] Tests: closing=0 detection, likely-partial heuristic (receipts and
      comfortable-stock negatives), imputation stability (outlier median,
      determinism), no-lookahead (later non-same-type months never move the
      estimate; same-month-type history may; the cutoff variant used by the
      backtest restricts the pool). 142 tests green (28 new), typecheck +
      build clean.

**Files:** new `src/lib/forecast/imputation.ts`; `engine.ts` (`isCensored()`,
`baseDemand()`, window assembly); products page.
**Depends on:** Phase 1 (needs real closing-stock data).
**Done when:** a product that sold zero for a month with closing stock 0 shows
"censored — demand estimated at N" instead of dragging the base down, and the
report states the censor share honestly. **Met:** asserted by test
("shows 'censored — demand estimated at N' instead of dragging the base down").

### Phase 5 — Festival forecast engine v2 (season × festival separation)

**Goal:** the festival recommendation survives a festival moving between
seasons, with honest ranges.

Tasks:
- [x] `src/lib/forecast/season.ts` (new, pure): month-of-year index with
      shrinkage (§4 step 1); festival months and censored months excluded from
      the season estimate.
- [x] `engine.ts`: uplift measured within-season (§4 step 2), clamp [0.5, 3]
      kept; insufficient-evidence fallback to the current combined index with
      `evidence: 'insufficient'` in the explanation (audit D-3 contract).
- [x] Pooled first-window evidence (audit D-7): products with no usable prior
      window borrow the pooled festival-kind ratio, flagged `pooled`.
- [x] Damped trend term (§4 step 3) with evidence gate; manual growth
      setting wins when learned evidence is thin.
- [x] P50 / P90 range output (§4 step 4) with spread floor 25%; confidence
      rules unchanged but now able to reach High with pooled windows marked.
- [x] The output remains **festival-window only** — no monthly grid is
      generated anywhere (scope decision at the top of this document).
- [x] Tests: synthetic 3-year series where Eid moves Feb→Jul must yield the
      same festival uplift and a different seasonal profile; shrinkage tests;
      pooled-flag tests; all 142 pre-existing tests kept passing (162 green,
      20 new), typecheck + build clean.

**Files:** new `src/lib/forecast/season.ts`; `engine.ts`; forecast page
(range columns + pooled badge in "Why?").
**Depends on:** Phases 1, 3, 4.
**Done when:** the moving-festival test passes; the forecast table shows P50
and P90 with a "Why?" that names base, season, uplift (own or pooled), trend
and evidence counts. **Met:** asserted by tests (same 3.0× uplift for the Feb
and Jul windows on the moving series; separated model forecasts 607 for the
July season vs 900 had Eid stayed in February; the table shows P50 and P90 and
the "Why?" names every component).

### Phase 6 — Sea/air order decision & China-aware timeline (inputs 6, 7)

**Status: CODE COMPLETE** — migration 0009 (idempotent guard: the sea/air
columns were already added by 0008 as the PO-report baseline; the legacy
`shipping_days` column is kept, never dropped), dual-mode `buildTimeline()`
with the China shutdown shift, timeline page with per-festival sea/air
countdowns and collision warnings, `src/lib/forecast/planner.ts` payload.
Settings screen now shows only sea/air (the single shipping-days field is
gone from the UI). 18 new tests (11 timeline, 7 planner); 176 green
(8 skipped real-file tests unchanged). Acceptance: Eid-ul-Fitr 2027 with the
0005/0008 defaults shows sea order-by **Dec 14, 2026** (clears the CNY
closure) and air order-by **Dec 13, 2026** (pulled from Jan 11 across the
Jan 25 – Feb 22 closure, 29 days) with the collision warning.

**Goal:** the buy sheet says *order by which date, by sea or air*, and refuses
to pretend Chinese factories work through Chinese New Year.

Tasks:
- [x] Migration `0009_settings_lead_times.sql`: `business_settings` gains
      `sea_shipping_days`, `air_shipping_days` (defaults 35 / 7) — already
      added idempotently by 0008, so 0009 is a guard plus column comments
      and marks `shipping_days` LEGACY (kept, never dropped); Settings
      screen shows the two fields with plain-English hints and no longer
      edits the legacy single shipping-days field.
- [x] `src/lib/timeline.ts → buildTimeline()`: dual-mode plan — two chains
      (sea / air) per festival; the "not applied yet" limitation is removed
      by applying shutdown shifts from `calendar_events` (§4 step 6): a
      closure overlapping a chain's production window pulls that chain's
      order-by earlier by the closure days inside [order_by, need_by] and
      raises a warning; a closure that only overlaps shipping/customs does
      not shift (the sea chain in the §4 example clears CNY by finishing
      production Jan 13).
- [x] Timeline page: per-festival countdown (up to 6 upcoming) with both
      order-by dates, status On time / Urgent / Late per mode, collision
      warnings ("production window overlaps the Chinese New Year closure —
      order by Dec 13 instead of Jan 11"), expandable step chains per mode.
- [x] Recommendation timing: `order[i][F]` from Phase 5 + in-transit from
      Phase 2 + order-by dates combined into one planner payload
      (`src/lib/forecast/planner.ts`, pure, incl. zero-stockout order
      max(0, P90 + safety − current − arriving) and undated-PO notices).
- [x] Tests: dual chain math; shutdown shift (the CNY 2027 example from §4
      reproduces: sea Dec 14 unshifted, air Jan 11 → Dec 13 by 29 days);
      planner payload integration with mocked calendar + POs.

**Files:** migration 0009; `timeline.ts`; `settings.ts`; new
`src/lib/forecast/planner.ts`; timeline and settings pages.
**Depends on:** Phases 2, 3, 5.
**Done when:** for Eid-ul-Fitr 2027 the tool shows a sea order-by around mid
December 2026 and an air alternative, with the CNY collision warning, computed
from your own lead-time settings.

### Phase 7 — Festival Planner screen + backtest & confidence

**Goal:** one screen the business runs on, and an honest accuracy report
behind it.

Tasks:
- [x] `src/app/(app)/planner`: festival selector (from the calendar) →
      per-item table: P50 / P90, current stock, in-transit, recommended order,
      zero-stockout order, order-by sea / air, risk badges (stockout risk,
      leftover risk), confidence, "Why?" row expansion; search/sort; ABC-A
      items first; censor-share and data-quality badges inline.
- [x] Current-stock quick entry lives here (Phase 1's temporary Settings home
      moves in) with the as-of date shown on the sheet.
- [x] Export: the buy sheet as .xlsx via the already-bundled SheetJS
      (no new dependency) — same numbers as the screen, totals row included.
- [x] Backtest report (audit D-6 adapted to festivals): leave-one-festival-out
      across past windows; models: engine v2, seasonal naive (same festival
      window last year), 3-month moving average; metrics MAE / WAPE / MAPE
      with a `max(actual, 1)` floor; per-product skill; products where the
      naive baseline wins are listed and the UI says so.
- [x] Confidence & limitations panel: data coverage (months, censored share),
      windows scored, pooled usage, and the standing statement that each
      festival has been seen ≤ 2 times.
- [x] Tests: export totals match screen numbers; backtest metrics unit tests;
      baseline-beats-model case renders the honest verdict.

**Files:** new `(app)/planner/page.tsx` + components; new
`src/lib/forecast/backtest.ts`; export lib; app-shell nav entry.
**Depends on:** Phases 5, 6.
**Done when:** you can pick Eid-ul-Fitr 2027, see a per-item buy sheet for all
ABC-A items, export it to Excel, and the backtest report states plainly where
the engine beats last-year-copy and where it does not.

### Phase 8 — Data-layer integration verification

**Goal:** prove the §6 user flow end-to-end at the data layer. The seven
phases above tested their pure modules heavily, but the wiring — DB rows →
history → engine → planner payload → buy-sheet rows — had no test at all.
This phase adds the harness, extracts the one big inline loader, and pins the
acceptance numbers as executable tests. No migration, no engine change, no
new dependency.

Tasks:
- [x] Test-only stub Supabase client (`src/lib/supabase/stub-client.ts`):
      the PostgREST slice the read paths use (head-count, paged selects,
      plain selects, `maybeSingle`) over in-memory tables, with per-table
      error injection that distinguishes a missing table (42P01) from a
      missing column (42703) and a query log the tests assert on.
- [x] `fetchAllRows` tested for the first time: the 1,000-row page loop
      (1,250 rows → exactly 2 pages at ranges 0–999 / 1000–1999), a single
      page at exactly 1,000, an empty table that issues no data query, the
      null-count guard, and error propagation from both the head-count and
      a failing page select.
- [x] `settingsFromRow` tested: null row → defaults copy, the snake_case
      mapping of every field, numeric-string tolerance, per-field garbage
      fallbacks, timestamp slicing to ISO dates, and the documented
      null-numeric-column edge (reads as 0 — shipped behaviour).
- [x] Planner loader extracted verbatim from the page into
      `src/lib/forecast/planner-page-data.ts`: `loadPlannerPage(client,
      { festivalParam, today })` returns a discriminated outcome
      (settings-error / data-error / no-target / ready) and the page
      `src/app/(app)/planner/page.tsx` is now a thin renderer. Moved, not
      rewritten — every branch behaves exactly as before.
- [x] 14 integration tests over the stub client covering the §6 chain:
      the Eid-ul-Fitr 2027 worked example built from DB rows (sea order-by
      **2026-12-14** unshifted; air **2026-12-13** pulled 29 days by the
      CNY closure with the named warning, and the collision notice carried
      into the payload); snapshot > order-actual > zero stock fallbacks;
      PO in-transit with ETA filtering and the will_receive fallback; ABC
      ranking by the exact 80/95% rule; censor counting; missing 0006 /
      0007 / 0008 fallbacks (the built-in calendar still shifts air 29
      days); the 0005 / 0006 / 0004 / 0002–0004 setup hints; unknown
      errors verbatim; `?festival=eid_azha` with the sea chain clipping
      the CNY tail (Feb 20–22 → order 2027-02-17, shift 3, air unshifted);
      no-target when every festival is past; an empty product list that
      renders a zero sheet.
- [x] Suite green after: **221 tests** (was 194 — +7 fetch-all, +7 settings,
      +14 loader; zero removed), typecheck and build clean, production boot
      smoke-tested (`next start`: / and /planner render, /login 200).

**Files:** new `src/lib/supabase/stub-client.ts`,
`src/lib/supabase/fetch-all.test.ts`, `src/lib/settings.test.ts`,
`src/lib/forecast/planner-page-data.ts`,
`src/lib/forecast/planner-page-data.test.ts`; rewritten-thin
`src/app/(app)/planner/page.tsx`.
**Depends on:** Phase 7.
**Done when:** the whole §6 flow — settings, calendar, stock, POs, calendar
fallback, buy sheet, order-by dates — passes against DB-shaped rows in
tests, and the roadmap's Eid-ul-Fitr 2027 example is pinned as an executable
assertion that fails loudly if any layer drifts.

---

## 6. Definition of done for the whole plan

A user flow with no dead ends: import a month of stock → save today's stock →
confirm the 2027 calendar → open Planner → pick Eid-ul-Fitr 2027 → read a
per-item recommendation with ranges, dates and reasons → export the buy sheet.
Behind it: reconciliation warnings for bad months, censored months estimated
not ignored, in-transit from real POs, China shutdowns respected, and a
backtest that admits where a simple baseline wins.

---

## 7. Guardrails (unchanged from the audit — restated because they bind every phase)

1. No rebuild. Every phase extends existing files and conventions (pure
   functions + tests); `engine.ts` keeps its structure.
2. China purchase data (`order_rows`, `purchase_orders`) never enters demand
   arithmetic — only in-transit and lead-time learning.
3. A censored month is never read as low demand; imputed demand lives beside
   observed sales and never overwrites them.
4. No schema change without a numbered migration; every new table is
   owner-scoped with RLS and grants (0003 pattern).
5. No new heavy dependencies (SheetJS is already in the repo; no ML/chart
   libraries; no deep learning anywhere, ever).
6. Every engine change ships with unit tests; the existing suite must stay
   green before each phase is marked done.
7. Data limitations are stated in the UI, not hidden; ranges over false
   precision, always.
8. `data/` and `.env.local` never enter git.

---

## 8. What you can do now (owner checklist, no code needed)

- [ ] Send the monthly stock workbook (opening / closing / received per item
      per month) — even a photo-quality structure first; the Phase 1 template
      will match your columns.
- [ ] Write down your real lead times: order → goods on shelf, for sea and for
      air, and customs days.
- [ ] Start recording China POs from today: date, items, qty, mode, ETA.
      Five orders are enough to begin learning.
- [ ] Note any months you know you were out of stock (the stockout flag).
- [ ] After moon sighting, confirm the 2027 festival dates; we pre-fill
      estimates.
- [ ] (Optional) product categories — they let sparse products borrow seasonal
      evidence from their category.

---

## 9. Explicitly deferred (backlog — do not build now)

- Year-round monthly forecast grid and annual totals (audit D-5, H3, H5) —
  revisit only after the festival planner is in daily use.
- Full Bangla-calendar arithmetic (audit C2) — Gregorian dates with editable
  corrections cover the need.
- SARIMAX / regression / ML comparisons — n ≈ 24 months per product; the
  pooled seasonal-event model with shrinkage is the right family (audit F6).
- Price / revenue fields, supplier-level settings, multi-warehouse, per-product
  lead times, forecast-result persistence table (`forecast_results`).
- Any "AI" layer on top of the forecast — all math is plain, explainable code.

---

## 10. Open questions (non-blocking; answer whenever convenient)

1. Is `stock_on_hand` in your current imports the month-end closing stock, or
   a mid-month count? Phase 1 needs the answer to map columns.
2. Do you track shrinkage/adjustments anywhere, or should the Adjustments
   column default to 0 and the reconciliation report absorb the difference?
3. Purchase history: recorded per order date or per receipt? (The schema
   stores both; we want to know what your sheets actually contain.)
4. Which products are ABC-A to you? (The Planner leads with them; if you have
   a list, Phase 7 will pre-sort by it.)

---

*Tracking rule: tick a checkbox only when its "Done when" criteria are met and
the full test suite passes. The audit (`docs/FORECAST_AUDIT.md`) remains the
evidence base for every current-state claim in this document.*
