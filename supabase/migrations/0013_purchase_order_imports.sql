-- ============================================================
-- BusinessCast migration 0013: purchase-order imports
-- ============================================================
-- Purchase orders could only be typed in one row at a time. They can now be
-- imported from an Excel sheet, which needs two small schema changes:
--
--   * imports.kind must accept 'purchases' so the import appears in the
--     history list and can be undone like a sales or orders import.
--   * purchase_orders.import_id records which import created each row, so
--     undo deletes exactly that import's POs and nothing else. Manual entries
--     keep NULL.
--
-- Run this in the Supabase SQL editor. It is idempotent.
-- ============================================================

alter table public.imports drop constraint if exists imports_kind_check;
alter table public.imports
  add constraint imports_kind_check check (kind in ('sales', 'orders', 'purchases'));

alter table public.purchase_orders
  add column if not exists import_id uuid references public.imports (id) on delete set null;

comment on column public.purchase_orders.import_id is
  'The import that created this row, so undo removes exactly that import. NULL for manual entries.';

create index if not exists purchase_orders_import_idx
  on public.purchase_orders (import_id);

-- A re-import of the same ref replaces the older row instead of duplicating it.
create index if not exists purchase_orders_owner_ref_idx
  on public.purchase_orders (owner_id, ref);
