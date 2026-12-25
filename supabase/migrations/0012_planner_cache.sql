-- ============================================================
-- BusinessCast migration 0012: planner cache
-- ============================================================
-- The Planner screen recomputed two expensive things on every request:
--   * the forecast for every product (same as the Forecast screen)
--   * a leave-one-festival-out backtest over every product's full history —
--     roughly three times the cost of the live forecast
-- plus the 12k-row sales fetch both of them need.
--
-- forecast_cache gains a `planner` jsonb with the per-product facts the
-- buy sheet needs but the forecast result does not carry (units sold, months
-- observed, censoring and quality counts), so the planner can be built from
-- the cache alone.
--
-- backtest_cache stores the whole BacktestReport per festival.
--
-- Run this in the Supabase SQL editor. It is idempotent.
-- ============================================================

alter table public.forecast_cache
  add column if not exists planner jsonb;

comment on column public.forecast_cache.planner is
  'Per-product facts the buy sheet needs: units sold, months observed, censored months, likely-partial months, quality flags.';

create table if not exists public.backtest_cache (
  owner_id uuid not null references auth.users (id) on delete cascade,
  festival_kind text not null,
  festival_date date not null,
  source_import_id uuid,
  settings_key text not null,
  report jsonb not null,
  computed_at timestamptz not null default now(),
  primary key (owner_id, festival_kind, festival_date)
);

comment on table public.backtest_cache is
  'Leave-one-festival-out backtest per festival. Recomputed when the newest sales import or the forecast settings change.';

alter table public.backtest_cache enable row level security;

drop policy if exists "backtest_cache_all_own" on public.backtest_cache;
create policy "backtest_cache_all_own" on public.backtest_cache
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.backtest_cache to authenticated;
