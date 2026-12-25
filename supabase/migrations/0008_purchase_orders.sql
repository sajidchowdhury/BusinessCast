-- ============================================================
-- BusinessCast migration 0008: purchase orders (China shipments)
-- ============================================================
-- Phase 2 of the festival roadmap. Every China order becomes a record with
-- dates and a transport mode, so the tool knows what is in transit and can
-- learn real lead times.
--
-- STRICT RULE (roadmap input 5): a purchase order is NEVER demand. China
-- quantities never touch the demand forecast; they only feed
--   - in-transit stock: open POs (ordered/shipped) with an ETA on or before
--     the festival date, via src/lib/forecast/in-transit.ts
--   - lead-time learning: order_date -> received_date compared with the
--     Settings days ("your last 5 sea orders averaged 38 days, setting: 35").
--
-- Also: business_settings gains sea_shipping_days / air_shipping_days as the
-- baseline the lead-time report compares against.
-- ============================================================

create table if not exists public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete cascade,
  ref text,
  order_date date not null,
  qty integer not null check (qty >= 0),
  mode text check (mode in ('sea', 'air')),
  ship_date date,
  eta_date date,
  received_date date,
  status text not null default 'ordered'
    check (status in ('ordered', 'shipped', 'received', 'cancelled')),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.purchase_orders is
  'China purchase orders. Never demand: only in-transit stock (open POs with an ETA) and lead-time learning (order_date to received_date).';

comment on column public.purchase_orders.ref is
  'The owner own reference (invoice / PO number). One PO per ref per owner; a blank ref is a quick manual entry and may repeat.';
comment on column public.purchase_orders.qty is
  'Units ordered. China quantities are never used as demand.';
comment on column public.purchase_orders.mode is
  'sea or air; blank when not known yet.';
comment on column public.purchase_orders.eta_date is
  'Expected arrival in Bangladesh. In-transit stock counts open POs whose ETA is on or before the forecast date.';
comment on column public.purchase_orders.status is
  'ordered = placed; shipped = on the water/air; received = on the shelf (already inside current stock); cancelled = never arrives.';

create index if not exists purchase_orders_owner_idx
  on public.purchase_orders (owner_id);

create index if not exists purchase_orders_owner_eta_idx
  on public.purchase_orders (owner_id, eta_date);

-- One PO per reference per owner. Blank refs (manual quick entries) are
-- exempt: they are their own event and may repeat.
create unique index if not exists purchase_orders_owner_ref_uidx
  on public.purchase_orders (owner_id, ref)
  where ref is not null and ref <> '';

drop trigger if exists purchase_orders_set_updated_at on public.purchase_orders;
create trigger purchase_orders_set_updated_at
  before update on public.purchase_orders
  for each row execute function public.set_updated_at();

-- ---------- Row-level security: owner-only, same as every table ----------
alter table public.purchase_orders enable row level security;

drop policy if exists "purchase_orders_all_own" on public.purchase_orders;
create policy "purchase_orders_all_own" on public.purchase_orders
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- The browser saves as the authenticated role (see migration 0003).
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.purchase_orders to authenticated;

-- ---------- Sea / air lead-time assumptions (report baseline) ----------
alter table public.business_settings
  add column if not exists sea_shipping_days integer not null default 35
    check (sea_shipping_days >= 0);

alter table public.business_settings
  add column if not exists air_shipping_days integer not null default 7
    check (air_shipping_days >= 0);

comment on column public.business_settings.sea_shipping_days is
  'Assumed China-to-Bangladesh sea days; the baseline the PO lead-time report compares against. Reporting never overwrites it.';
comment on column public.business_settings.air_shipping_days is
  'Assumed China-to-Bangladesh air days; the baseline the PO lead-time report compares against. Reporting never overwrites it.';
