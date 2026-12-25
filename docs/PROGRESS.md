# PROGRESS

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
