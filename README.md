# BusinessCast — Festival Sales Planner

> Festival sales and import planner for a Bangladesh business that buys from
> China. Upload monthly sales and order lists, forecast demand per festival
> (Eid-ul-Fitr, Eid-ul-Azha, Durga Puja), and work backwards from each
> festival to order dates, shipment dates and investment needs.

Built step by step with Claude Code following the build guide.

## Status

| Step | Feature | Status |
|------|---------|--------|
| 0 | Specification (docs/SPEC.md) | Draft written, Q&A pending |
| 1 | Login + business setup + RLS | Done |
| 2 | Excel import (sales + order list) | Done — wizard, validation, duplicates, undo, RLS migration 0002 |
| 3 | Products and dashboard | Not started |
| 4 | Calendars and settings | Not started |
| 5 | Forecast | Not started |
| 6 | Order and money timeline | Not started |
| 7 | Marketing panel | Not started |
| 8 | AI assistant | Not started |
| 9 | Launch | Not started |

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
│   ├── PROGRESS.md               # current status (max 10 lines)
│   └── SUPABASE_SETUP.md         # exact Supabase console steps
├── supabase/migrations/          # SQL with RLS, run in Supabase SQL editor
├── src/
│   ├── app/
│   │   ├── login/                # sign in + create account
│   │   ├── business-setup/       # name, category, currency, supplier countries
│   │   ├── dashboard/            # import hub, live totals, history + undo
│   │   └── auth/callback/        # email confirmation code exchange
│   ├── components/dashboard/     # upload wizard, animated numbers, import history
│   ├── lib/import/               # pure Excel parsers, duplicate rules, save planning
│   ├── lib/supabase/             # browser/server clients + env checks
│   └── proxy.ts                  # session refresh + route protection (Next 16)
└── data/                         # your Excel files - gitignored, never uploaded
```

## Rules baked into this project

- All totals, forecasts and dates are plain code, never AI.
- Every table has owner scoping and row-level security.
- Holidays, lead times and percentages will be editable settings.
- Your `data/` folder is gitignored; sales files never go to GitHub.
