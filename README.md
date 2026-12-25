# BusinessCast — Festival Sales Planner

> Festival sales and import planner for a Bangladesh business that buys from
> China. Upload monthly sales and order lists, forecast demand per festival
> (Eid-ul-Fitr, Eid-ul-Azha, Durga Puja), and work backwards from each
> festival to order dates, shipment dates and investment needs.

Built step by step with Claude Code following the build guide.

## Status

| Step | Feature | Status |
|------|---------|--------|
| 0 | Specification (docs/SPEC.md) | Draft written |
| 1 | Login + business setup + RLS | Done |
| 2 | Excel import (sales + order list) | Done — wizard, validation, duplicates, undo, idempotent re-import |
| 3 | Products and dashboard | Done |
| 4 | Calendars and settings | Done |
| 5 | Forecast | Done — censor-aware, season × festival, honest backtest |
| 6 | Order and money timeline | Done |
| 7 | Marketing panel | Not built (out of scope for prediction) |
| 8 | AI assistant | Not built (out of scope for prediction) |
| 9 | Launch | Not started |

236 tests pass, `tsc --noEmit` is clean, migrations 0001–0011 are present.
Migrations 0006–0011 must be run by hand in the Supabase SQL editor.


## Accuracy, measured

On 2026-12-25 the engine was measured against known ground truth: the real
`computeForecast()` was run on a 240-product synthetic catalogue (three tiers,
Poisson demand, 15% stock-constrained months) and its Eid-ul-Fitr 2027 forecast
was compared with the demand that had actually been generated. Method and full
results are in `docs/PROGRESS.md`.

| History | WAPE, whole catalogue | WAPE, top 20% of products | WAPE, tail |
|---|---|---|---|
| 12 months | 28.4% | 27.3% | 40.8% |
| 24 months, no stock columns | 18.1% | 15.3% | 49.5% |
| 24 months + stock columns | 18.4% | 16.8% | 51.5% |
| 36 months + stock columns | 15.3% | 14.0% | 42.5% |

Two things to take from that table. The stock columns are what make the model
beat the alternative: without them the engine **loses** to copying last year's
window (18.1% vs 14.6%), with them it wins (18.4% vs 19.5%). And the tail stays
at 40–50% at every history length — the model is for the top of the catalogue,
not all of it.

The Forecast page shows **"not measured yet"** until a product has one festival
window that was fully observed *and* predicted from its own earlier windows.
That is deliberate. The previous backtest reported 10.3% where the realised
error on the same window was 32.0%.

## Next

The model is not the bottleneck; the data is. In order: current stock, monthly
closing stock, a third year of sales, real purchase orders, then product
category. `docs/PROGRESS.md` has the checklist and the measured effect of each.

## Quick start

```bash
git clone https://github.com/sajidchowdhury/BusinessCast.git
cd BusinessCast
npm install
cp .env.example .env.local   # then fill in your Supabase URL + anon key
npm run dev
```

Open http://localhost:3000. Full setup instructions (creating the Supabase
project and running the SQL) are in **docs/SUPABASE_SETUP.md**.

### Build error: "Can't resolve 'xlsx'"

The Excel parser is a runtime dependency. After pulling this repository, run:

```bash
npm install          # installs xlsx and its dependencies from package-lock.json
rm -rf .next         # clears Turbopack's old module-resolution cache
npm run dev
```

If you deploy on Vercel, make sure the build uses `npm install` (the default)
so `dependencies` from `package.json` are installed before `next build`.

## Import templates

Purchase orders have their own sheet and template — three filled examples
(ordered, shipped, received) plus a README explaining every column:

[BusinessCast_Purchase_Orders_Template.xlsx](public/templates/BusinessCast_Purchase_Orders_Template.xlsx)

Upload it from the Dashboard, under **Purchase orders (China shipments)**.

## Clean import template

The original Excel files are complicated (paired Total rows, repeated headers,
section titles). If you prefer, use the clean template:

[BusinessCast_Import_Template.xlsx](public/templates/BusinessCast_Import_Template.xlsx)

It has one row per product per month, fixed headers, and a README sheet. Fill
`Products`, `Sales`, `Orders` and (optionally) `Stockouts`, then upload the
file in the dashboard's Sales and Orders boxes. The original files still work.

## Test that user data is isolated

1. Open the app in a normal browser window, create account A, complete the
   business setup form.
2. Open a private/incognito window, create account B, complete its business
   setup.
3. Sign out of B, sign in as A: A still sees only A's business. This works
   because `businesses` has row-level security (`owner_id = auth.uid()`).

## Structure

```
BusinessCast/
├── CLAUDE.md                     # rules Claude Code reads every session
├── docs/
│   ├── SPEC.md                   # one short section per feature
│   ├── PROGRESS.md               # forecasting status and measured accuracy
│   ├── PERFORMANCE_UX_BACKLOG.md # what is slow, what is missing, what is next
│   └── SUPABASE_SETUP.md         # exact Supabase console steps
├── supabase/migrations/          # SQL with RLS, run in Supabase SQL editor
├── src/
│   ├── app/
│   │   ├── login/                # sign in + create account
│   │   ├── business-setup/       # name, category, currency, supplier countries
│   │   ├── dashboard/            # import hub and history + undo
│   │   └── auth/callback/        # email confirmation code exchange
│   ├── components/dashboard/     # upload wizard and import history
│   ├── lib/import/               # pure Excel parsers, duplicate rules, save planning
│   ├── lib/supabase/             # browser/server clients + env checks
│   └── proxy.ts                  # session refresh + route protection (Next 16)
└── data/                         # your Excel files - gitignored, never uploaded
```

## Performance

The dashboard is an import hub and makes **one** query. It used to sum every
sales and order row on each request (~30 round trips), which is why it was slow.
Products pages 50 at a time and fetches sales rows only for the visible page.
Forecast and Planner store their results in a cache and read 50 rows at a time,
rebuilding only after an import or a settings change. Details in
[docs/PERFORMANCE_UX_BACKLOG.md](docs/PERFORMANCE_UX_BACKLOG.md).

## Rules baked into this project

- All totals, forecasts and dates are plain code, never AI.
- Every table has owner scoping and row-level security.
- Holidays, lead times and percentages will be editable settings.
- Your `data/` folder is gitignored; sales files never go to GitHub.
