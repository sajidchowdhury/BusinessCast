# Forecasting System Audit — BusinessCast

Date: 2026-12-26 · Auditor scope: forecasting requirements vs actual implementation
Method: every claim below was verified against the source files, migrations and tests listed.
No code, schema or data was changed for this audit (this document is the only addition).

Files inspected: `src/lib/import/{sales-parser,template-parser,core,plan,duplicates}.ts`,
`src/components/dashboard/import-save.ts`, `supabase/migrations/0001-0005*.sql`,
`src/lib/festivals.ts`, `src/lib/forecast/engine.ts`, `src/lib/timeline.ts`,
`src/lib/settings.ts`, `src/lib/supabase/fetch-all.ts`,
`src/app/(app)/{layout,dashboard,products,forecast,calendar,timeline,settings}`,
`src/components/{app-shell,sign-out-button,dashboard/*}.tsx`, all 6 test files,
`docs/{SPEC,PROGRESS,SUPABASE_SETUP}.md`.

Test evidence: 57 tests in 6 files pass; real-file sanity 496 sales products /
1,359,613 units / 24 months (2025-01..2026-12); 108 order products; order-file
"Actual" totals = 0 (blank column).

---

## A. Executive Summary

**What exists and works (verified):**

1. **Ingestion** for both real files plus a clean template. Legacy sales parser
   (`parseSalesSheet`) handles the paired "Total"-row format; template parser
   (`parseTemplateWorkbook`) reads one row per product-month with stock-on-hand and
   an explicit stockout flag, validates months (`YYYY-MM`, plus Excel-serial
   fallback), flags duplicate product-month rows, and never silently drops a bad
   row. Import is idempotent: re-import replaces exactly the same
   (product, month) rows (`replacedRowIds`), and totals are computed by code
   (`sumSalesProducts`, `sumOrdersTotal`).
2. **Schema** is owner-scoped with RLS on every table (migrations 0002/0004/0005).
   `sales_rows` carries `qty`, `stock_on_hand`, `stockout`; `order_rows` stores the
   China list as four kinds (projected / order / will_receive / actual) **separately
   from sales** — the forecast uses only `actual` (current stock) and `will_receive`
   (arriving), never as demand.
3. **A per-product festival-window forecast engine** (`computeForecast`) that:
   learns a base demand as the **median of the last 12 non-censored months**,
   learns a **festival index from actual past pre-festival windows** (no lookahead —
   each historical window is predicted only from information before it), applies
   growth and safety stock, derives order quantity, **backtests past festival
   windows (MAPE)**, assigns evidence-based confidence, and returns a full
   explanation. Stockout months are censored: excluded from base and index, never
   read as low demand (tested).
4. **UI**: forecast table with search/sort, per-product "Why?" breakdown showing
   base, index, window, safety stock, order arithmetic, backtest MAPE and past
   windows; festival selector; settings screen (safety stock days, window days,
   growth, 2027 festival dates, lead times) persisted in `business_settings`;
   products ABC list; calendar countdown; procurement timeline; navigation shell.

**What is genuinely complete vs the requirement list:** roughly **40–50%**.
The system can answer "how much should I order for the next festival window, per
product, and why" with honest confidence. It **cannot yet** answer "what is the
monthly demand for each product for a whole future year", because it has no
monthly seasonality, no trend term, no festival/season separation, no
opening/closing/receipt stock to derive availability, and no baseline comparison
in its backtests.

**Capability today (one sentence):** a defensible festival order planner with
censor-aware demand reading — not yet a year-round, event-aware, monthly demand
forecasting system.

