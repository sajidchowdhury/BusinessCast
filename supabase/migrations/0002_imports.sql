-- ============================================================
-- BusinessCast migration 0002: products, sales rows, order rows,
-- import history. Run in the Supabase SQL Editor (see
-- docs/SUPABASE_SETUP.md). Rule from CLAUDE.md: every table has
-- owner scoping and row-level security.
--
-- Note vs SPEC draft: SPEC listed sales, orders, product_links,
-- imports. Implemented as products (one row per product, reused
-- across both files, which replaces product_links) + sales_rows
-- + order_rows + imports.
-- ============================================================

-- ---------- products ----------
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  pic_no text,
  code text,                 -- product code from the sales file Total row
  category text,             -- order-file sheet name
  price_range text,          -- High / Mid / Low
  cp numeric(12, 2),
  supplier text,
  source text not null default 'sales' check (source in ('sales', 'orders')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.products is
  'One row per product. Sales and order imports link to the same row when pic/name match.';

create index if not exists products_owner_idx on public.products (owner_id);
create index if not exists products_code_idx on public.products (owner_id, code);
create index if not exists products_pic_idx on public.products (owner_id, pic_no);

drop trigger if exists products_set_updated_at on public.products;
create trigger products_set_updated_at
  before update on public.products
  for each row execute function public.set_updated_at();

-- ---------- sales_rows: one row per product per month ----------
create table if not exists public.sales_rows (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete cascade,
  month date not null,
  qty integer not null check (qty >= 0),
  import_id uuid not null,
  created_at timestamptz not null default now()
);

create index if not exists sales_rows_owner_month_idx on public.sales_rows (owner_id, month);
create index if not exists sales_rows_product_idx on public.sales_rows (product_id);
create index if not exists sales_rows_import_idx on public.sales_rows (import_id);

-- ---------- order_rows: projected / order / will_receive / actual ----------
create table if not exists public.order_rows (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete cascade,
  kind text not null check (kind in ('projected', 'order', 'will_receive', 'actual')),
  month date not null,
  qty integer not null check (qty >= 0),
  import_id uuid not null,
  created_at timestamptz not null default now()
);

create index if not exists order_rows_owner_month_idx on public.order_rows (owner_id, month);
create index if not exists order_rows_product_idx on public.order_rows (product_id, kind);
create index if not exists order_rows_import_idx on public.order_rows (import_id);

-- ---------- imports: history, idempotency (file hash), undo ----------
create table if not exists public.imports (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('sales', 'orders')),
  file_name text not null,
  file_hash text not null,
  sheets text,
  rows_ok integer not null default 0,
  rows_skipped integer not null default 0,
  total_units numeric not null default 0,
  created_at timestamptz not null default now(),
  undone_at timestamptz
);

create index if not exists imports_owner_idx on public.imports (owner_id, created_at desc);
create index if not exists imports_hash_idx on public.imports (owner_id, file_hash);

-- ------------------------------------------------------------
-- Row-level security: every table is owner-only, same as 0001.
-- ------------------------------------------------------------
alter table public.products enable row level security;
alter table public.sales_rows enable row level security;
alter table public.order_rows enable row level security;
alter table public.imports enable row level security;

drop policy if exists "products_all_own" on public.products;
create policy "products_all_own" on public.products
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists "sales_rows_all_own" on public.sales_rows;
create policy "sales_rows_all_own" on public.sales_rows
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists "order_rows_all_own" on public.order_rows;
create policy "order_rows_all_own" on public.order_rows
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists "imports_all_own" on public.imports;
create policy "imports_all_own" on public.imports
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());
