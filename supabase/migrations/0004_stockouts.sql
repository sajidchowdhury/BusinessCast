-- ============================================================
-- BusinessCast migration 0004: stockout flags on sales rows
-- ============================================================
-- The forecast must distinguish observed sales from demand. A month is
-- censored when the product was out of stock, so the clean import template
-- can carry a stock snapshot and an explicit stockout flag per product-month.
-- Both columns are optional; existing rows keep stockout = false.

alter table public.sales_rows
  add column if not exists stock_on_hand integer;

alter table public.sales_rows
  add column if not exists stockout boolean not null default false;

comment on column public.sales_rows.stock_on_hand is
  'Units on hand at the end of the month, when the file provides it.';
comment on column public.sales_rows.stockout is
  'True when the product ran out of stock that month; the forecast treats the month as censored demand.';
