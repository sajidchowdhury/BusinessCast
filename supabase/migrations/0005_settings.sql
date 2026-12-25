-- ============================================================
-- BusinessCast migration 0005: forecast and timeline settings
-- ============================================================
-- One row per business. The forecast reads safety-stock days, the festival
-- window and growth; the timeline reads the production/shipping/customs and
-- stock-ready days plus the deposit percent. Festival dates are editable so
-- the 2027 plan can follow the official moon sighting.
-- ============================================================

create table if not exists public.business_settings (
  owner_id uuid primary key references auth.users (id) on delete cascade,
  safety_stock_days integer not null default 15 check (safety_stock_days >= 0),
  festival_window_days integer not null default 60 check (festival_window_days between 7 and 120),
  growth_percent numeric(5, 2) not null default 0 check (growth_percent between -50 and 100),
  stock_ready_days integer not null default 14 check (stock_ready_days >= 0),
  production_days integer not null default 30 check (production_days >= 0),
  shipping_days integer not null default 20 check (shipping_days >= 0),
  customs_days integer not null default 7 check (customs_days >= 0),
  deposit_percent numeric(5, 2) not null default 30 check (deposit_percent between 0 and 100),
  eid_fitr_date date not null default '2027-03-10',
  eid_azha_date date not null default '2027-05-17',
  durga_puja_date date not null default '2027-10-08',
  updated_at timestamptz not null default now()
);

comment on table public.business_settings is
  'Per-business forecast and lead-time settings. Defaults match the build guide.';

drop trigger if exists business_settings_set_updated_at on public.business_settings;
create trigger business_settings_set_updated_at
  before update on public.business_settings
  for each row execute function public.set_updated_at();

alter table public.business_settings enable row level security;

drop policy if exists "business_settings_all_own" on public.business_settings;
create policy "business_settings_all_own" on public.business_settings
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- The browser saves as the authenticated role; some projects need the grant
-- spelled out (see migration 0003).
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.business_settings to authenticated;
