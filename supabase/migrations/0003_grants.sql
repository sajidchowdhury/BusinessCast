-- ============================================================
-- BusinessCast migration 0003: table privileges for the browser role
-- ============================================================
-- Supabase normally grants these automatically when a table is created, but
-- a project with custom default privileges (or tables created by a different
-- role) can leave `authenticated` unable to query its own tables. The browser
-- then sees "permission denied for table businesses" (42501) when it saves
-- the business profile.
--
-- Row-level security is unchanged: these grants only let the authenticated
-- role execute the query at all. The policies in 0001/0002 still decide
-- which rows it can see. The anon role gets no table access because no
-- logged-out page reads these tables.

grant usage on schema public to authenticated;

do $$
begin
  if to_regclass('public.businesses') is not null then
    grant select, insert, update, delete on public.businesses to authenticated;

    -- Also make sure the owner-only policies exist. An older run of 0001 may
    -- predate the insert policy, which fails the first save with
    -- "new row violates row-level security policy".
    drop policy if exists "businesses_select_own" on public.businesses;
    create policy "businesses_select_own" on public.businesses
      for select using (owner_id = auth.uid());
    drop policy if exists "businesses_insert_own" on public.businesses;
    create policy "businesses_insert_own" on public.businesses
      for insert with check (owner_id = auth.uid());
    drop policy if exists "businesses_update_own" on public.businesses;
    create policy "businesses_update_own" on public.businesses
      for update using (owner_id = auth.uid()) with check (owner_id = auth.uid());
    drop policy if exists "businesses_delete_own" on public.businesses;
    create policy "businesses_delete_own" on public.businesses
      for delete using (owner_id = auth.uid());
  end if;
  if to_regclass('public.products') is not null then
    grant select, insert, update, delete on public.products to authenticated;
  end if;
  if to_regclass('public.sales_rows') is not null then
    grant select, insert, update, delete on public.sales_rows to authenticated;
  end if;
  if to_regclass('public.order_rows') is not null then
    grant select, insert, update, delete on public.order_rows to authenticated;
  end if;
  if to_regclass('public.imports') is not null then
    grant select, insert, update, delete on public.imports to authenticated;
  end if;
end $$;

-- Future tables created by the postgres role (for example a later migration)
-- get the same privileges automatically.
alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated;
