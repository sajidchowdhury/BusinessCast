-- ============================================================
-- BusinessCast migration 0001: businesses + row-level security
-- Run this in the Supabase SQL Editor (see docs/SUPABASE_SETUP.md).
-- Rule from CLAUDE.md: every table has business/owner scoping and RLS.
-- ============================================================

create table if not exists public.businesses (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  category text not null default 'Other',
  currency text not null default 'BDT',
  supplier_countries text[] not null default '{China}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.businesses is
  'One business profile per owner account (v1 is single-business).';

create index if not exists businesses_owner_id_idx on public.businesses (owner_id);

-- Keep updated_at fresh on every update.
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists businesses_set_updated_at on public.businesses;
create trigger businesses_set_updated_at
  before update on public.businesses
  for each row execute function public.set_updated_at();

-- ------------------------------------------------------------
-- Row-level security: a user can only ever see and touch their
-- own business row. This is what makes two test users isolated.
-- ------------------------------------------------------------
alter table public.businesses enable row level security;

drop policy if exists "businesses_select_own" on public.businesses;
create policy "businesses_select_own"
  on public.businesses for select
  using (owner_id = auth.uid());

drop policy if exists "businesses_insert_own" on public.businesses;
create policy "businesses_insert_own"
  on public.businesses for insert
  with check (owner_id = auth.uid());

drop policy if exists "businesses_update_own" on public.businesses;
create policy "businesses_update_own"
  on public.businesses for update
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

drop policy if exists "businesses_delete_own" on public.businesses;
create policy "businesses_delete_own"
  on public.businesses for delete
  using (owner_id = auth.uid());
