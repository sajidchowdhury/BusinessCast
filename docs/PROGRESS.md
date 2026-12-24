# PROGRESS

- Step 2 (Excel import): done. Dashboard wizard for both files: column mapping,
  preview with per-row reasons, file-total sanity check (sales 1,359,613),
  duplicate keep/skip, animated save progress, history with undo.
  Re-import replaces only the same (product, month) rows, so totals never
  double; skipped products are excluded from the saved total; an identical
  file warns before saving. Migration 0002: products, sales_rows, order_rows,
  imports (owner-only RLS). 28 vitest tests, including real-file sanity.
- Build fix: `xlsx` is a dependency. After pulling, run `npm install` (or
  `npm ci`) and clear `.next` if Turbopack cached an old resolution.
- Setup fix: migration 0003 grants the `authenticated` role table access.
  Projects with custom default privileges otherwise fail business setup with
  `permission denied for table businesses` (42501); the form now shows the
  real database message instead of "Something went wrong".
- Architecture decision: five connected engines (Event & Holiday, Demand
  Forecasting, Inventory, Logistics, Procurement & Capital) with a lost-sales
  rule from day one — observed sales and demand estimate are separate series,
  and censored months are imputed instead of treated as low demand. Recorded
  in SPEC section 5; no code yet (Step 3/5).
- Auth hardening (step 1): done. Confirm password, friendly errors,
  PKCE callback hardening, proxy.ts per Next 16, logout everywhere.
- Step 0 (SPEC Q&A): draft spec written, 10 questions pending.
- Next: run migration 0003, save the business profile, import both real
  files, check the dashboard totals (sales 1,359,613 units), then Step 3.
