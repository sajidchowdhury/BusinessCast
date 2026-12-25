-- ============================================================
-- BusinessCast migration 0006: stock movements and current stock
-- ============================================================
-- Phase 1 of the festival roadmap. The monthly stock data the owner keeps
-- (opening stock, received, closing stock per product per month) could not
-- be stored before: sales_rows only had the stock_on_hand snapshot from 0004.
--
-- Columns added to sales_rows:
--   opening_stock     units on hand at the start of the month
--   stock_received    units received from China during the month
--   closing_stock     units on hand at the end of the month (same meaning as
--                     stock_on_hand; both are kept so nothing breaks)
--   other_adjustments shrinkage, gifts, corrections — the reconciliation's
--                     escape hatch; defaults to 0
--   data_quality      'ok'            no stock data to check
--                     'reconciles'    closing = opening + received - sales + adjustments
--                     'discrepancy'  the arithmetic does not balance; the row is
--                                    stored as-is, never silently corrected
--                     'missing'      month filled in by the continuity validator;
--                                    demand was NOT observed
--
-- Also: products.unit (audit A5 — units were read then discarded) and the
-- stock_snapshots table for "opening stock now" with an as-of date.
-- ============================================================

alter table public.sales_rows
  add column if not exists opening_stock integer;

alter table public.sales_rows
  add column if not exists stock_received integer;

alter table public.sales_rows
  add column if not exists closing_stock integer;

alter table public.sales_rows
  add column if not exists other_adjustments integer not null default 0;

alter table public.sales_rows
  add column if not exists data_quality text not null default 'ok'
    check (data_quality in ('ok', 'reconciles', 'discrepancy', 'missing'));

comment on column public.sales_rows.opening_stock is
  'Units on hand at the start of the month, when the file provides it.';
comment on column public.sales_rows.stock_received is
  'Units received from purchases during the month.';
comment on column public.sales_rows.closing_stock is
  'Units on hand at the end of the month. Mirrors stock_on_hand when only one was provided.';
comment on column public.sales_rows.other_adjustments is
  'Shrinkage/corrections so the reconciliation can balance: closing = opening + received - sales + adjustments.';
comment on column public.sales_rows.data_quality is
  'ok = no stock data to check; reconciles = arithmetic balances; discrepancy = does not balance, stored as-is; missing = synthesized by the continuity validator, demand not observed.';

alter table public.products
  add column if not exists unit text;

comment on column public.products.unit is
  'Measurement unit (pcs, kg, set...). Read from imports; without it "100" is ambiguous.';

-- ---------- stock_snapshots: "opening stock now" ----------
create table if not exists public.stock_snapshots (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete cascade,
  qty integer not null check (qty >= 0),
  as_of_date date not null,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, product_id)
);

comment on table public.stock_snapshots is
  'The stock count as of a date — "opening stock now". One row per product; the latest count replaces the previous one.';

create index if not exists stock_snapshots_owner_idx
  on public.stock_snapshots (owner_id);

drop trigger if exists stock_snapshots_set_updated_at on public.stock_snapshots;
create trigger stock_snapshots_set_updated_at
  before update on public.stock_snapshots
  for each row execute function public.set_updated_at();

-- ---------- Row-level security: owner-only, same as every table ----------
alter table public.stock_snapshots enable row level security;

drop policy if exists "stock_snapshots_all_own" on public.stock_snapshots;
create policy "stock_snapshots_all_own" on public.stock_snapshots
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- The browser saves as the authenticated role (see migration 0003).
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.stock_snapshots to authenticated;
