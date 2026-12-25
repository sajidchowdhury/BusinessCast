-- ============================================================
-- BusinessCast migration 0010: per-product units sold
-- ============================================================
-- The Products screen ranked the catalogue by fetching every sales row
-- (496 products x 24 months = ~12k rows over ~13 round trips) and summing
-- them in code. That made the page the slowest in the app.
--
-- units_sold is maintained by a trigger on sales_rows, so the ranking needs
-- one small query over products instead. The trigger recomputes only the
-- affected product (a sum over ~24 rows), so bulk imports stay fast.
--
-- Run this in the Supabase SQL editor. It is idempotent.
-- ============================================================

alter table public.products
  add column if not exists units_sold numeric not null default 0;

comment on column public.products.units_sold is
  'Sum of sales_rows.qty for this product. Maintained by trigger; do not edit by hand.';

-- Backfill once, for databases that already have sales rows.
update public.products p
set units_sold = coalesce(
  (select sum(s.qty) from public.sales_rows s where s.product_id = p.id),
  0
);

create or replace function public.refresh_product_units_sold()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  affected uuid;
begin
  if tg_op = 'DELETE' then
    affected := old.product_id;
  else
    affected := new.product_id;
  end if;

  update public.products
  set units_sold = coalesce(
    (select sum(s.qty) from public.sales_rows s where s.product_id = affected),
    0
  )
  where id = affected;

  -- An UPDATE that moves a row to another product must refresh both sides.
  if tg_op = 'UPDATE' and new.product_id is distinct from old.product_id then
    update public.products
    set units_sold = coalesce(
      (select sum(s.qty) from public.sales_rows s where s.product_id = old.product_id),
      0
    )
    where id = old.product_id;
  end if;

  return null;
end;
$$;

drop trigger if exists sales_rows_units_sold on public.sales_rows;
create trigger sales_rows_units_sold
  after insert or update of product_id, qty or delete on public.sales_rows
  for each row execute function public.refresh_product_units_sold();

-- Ranking reads products ordered by units_sold, newest first.
create index if not exists products_units_sold_idx
  on public.products (owner_id, units_sold desc);