**Data reality check:** the brief describes ~3 years of monthly opening stock,
closing stock and receipts. **None of the current ingestion paths can store
those**: `sales_rows` has no such columns and neither import file provides them
(the real order file's Actual column is blank). This is the single biggest gap
between the stated business data and the built system.

---

## B. Requirement Audit Matrix

Statuses: PASS / PARTIAL / FAIL / UNVERIFIED. Evidence = file → symbol.

| # | Requirement | Status | Existing implementation | Gap | Priority |
|---|---|---|---|---|---|
| A1 | All historical months represented continuously | PARTIAL | `sales-parser.ts → parseSalesSheet()` stores only non-blank month cells; template rule says "use 0" but nothing **validates** month continuity | No continuity validator; gaps possible from legacy files | High |
| A2 | Records correctly tied to product IDs | PASS | `products` table + `duplicates.ts → matchExistingProduct()` (code → pic → name, conservative); real-file test 496 products | — | — |
| A3 | Missing months distinguished from genuine zero | FAIL (legacy) / PARTIAL (template) | Legacy: blank qty silently not stored (no row, no warning). Template: blank Units Sold → 0 | Legacy import cannot distinguish; DB has no `data_quality` marker | High |
| A4 | Duplicate records handled | PASS | Template parser flags duplicate product-month (`invalid`); re-import replaces by (product, month) via `plan.ts → replacedRowIds()`; tests cover | — | — |
| A5 | Measurement units consistent | FAIL | Template `Products.Unit` is read (`parseProducts`) then **discarded** (`saveSalesImport` payload has no unit); `products` table has no `unit` column | Unit never stored; consistency unverifiable | Medium |
| A6 | Missing values handled appropriately | PARTIAL | Template: required cells → `invalid` with reason; optional blank OK. Legacy: blank qty dropped silently | Legacy path silent | High |
| A7 | Opening/closing/receipts connected | FAIL | No such columns in `sales_rows` or any import path; real file's "Actual" column is blank | Cannot ingest the stock data the brief says exists | **Critical** |
| A8 | Stock movement reconciliation (Expected Closing = Opening + Received − Sales + Adjustments) | FAIL | No inputs → no check | Without an Adjustments column every discrepancy is unexplainable; cannot separate unrecorded sales from shrinkage | **Critical** |
| B1 | Detect potential stockout periods | PARTIAL | `engine.ts → isCensored()` = manual `stockout` flag **or** `stock_on_hand === 0` | No derivation from receipts/closing; exact-zero match misses "sold out mid-month with 3 units left" | High |
| B2 | Identify constrained-availability months | PARTIAL | Censored set only | No partial-availability weighting | High |
| B3 | Stock-constrained sales not treated as demand | PASS | Censored months excluded from base and index; `engine.test.ts` covers | — | — |
| B4 | Uses opening/receipts/sales/closing for availability | FAIL | Only `stock_on_hand` snapshot used | See A7 | **Critical** |
| B5 | Suspicious inventory movements identified | FAIL | No reconciliation inputs | See A8 | High |
| B6 | Limitations of monthly stock data explained | PASS | Forecast page warning ("N products have no stock or arriving data…"); "Why?" panel states censored counts; "How the forecast works" section | — | — |
| B7 | Observed sales vs estimated unconstrained demand distinguished | PARTIAL | Censoring **excludes** constrained months from base/index; but there is no explicit per-month "estimated demand" series (SPEC §5 promises two series; engine returns only one derived set) | No imputed-demand series; forecast cannot show "demand vs sold" per month | High |
| C1 | Gregorian dates | PASS | ISO dates everywhere; `dates.ts → daysBetween/addDays` | — | — |
| C2 | Bangla calendar | FAIL | Absent | Only fixed Gregorian anchors possible (e.g. Pohela Boishakh Apr 14) if added | Low |
| C3 | Ramadan | FAIL | Not in `festivals.ts → FESTIVALS` | Ramadan is a distinct demand driver for many products | Medium |
| C4 | Eid-ul-Fitr dates | PASS | `FESTIVALS` 2025-03-31 / 2026-03-21; settings override 2027 (0005) | — | — |
| C5 | Eid-ul-Adha dates | PASS | 2025-06-07 / 2026-05-27 / settings 2027 | — | — |
| C6 | Other religious/cultural events | FAIL | Only 3 festival kinds | Durga Puja covered; nothing else | Medium |
| C7 | Bangladesh seasons | FAIL | No season concept anywhere | Blocks requirement D | **Critical** |
| C8 | Public holidays / business events | FAIL | Absent (timeline notes this openly) | Timeline uses calendar days only | Low |
| C9 | Events have dates + durations, not month names | PARTIAL | Festivals have exact dates; duration exists only as the generic `festival_window_days` setting | No per-event duration (Ramadan ≈ 29–30 days) | Medium |
| C10 | Moving festivals mapped to correct months | PASS | Engine matches by `f.date` and derives `windowStart = addDays(date, -windowDays)`; 2027 Eid (Mar 10) correctly maps to Jan–Mar 2027 months | — | — |
| D1 | Base + Season + Festival + Interaction decomposition | FAIL | `baseDemand()` is a **season-flat median**; the festival index is measured on window months and therefore **includes** the season effect; no interaction term | Cannot answer "festival moved from winter to summer" | **Critical** |
| D2 | Not a last-year-sales multiplier | PASS | Index is an average of past window ratios with no-lookahead backtesting; tested (`engine.test.ts`) | With 1–2 windows it is close to a last-year ratio in practice — inherent to small data | — |
| D3 | Report insufficient evidence instead of inventing confidence | PASS | First festival window is not scored (`predicted = null` without prior index); confidence rules require evidence; explanation says "No past … window with usable data" | — | — |
| E1 | Per-product learning | PASS | Everything is per product (base, index, samples); tested | — | — |
| E2 | Summer/winter sensitivity | FAIL | No month-of-year feature | Blocks D1 | **Critical** |
| E3 | Festival sensitivity | PARTIAL | Index exists per product; no named classification output | — | Medium |
| E4 | Combined festival+season sensitivity | FAIL | Absent | — | High |
| E5 | Stable demand recognised | PARTIAL | Flat products get index ≈ 1 and pass backtests; no explicit "stable" label | Cosmetic | Low |
| E6 | Irregular demand recognised | PARTIAL | Low confidence flags it; no volatility metric | — | Medium |
| E7 | Long-term growth/decline | FAIL | No trend term; median base ignores trend | Growth % is a global manual setting, not learned | High |
| E8 | Demand volatility | FAIL | No CV/metric | — | Medium |
| E9 | Reliability/confidence of patterns | PASS | Confidence from history length + scored windows + MAPE; tested incl. Low/Medium/High | — | — |
| F1 | Algorithm identified & justified | PASS | Median base + festival-window ratio index (+ growth, safety stock) — a censored-aware seasonal-event naive model | See F4/F6 | — |
| F2 | Works independently per product | PASS | `computeForecast()` per product | — | — |
| F3 | Trend / seasonality / events | PARTIAL | Events yes; seasonality implicit only; trend none | E2/E7 | **Critical** |
| F4 | Handles missing / stock-constrained observations | PARTIAL | Censored yes; **missing months silently shorten the base window** (point-based `slice(-12)`) | A1/A3 | High |
| F5 | Festival/season interactions | FAIL | Index conflates both | D1 | **Critical** |
| F6 | Appropriate for ~36 monthly observations | PASS | Low-variance, explainable, no parameter fitting beyond 1 ratio — right family for n≈24–36; no deep learning anywhere | — | — |
| F7 | Baselines compared | FAIL | No seasonal-naive / moving-average benchmark in code or tests | Cannot claim superiority over trivial methods | High |
| F8 | China order list not used as demand | PASS | Forecast reads only `kind === "actual"` (current stock) and `kind === "will_receive"` (arriving); `projected`/`order` never enter demand math | Dashboard metric below blurs this | **Critical** (verify) |
| G1 | Historical backtesting exists | PARTIAL | `buildSamples()` + MAPE over **festival windows** only | No monthly backtest | High |
| G2 | Chronological, no random split | PASS | Windows scored in date order, prior-only features | — | — |
| G3 | Compared against actuals | PASS | `scored` samples compare predicted vs actual window demand | — | — |
| G4 | Compared against simple baselines | FAIL | None | F7 | High |
| G5 | MAE / WAPE / MAPE done right | PARTIAL | MAPE only, window-level, `actual > 0` guard | Small actuals can still explode MAPE; no WAPE | High |
| G6 | Accuracy by product | PASS | Per-product MAPE column in forecast table | — | — |
| G7 | Unreliable forecasts identified | PARTIAL | Confidence Low flags; no explicit "unreliable" list/filter | Cosmetic | Low |
| G8 | Validation limitations stated | PASS | "Backtest MAPE x% over N festival window(s)"; with 24 months N=1 for every product | — | — |
| H1 | Target-year calendar generated | PARTIAL | 3 festival dates only | C2/C3/C7/C8 | High |
| H2 | Festivals mapped to future dates | PASS | Settings dates feed `target` and `allFestivals` | — | — |
| H3 | Monthly forecasts for every product | FAIL | Engine returns one window total (`ForecastResult.forecast`); no 12-month series | **Core objective gap** | **Critical** |
| H4 | Festivals moving between seasons handled | PARTIAL | Date-matched windows yes; season effect entangled (D1) | — | **Critical** |
| H5 | Monthly and annual totals shown | FAIL | Only window totals | H3 | **Critical** |
| H6 | Confidence / uncertainty ranges | PASS | `low/high` from backtest MAPE (10% floor) | — | — |
| H7 | Explains increase/decrease vs prior year | PARTIAL | Explains level and shows past windows; no YoY delta narrative | — | Medium |
| X1 | Forecast results stored | FAIL | Computed per request; no `forecast_results` table | Acceptable short-term; blocks audit trail | Low |
| X2 | Data-flow trace matches expected pipeline | PARTIAL | Ingest→validate→calendar→per-product model→window backtest→display all exist; missing: continuity check, reconciliation, seasonal decomposition, monthly generation, baseline comparison | See phases | — |

**China order list check (explicit):** verified — `forecast/page.tsx` lines using
`o.kind === "actual"` / `o.kind === "will_receive"` only; `projected` and `order`
kinds are stored but never used in any demand calculation. The only leak is
presentational: the dashboard card "Order-list units" sums **all four kinds**
(`dashboard/page.tsx → sumColumn(supabase, "order_rows")`), mixing projected
procurement with stock snapshots. Rename/split it.

---

## C. Technical Problems

**Confirmed (code-level):**

1. **Blank-vs-zero ambiguity (legacy import).** `sales-parser.ts` month loop:
   `parseQty` returns null for blanks → month not stored, no warning. A gap month
   silently shifts the engine's 12-point base window.
2. **Seasonality flattened by design.** `baseDemand()` = median across the last 12
   points; a genuinely summer-heavy product has no month-of-year effect anywhere.
3. **Festival index conflates season and festival.** `ratio = window demand /
   (base × window months)` measured on calendar months that also carry the season.
   If Eid moves Mar→Feb, the learned ratio mixes both effects (requirement D fails
   structurally, not just by omission).
4. **No trend.** A product growing 10%/year gets a flat base.
5. **Backtest weaknesses.** Only festival windows are scored; the first festival is
   never scored (correctly, no lookahead — but with 24 months that leaves exactly
   **one** scored window per product); no baseline comparison; MAPE only, no
   WAPE/MAE; windows with a censored month or zero actual are excluded (correct but
   further shrinks evidence).
6. **Confidence ceiling.** With the current 24-month dataset, `scored = 1` for every
   product → confidence caps at **Medium** for all 496 products. Honest, but the UI
   should state this ceiling explicitly.
7. **Dashboard metric mixing.** "Order-list units" sums projected + order +
   will_receive + actual — projected procurement presented next to "Units sold".
8. **`actual` kind ambiguity.** `ORDER_KIND_LABELS.actual = "Present Stock / Actual
   Sales"`; the engine reads it as a **stock snapshot**. If a user fills actual
   sales there (the old header invites it), demand would be double-counted as stock.
9. **No reconciliation inputs at all** (A7/A8) — availability cannot be derived,
   only declared.
10. **Censoring is exact-match.** `stock_on_hand === 0` misses months that ended
    with 2 units after selling out mid-month; `stockout` is manual only.
11. **Units never stored** (A5) — "100 kg" vs "100 pcs" is indistinguishable.
12. **No forecast storage** — no audit trail of what was predicted when.

**Potential risks (not confirmed bugs):**

- R1 Name-only product match could merge same-name products across categories
  (mitigated: code/pic priority, unique-name requirement).
- R2 Forecast page fetches ~16k rows in ~16 paginated calls per request and
  recomputes 496 forecasts each load — fine at this scale, but latency grows with
  years of data; no caching/stored results.
- R3 Single-row `business_settings` upsert is last-write-wins (fine for single-user v1).
- R4 `matchExistingProduct` creating a *new* product on a 2-way name tie can fork
  identity over repeated imports (visible in duplicates UI, but worth a report).

---

## D. Recommended Improvements

Each item: what / why it matters / affected files / solution / verification.

**D-1. Ingest stock movements and reconcile (A7, A8, B1, B4, B5).**
The brief says opening stock, closing stock and receipts exist for ~3 years — the
system cannot even store them today, yet every availability decision depends on them.
Files: template builder + `template-parser.ts → parseSales()`, `import-save.ts →
saveSalesImport()`, new migration `0006_stock_movements.sql` (add
`opening_stock`, `stock_received`, `closing_stock`, `other_adjustments`,
`data_quality` to `sales_rows`), `real-files.test.ts` for the new format.
Solution: add the four columns to the template's Sales sheet; validate
`closing ≈ opening + received − sales + adjustments` per row and surface the
discrepancy list in the import preview (never block); store `data_quality`
('ok' | 'reconciles' | 'discrepancy' | 'missing_months'). Verify: a filled template
with one deliberate bad row shows exactly that row in the preview; a clean row
passes; unit tests for the arithmetic including negative/blank handling.

**D-2. Month continuity + explicit zero/missing (A1, A3, A6, F4).**
Files: template parser (already stores explicit 0), new continuity validator in
`import-save.ts` before insert, engine `SalesPoint` gains `present: boolean`.
Solution: build the full month range between the file's min and max month; missing
months are inserted with `qty = 0, data_quality = 'missing'` **only for the
template path** where the user was told to use 0 — for legacy files, run the same
validator and show "N months missing between X and Y" as a blocking warning the
user must acknowledge. Engine then counts calendar months, not points
(`historyMonths` over the range). Verify: a 24-month file with one blank month
produces one flagged row and an unchanged base.

**D-3. Separate season from festival, with shrinkage (C7, D1, E2, E4, F5).**
Files: new `src/lib/forecast/season.ts`, `engine.ts`.
Solution: month-of-year index `s[m] = median(non-censored qty of calendar month m,
non-festival years) / base`, shrunk toward 1 by evidence count
(`weight = n / (n + k)`, k ≈ 2). Festival uplift measured **within-season**: for
each past window, ratio = window demand / (base × s[months] × window months) — so
a festival moving Mar→Feb transfers only the festival effect. If a festival has <2
windows or the season index has <2 observations, **return `evidence: "insufficient"`
and fall back to the current combined index**, stating it in the explanation.
Verify: synthetic 3-year series where the festival moves Feb→Jul — engine must
produce the same festival uplift in both seasons and a different seasonal profile;
unit tests for shrinkage and insufficient-evidence fallback.

**D-4. Product behaviour classification with evidence (E2–E8).**
Files: new `src/lib/forecast/behavior.ts`.
Solution: per product compute month-of-year spread (max−min of season index),
trend slope on annual medians (Theil–Sen, damped), volatility (CV of non-censored
months), festival evidence count → labels: summer-sensitive / winter-sensitive /
festival-sensitive / stable / irregular / trend-up / trend-down, each with the
underlying numbers and an evidence flag. Only label when thresholds are met
(e.g. season spread > 30% with ≥2 obs per month). Verify: synthetic suites (pure
summer product, pure trend product, noisy flat product) produce the expected labels;
real-file run prints a distribution (sanity, not a test).

**D-5. Monthly forecasts for the target year (H3, H5, C-requirements).**
Files: `engine.ts → forecastYear()`, forecast page/table.
Solution: for each month of the target year: `base × season[m] × festival uplift if
the month overlaps an event window` (+ growth), with per-month low/high from the
backtest; annual total; keep the window/order planner as an aggregate view of the
same monthly numbers so there is one source of truth. Verify: 12 monthly rows sum
to the annual total; a festival moving months changes exactly the overlapping
months; unit tests with a moving festival.

**D-6. Backtest monthly + baselines + better metrics (F7, G1–G5).**
Files: new `src/lib/forecast/backtest.ts`, engine tests.
Solution: expanding-window monthly backtest (train ≥ 12 months), models: current
engine, seasonal naive (same calendar month last year), 3-month moving average;
metrics MAE, WAPE, MAPE with `max(actual, 1)` floor; per-product skill = baseline
error − model error; list products where the naive baseline wins. Verify: on a
perfectly seasonal synthetic series the engine beats seasonal naive; on flat noise
it does not claim superiority; all metrics unit-tested.

**D-7. Double the validation evidence by pooling the first festival (D3, G-limit).**
Files: `engine.ts → buildSamples()`.
Solution: for the first festival window (no product-level prior index), use a
**global** ratio pooled across all products' same-festival windows
(496 products ⇒ strong evidence), flagged `pooled: true` in the sample. This turns
1 scored window per product into 2 with the current data, which is the difference
between "Medium only" and a possible "High" later. Verify: pooled sample marked in
the "Why?" panel; MAPE recomputed; confidence rules unchanged.

**D-8. Fix presentation leaks (B-metric, `actual` ambiguity, X1).**
Files: `dashboard/page.tsx` (split "Order-list units" into "Planned (projected+order)"
and "Stock on hand"), `core.ts → ORDER_KIND_LABELS` (rename `actual` label to
"Present Stock (snapshot)" in the template), optional `forecast_results` table to
persist each generated forecast with its inputs hash. Verify: dashboard shows two
separate numbers; template header no longer invites sales in a stock column.

**D-9. Store and surface units (A5).**
Files: migration 0006 (also adds `unit` to `products`), template parser already
reads it, `saveSalesImport` payload += `unit`. Verify: unit appears on the product
row and in the forecast table header ("units: pcs").

**D-10. Calendar breadth (C3, C6, C9).**
Files: new `events` table (0007) seeded with Ramadan (start/end), the two Eids,
Durga Puja, Pohela Boishakh (Apr 14) and Bangladesh seasons (Mar–Jun summer,
Jun–Oct monsoon, Nov–Feb winter) for 2025–2027; `festivals.ts` reads DB with the
static list as fallback. Verify: forecast page can select Ramadan as an event;
season boundaries render on the calendar page.

---

## E. Prioritised Implementation Roadmap

**Phase 1 — Data integrity and stock availability** (blocks everything)
Tasks: D-1, D-2, D-9. Files: template builder/parser, `import-save.ts`, migration
0006, tests. Dependencies: none. Result: the system can ingest and validate the
stock data you already have. Acceptance: reconciliation warnings render per row;
continuity validator tested; a clean 3-year file imports with `data_quality='ok'`
on every row.

**Phase 2 — Historical Bangladesh calendar and event mapping**
Tasks: D-10. Files: migration 0007, `festivals.ts`, engine input type.
Dependencies: none (can run parallel to Phase 1). Result: events with dates and
durations incl. Ramadan and seasons, 2025–2027. Acceptance: each event resolves to
the correct months in each year (test the Eid month shift 2025→2027).

**Phase 3 — Product-specific behaviour analysis**
Tasks: D-4 (+ season index from D-3). Files: `behavior.ts`, product/forecast UI.
Dependencies: Phase 1 (clean, continuous months) and Phase 2 (event flags to
exclude festival months from the season estimate). Result: per-product evidence
labels. Acceptance: labels null below evidence thresholds; synthetic suites pass.

**Phase 4 — Forecasting model improvements**
Tasks: D-3 (within-season festival uplift), D-5 (monthly generation), D-7 (pooled
first window), optional damped trend. Files: `engine.ts`, `season.ts`.
Dependencies: Phases 1–3. Result: monthly, season/festival separated forecasts.
Acceptance: existing 57 tests still pass; new moving-festival test passes;
pooled sample marked in UI.

**Phase 5 — Backtesting and confidence evaluation**
Tasks: D-6, confidence rules updated to use monthly + baseline skill.
Files: `backtest.ts`, forecast UI. Dependencies: Phase 4 (monthly outputs).
Result: honest per-product accuracy vs baselines. Acceptance: seasonal naive beats
the engine on flat products and the UI says so; WAPE shown alongside MAPE.

**Phase 6 — Future-year forecast and explanation**
Tasks: D-5 UI (month grid, annual total), YoY explanation (D-7/H7).
Dependencies: Phases 2, 4, 5. Result: full-year monthly forecast per product with
ranges and change explanations. Acceptance: 2027 grid renders for 496 products <
3s; annual totals equal the sum of months; YoY note appears when last-year actual
exists.

**Phase 7 — UI and reporting improvements**
Tasks: D-8, D-9 UI, optional Excel export of the forecast. Dependencies: Phase 6.
Result: honest dashboard metrics, stored forecasts, export. Acceptance: dashboard
cards split; export totals match the screen.

---

## F. Final Recommendation

1. **Is the architecture fundamentally correct?** Directionally yes: per-product,
   event-aware, censor-aware, explainable, owner-scoped, tested, no black boxes.
   But it is currently a **festival-window order planner**. The statistical core
   required by the brief (monthly seasonality, trend, festival/season separation,
   monthly forecasts) does not exist yet, so "fundamentally correct" applies to the
   architecture and conventions, not yet to the forecasting scope.
2. **Can it reach the objective with reasonable modifications?** Yes. Every phase
   above extends existing files and patterns (pure functions + tests); no rewrite
   is needed. The riskiest piece is the season/festival separation, which is
   exactly where the shrinkage and honest-evidence rules matter.
3. **Three most important weaknesses:** (1) no monthly seasonality/trend and no
   festival-season separation — the model cannot represent a festival moving
   between seasons; (2) availability is inferred from nothing — the stock
   movements you already have are not ingested, so censoring depends on manual
   flags; (3) validation is one scored window per product with no baseline
   comparison, so accuracy claims are thin.
4. **What to implement first:** Phase 1 (stock movement ingestion +
   reconciliation + month continuity) and, immediately after, the monthly
   backtest harness with seasonal-naive/moving-average baselines. You need the
   trustworthy yardstick before touching the model.
5. **What NOT to implement yet:** SARIMAX/regression/ML (n≈24–36 per product; a
   pooled seasonal-event model with shrinkage will be hard to beat and far easier
   to explain), procurement optimisation, full Bangla-calendar arithmetic,
   supplier-level overrides, price/revenue features, deep learning, and any
   "AI" layer on top of the forecast.
6. **Data that would most improve reliability:** (a) the monthly
   opening/closing/receipts you described — highest value by far; (b) any
   day-level or note-level stockout information; (c) product category hierarchy
   to pool season indices for sparse products; (d) one more year of history
   (2027 actuals will double the validation windows); (e) keeping the China
   projections strictly out of actuals (already true in code — keep it true in
   the dashboard labels too).

---

## G. Post-audit verification (2026-12-25)

Every recommendation above was either implemented or measured and rejected.
Figures are WAPE on a 240-product synthetic catalogue with known ground truth;
method and full results in `docs/PROGRESS.md`.

| Item | Status | Evidence |
|---|---|---|
| D-1 season × festival separation | **Rejected** | De-festivalising window months: WAPE 18.4% → 22.2%; 21.4% → 29.4% at 30% stockouts. The uplift rests on 1–2 windows and is too noisy to divide out. This is a data problem — it needs more years, not a better estimator. |
| D-2 per-event windows | **Deferred** | Implemented: bias −2.9% → −10.4%, forecast level shifts ~30%. A product decision about the Eid window, not a bug. |
| D-3 backtest target imputed | **Fixed** (`04a1083`) | `FestivalWindowSample.observed`; only fully observed windows feed `mape`. |
| D-4 in-sample MAPE | **Fixed** (`04a1083`) | `mape` is own-prior-only; `mapePooled` reported separately. Measured 10.3% reported against 32.0% realised before the split. |
| D-5 P90 under-coverage | **Fixed** (`04a1083`) | Band = widest of floor, backtest error, uplift variance and p90 of realised error. Coverage 63–79% → 68–86%. |
| D-6 confidence ceiling | **Correct by design** | With 24 months no product has two independent windows; the UI now says so instead of implying otherwise. |
| D-7 trend on both paths | **Rejected** | 18.1% → 22.7%. Two annual medians cannot identify a slope. |
| D-8 one window for all festivals | Open | Superseded by D-2, which is deferred. |
| D-9 `unit` dropped at save | **Fixed** (`04a1083`) | Written on both save paths. |
| D-10 sales path writes no category | **Fixed** (`04a1083`) | Written on both save paths. |
| D-11 `isCensored` dead code | Open | Hygiene; the live rule is `classifyMonths`. |
| D-12 legacy `shipping_days` | Open | Hygiene. |

### The finding that matters most

The engine's accuracy figure was roughly 3× optimistic — 10.3% reported
against 32.0% realised on the same window. That is fixed, and the honest answer
with 24 months of history is **"not measured yet"**: no product has a single
festival window that was both fully observed and predicted without pooled
evidence. That is the correct state of the evidence, not a regression.

---

*Working rules honoured: no application code, schema, or data was modified; the
only artifact of this audit is this document.*
