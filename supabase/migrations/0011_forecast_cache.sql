-- ============================================================
-- BusinessCast migration 0011: forecast cache
-- ============================================================
-- The Forecast screen computed a forecast for every product on every request:
-- ~12k sales rows fetched over ~13 round trips, then 496 forecasts built in
-- memory before the page could render. That made it the slowest screen in the
-- app, and it got slower with every month of history.
--
-- This table stores the computed result per (owner, festival, product). The
-- page reads a page of 50 rows from here and recomputes only when the
-- underlying data changed: source_import_id tracks the newest sales import,
-- settings_key tracks the settings and calendar dates the forecast depends on.
--
-- result holds the whole ForecastResult as JSON so the "Why?" breakdown stays
-- available without recomputing.
--
-- Run this in the Supabase SQL editor. It is idempotent.
-- ============================================================

create table if not exists public.forecast_cache (
  owner_id uuid not null references auth.users (id) on delete cascade,
  festival_kind text not null,
  festival_date date not null,
  product_id uuid not null references public.products (id) on delete cascade,
  product_name text not null,
  product_code text,
  base_demand numeric not null default 0,
  forecast numeric not null default 0,
  low numeric not null default 0,
  high numeric not null default 0,
  order_qty numeric not null default 0,
  investment numeric,
  confidence text not null,
  mape numeric,
  mape_pooled numeric,
  scored_windows integer not null default 0,
  history_months integer not null default 0,
  censored_months integer not null default 0,
  result jsonb not null,
  source_import_id uuid,
  settings_key text not null,
  computed_at timestamptz not null default now(),
  primary key (owner_id, festival_kind, festival_date, product_id)
);

comment on table public.forecast_cache is
  'Computed festival forecasts per product. Recomputed when the newest sales import or the forecast settings change; read 50 rows at a time by the Forecast screen.';

comment on column public.forecast_cache.result is
  'The full ForecastResult as JSON, so the Why? breakdown is available without recomputing.';

comment on column public.forecast_cache.source_import_id is
  'Newest sales import id when this row was computed. A different value means the cache is stale.';

comment on column public.forecast_cache.settings_key is
  'Settings and calendar dates the forecast depends on. Any change invalidates the row.';

-- The screen sorts by order quantity and pages through it.
create index if not exists forecast_cache_page_idx
  on public.forecast_cache (owner_id, festival_kind, festival_date, order_qty desc);

create index if not exists forecast_cache_name_idx
  on public.forecast_cache (owner_id, product_name);

alter table public.forecast_cache enable row level security;

drop policy if exists "forecast_cache_all_own" on public.forecast_cache;
create policy "forecast_cache_all_own" on public.forecast_cache
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.forecast_cache to authenticated;
