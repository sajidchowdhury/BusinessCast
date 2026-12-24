# PROGRESS

- Step 2 (Excel import): done. Upload wizard on the dashboard for both
  files: column mapping, preview with per-row validation reasons, file-total
  sanity check (sales grand total must equal 1,359,613), duplicate groups
  with keep/skip decision, animated save progress, import history with undo.
  Replace-by-(product,month) semantics make re-uploads idempotent. New
  migration 0002: products, sales_rows, order_rows, imports (all RLS
  owner-only). Parsers are pure code with 22 vitest tests, including
  real-file sanity (496 products / 1,359,613 units / 108 order products).
- Auth hardening (step 1): done. Confirm password, friendly errors,
  PKCE callback hardening, proxy.ts per Next 16, logout everywhere.
- Step 0 (SPEC Q&A): draft spec written, 10 questions pending.
- Next: run migration 0002 in Supabase, import the real files, then Step 3
  (product pages + ABC ranking).
