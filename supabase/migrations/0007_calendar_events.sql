-- ============================================================
-- BusinessCast migration 0007: calendar events (BD + China)
-- ============================================================
-- Phase 3 of the festival roadmap. One editable calendar covering the
-- running year and the planning year, both countries, real dates and
-- durations:
--   region 'BD'  demand events  (Ramadan, both Eids, Durga Puja, national
--                               days, seasons) — demand_relevant = true
--   region 'CN'  supply events  (Chinese New Year, Golden Weeks,
--                               Mid-Autumn) — supply_relevant = true,
--                               shutdown = true where factories close
--
-- Two kinds of rows live in this table:
--   owner_id IS NULL      global seed rows shipped with the app; readable
--                         by every signed-in user, writable by nobody
--                         through the API (RLS blocks it).
--   owner_id IS NOT NULL  owner overrides and custom events. An owner row
--                         replaces the global rows of the same
--                         (region, kind, calendar year of start_date) —
--                         that bucket is the override key, NOT start_date
--                         alone, because moving a date after moon sighting
--                         IS the edit. Resolved in src/lib/festivals.ts.
--
-- The seed is idempotent: re-running this file refreshes the global rows
-- (on conflict update) and never touches owner rows. Future dates
-- (source 'expected') are astronomy-based; confirm after moon sighting /
-- the State Council announcement — the calendar screen can edit them.
--
-- IMPORTANT (Phase 6 dependency): China shutdown windows are first-class
-- rows (kind 'cny_shutdown', shutdown = true). The sea order deadline for
-- a festival = shutdown start minus production + shipping days.
-- ============================================================

create table if not exists public.calendar_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users (id) on delete cascade,
  region text not null check (region in ('BD', 'CN')),
  kind text not null,
  name text not null,
  start_date date not null,
  end_date date not null,
  demand_relevant boolean not null default false,
  supply_relevant boolean not null default false,
  shutdown boolean not null default false,
  pre_days integer not null default 0 check (pre_days >= 0),
  source text,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint calendar_events_dates check (end_date >= start_date)
);

comment on table public.calendar_events is
  'Festival / shutdown calendar. BD rows are demand events, CN rows are supply events; owner rows (owner_id not null) override the global seed rows of the same (region, kind, year of start_date).';

comment on column public.calendar_events.pre_days is
  'Demand build-up days before start_date. Ramadan-linked events anchor the window at Ramadan start instead of a fixed N days (eid_fitr pre_days ≈ Ramadan length).';
comment on column public.calendar_events.shutdown is
  'true where the relevant factories / offices close: Chinese New Year window, Golden Weeks. Phase 6 orders around these windows.';
comment on column public.calendar_events.source is
  'fixed | announced | expected (astronomy-based — confirm) | estimated. Honesty column: expected dates are editable in the calendar screen.';

create index if not exists calendar_events_owner_idx
  on public.calendar_events (owner_id);
create index if not exists calendar_events_region_start_idx
  on public.calendar_events (region, start_date);

-- Idempotent global seed: one row per (region, kind, start_date).
create unique index if not exists calendar_events_global_uidx
  on public.calendar_events (region, kind, start_date)
  where owner_id is null;

-- One owner edit per occurrence (moving the date replaces the row via the app).
create unique index if not exists calendar_events_owner_uidx
  on public.calendar_events (owner_id, region, kind, start_date)
  where owner_id is not null;

drop trigger if exists calendar_events_set_updated_at on public.calendar_events;
create trigger calendar_events_set_updated_at
  before update on public.calendar_events
  for each row execute function public.set_updated_at();

-- ---------- Row-level security ----------
-- Read: global rows for everyone signed in, own rows for the owner.
-- Write: owner rows only; global rows are untouchable through the API.
alter table public.calendar_events enable row level security;

drop policy if exists "calendar_events_read_global_or_own" on public.calendar_events;
create policy "calendar_events_read_global_or_own" on public.calendar_events
  for select using (owner_id is null or owner_id = auth.uid());

drop policy if exists "calendar_events_insert_own" on public.calendar_events;
create policy "calendar_events_insert_own" on public.calendar_events
  for insert with check (owner_id = auth.uid());

drop policy if exists "calendar_events_update_own" on public.calendar_events;
create policy "calendar_events_update_own" on public.calendar_events
  for update using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

drop policy if exists "calendar_events_delete_own" on public.calendar_events;
create policy "calendar_events_delete_own" on public.calendar_events
  for delete using (owner_id = auth.uid());

-- The browser saves as the authenticated role (see migration 0003).
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.calendar_events to authenticated;

-- ============================================================
-- Seed 2025–2028 (idempotent: re-running refreshes global rows only).
-- Column order below:
--   (region, kind, name, start_date, end_date,
--    demand_relevant, supply_relevant, shutdown, pre_days, source, note)
-- ============================================================
insert into public.calendar_events
  (owner_id, region, kind, name, start_date, end_date,
   demand_relevant, supply_relevant, shutdown, pre_days, source, note)
values
-- ---------------- Bangladesh 2025 ----------------
  (null, 'BD', 'language_martyrs_day', 'Language Martyrs'' Day', '2025-02-21', '2025-02-21', true, false, false, 3, 'fixed', 'Shaheed Dibosh, Feb 21 every year.'),
  (null, 'BD', 'shab_e_barat', 'Shab-e-Barat', '2025-02-15', '2025-02-15', true, false, false, 7, 'announced', 'Night of forgiveness; modest retail bump.'),
  (null, 'BD', 'independence_day', 'Independence Day', '2025-03-26', '2025-03-26', true, false, false, 3, 'fixed', 'Mar 26 every year.'),
  (null, 'BD', 'ramadan', 'Ramadan', '2025-03-02', '2025-03-30', true, false, false, 0, 'announced', 'Fasting month; shopping builds through it. The Eid window starts here, not a fixed N days before Eid.'),
  (null, 'BD', 'eid_fitr', 'Eid-ul-Fitr', '2025-03-31', '2025-04-02', true, false, false, 29, 'announced', 'Biggest sales window of the year; pre_days = days back to Ramadan start, so the window anchors at Ramadan start.'),
  (null, 'BD', 'eid_azha', 'Eid-ul-Azha', '2025-06-07', '2025-06-09', true, false, false, 14, 'announced', 'Qurbani-related demand (cattle markets, clothing).'),
  (null, 'BD', 'pohela_boishakh', 'Pohela Boishakh', '2025-04-14', '2025-04-14', true, false, false, 14, 'fixed', 'Bengali New Year, Apr 14 every year.'),
  (null, 'BD', 'ashura', 'Ashura', '2025-07-06', '2025-07-06', true, false, false, 3, 'announced', '10 Muharram.'),
  (null, 'BD', 'durga_puja', 'Durga Puja', '2025-09-30', '2025-10-02', true, false, false, 14, 'announced', 'Maha Ashtami to Bijoya Dashami; Hindu community demand.'),
  (null, 'BD', 'eid_e_miladunnabi', 'Eid-e-Miladunnabi', '2025-09-05', '2025-09-05', true, false, false, 7, 'announced', '12 Rabi-ul-Awwal.'),
  (null, 'BD', 'lakshmi_puja', 'Lakshmi Puja', '2025-10-06', '2025-10-06', true, false, false, 7, 'announced', 'Ashwin Purnima, one week after Bijoya.'),
  (null, 'BD', 'victory_day', 'Victory Day', '2025-12-16', '2025-12-16', true, false, false, 3, 'fixed', 'Dec 16 every year.'),
  (null, 'BD', 'season', 'Summer', '2025-03-01', '2025-05-31', true, false, false, 0, 'fixed', 'Season marker for season × festival separation (Phase 5). Boundaries approximate and editable.'),
  (null, 'BD', 'season', 'Monsoon', '2025-06-01', '2025-10-31', true, false, false, 0, 'fixed', 'Season marker.'),
  (null, 'BD', 'season', 'Winter', '2025-11-01', '2026-02-28', true, false, false, 0, 'fixed', 'Season marker. Winter spans the new year; keyed by its start year.'),
-- ---------------- Bangladesh 2026 ----------------
  (null, 'BD', 'language_martyrs_day', 'Language Martyrs'' Day', '2026-02-21', '2026-02-21', true, false, false, 3, 'fixed', ''),
  (null, 'BD', 'shab_e_barat', 'Shab-e-Barat', '2026-02-04', '2026-02-04', true, false, false, 7, 'expected', 'Astronomy-based; confirm after moon sighting.'),
  (null, 'BD', 'independence_day', 'Independence Day', '2026-03-26', '2026-03-26', true, false, false, 3, 'fixed', ''),
  (null, 'BD', 'ramadan', 'Ramadan', '2026-02-19', '2026-03-20', true, false, false, 0, 'announced', 'BD calendar: starts Feb 19, 30 fasting days.'),
  (null, 'BD', 'eid_fitr', 'Eid-ul-Fitr', '2026-03-21', '2026-03-23', true, false, false, 30, 'announced', 'Expected Mar 21 after 30 days of Ramadan; window starts at Ramadan start (Feb 19).'),
  (null, 'BD', 'pohela_boishakh', 'Pohela Boishakh', '2026-04-14', '2026-04-14', true, false, false, 14, 'fixed', ''),
  (null, 'BD', 'eid_azha', 'Eid-ul-Azha', '2026-05-27', '2026-05-29', true, false, false, 14, 'announced', ''),
  (null, 'BD', 'ashura', 'Ashura', '2026-06-26', '2026-06-26', true, false, false, 3, 'expected', 'Confirm after moon sighting.'),
  (null, 'BD', 'durga_puja', 'Durga Puja', '2026-10-19', '2026-10-21', true, false, false, 14, 'announced', 'BD-listed puja days; Bijoya immersion around Oct 21.'),
  (null, 'BD', 'eid_e_miladunnabi', 'Eid-e-Miladunnabi', '2026-08-26', '2026-08-26', true, false, false, 7, 'expected', 'Confirm after moon sighting.'),
  (null, 'BD', 'lakshmi_puja', 'Lakshmi Puja', '2026-10-25', '2026-10-25', true, false, false, 7, 'expected', 'Confirm locally.'),
  (null, 'BD', 'victory_day', 'Victory Day', '2026-12-16', '2026-12-16', true, false, false, 3, 'fixed', ''),
  (null, 'BD', 'season', 'Summer', '2026-03-01', '2026-05-31', true, false, false, 0, 'fixed', ''),
  (null, 'BD', 'season', 'Monsoon', '2026-06-01', '2026-10-31', true, false, false, 0, 'fixed', ''),
  (null, 'BD', 'season', 'Winter', '2026-11-01', '2027-02-28', true, false, false, 0, 'fixed', ''),
-- ---------------- Bangladesh 2027 (planning year) ----------------
  (null, 'BD', 'language_martyrs_day', 'Language Martyrs'' Day', '2027-02-21', '2027-02-21', true, false, false, 3, 'fixed', ''),
  (null, 'BD', 'shab_e_barat', 'Shab-e-Barat', '2027-01-24', '2027-01-24', true, false, false, 7, 'expected', 'Confirm after moon sighting.'),
  (null, 'BD', 'independence_day', 'Independence Day', '2027-03-26', '2027-03-26', true, false, false, 3, 'fixed', ''),
  (null, 'BD', 'ramadan', 'Ramadan', '2027-02-08', '2027-03-09', true, false, false, 0, 'expected', 'Astronomy-based; confirm after moon sighting. Eid shopping starts here.'),
  (null, 'BD', 'eid_fitr', 'Eid-ul-Fitr', '2027-03-10', '2027-03-12', true, false, false, 30, 'announced', 'From the business brief; confirm after moon sighting. Window starts at Ramadan start (Feb 8). Sea orders must leave China before the CNY shutdown window.'),
  (null, 'BD', 'pohela_boishakh', 'Pohela Boishakh', '2027-04-14', '2027-04-14', true, false, false, 14, 'fixed', ''),
  (null, 'BD', 'eid_azha', 'Eid-ul-Azha', '2027-05-17', '2027-05-19', true, false, false, 14, 'expected', 'Confirm after moon sighting.'),
  (null, 'BD', 'ashura', 'Ashura', '2027-06-15', '2027-06-15', true, false, false, 3, 'expected', 'Confirm after moon sighting.'),
  (null, 'BD', 'durga_puja', 'Durga Puja', '2027-10-08', '2027-10-10', true, false, false, 14, 'expected', 'Ashtami around Oct 8, Bijoya Oct 9–10.'),
  (null, 'BD', 'eid_e_miladunnabi', 'Eid-e-Miladunnabi', '2027-08-16', '2027-08-16', true, false, false, 7, 'expected', 'Confirm after moon sighting.'),
  (null, 'BD', 'lakshmi_puja', 'Lakshmi Puja', '2027-10-15', '2027-10-15', true, false, false, 7, 'expected', 'Confirm locally.'),
  (null, 'BD', 'victory_day', 'Victory Day', '2027-12-16', '2027-12-16', true, false, false, 3, 'fixed', ''),
  (null, 'BD', 'season', 'Summer', '2027-03-01', '2027-05-31', true, false, false, 0, 'fixed', ''),
  (null, 'BD', 'season', 'Monsoon', '2027-06-01', '2027-10-31', true, false, false, 0, 'fixed', ''),
  (null, 'BD', 'season', 'Winter', '2027-11-01', '2028-02-29', true, false, false, 0, 'fixed', ''),
-- ---------------- Bangladesh 2028 ----------------
  (null, 'BD', 'language_martyrs_day', 'Language Martyrs'' Day', '2028-02-21', '2028-02-21', true, false, false, 3, 'fixed', ''),
  (null, 'BD', 'shab_e_barat', 'Shab-e-Barat', '2028-01-13', '2028-01-13', true, false, false, 7, 'expected', 'Confirm after moon sighting.'),
  (null, 'BD', 'independence_day', 'Independence Day', '2028-03-26', '2028-03-26', true, false, false, 3, 'fixed', ''),
  (null, 'BD', 'ramadan', 'Ramadan', '2028-01-28', '2028-02-25', true, false, false, 0, 'expected', 'Confirm after moon sighting.'),
  (null, 'BD', 'eid_fitr', 'Eid-ul-Fitr', '2028-02-26', '2028-02-28', true, false, false, 29, 'expected', 'Confirm after moon sighting; window starts at Ramadan start (Jan 28).'),
  (null, 'BD', 'pohela_boishakh', 'Pohela Boishakh', '2028-04-14', '2028-04-14', true, false, false, 14, 'fixed', ''),
  (null, 'BD', 'eid_azha', 'Eid-ul-Azha', '2028-05-05', '2028-05-07', true, false, false, 14, 'expected', 'Confirm after moon sighting.'),
  (null, 'BD', 'ashura', 'Ashura', '2028-06-04', '2028-06-04', true, false, false, 3, 'expected', 'Confirm after moon sighting.'),
  (null, 'BD', 'durga_puja', 'Durga Puja', '2028-09-26', '2028-09-28', true, false, false, 14, 'expected', 'Ashtami around Sep 26.'),
  (null, 'BD', 'eid_e_miladunnabi', 'Eid-e-Miladunnabi', '2028-08-05', '2028-08-05', true, false, false, 7, 'expected', 'Confirm after moon sighting.'),
  (null, 'BD', 'lakshmi_puja', 'Lakshmi Puja', '2028-10-04', '2028-10-04', true, false, false, 7, 'expected', 'Confirm locally.'),
  (null, 'BD', 'victory_day', 'Victory Day', '2028-12-16', '2028-12-16', true, false, false, 3, 'fixed', ''),
  (null, 'BD', 'season', 'Summer', '2028-03-01', '2028-05-31', true, false, false, 0, 'fixed', ''),
  (null, 'BD', 'season', 'Monsoon', '2028-06-01', '2028-10-31', true, false, false, 0, 'fixed', ''),
  (null, 'BD', 'season', 'Winter', '2028-11-01', '2029-02-28', true, false, false, 0, 'fixed', ''),
-- ---------------- China 2025 ----------------
  (null, 'CN', 'labour_day', 'Labour Day Golden Week', '2025-05-01', '2025-05-05', false, true, true, 0, 'official', 'Factories close; some workers take extended breaks around it.'),
  (null, 'CN', 'cny', 'Chinese New Year', '2025-01-29', '2025-02-04', false, true, false, 0, 'official', 'Festival day Jan 29; official rest days Jan 28 – Feb 4.'),
  (null, 'CN', 'cny_shutdown', 'Chinese New Year shutdown window', '2025-01-17', '2025-02-14', false, true, true, 0, 'estimated', 'Factories empty roughly 12 days before to 16 days after the festival day (the 2027 planning pattern applied backwards); workers leave days earlier. Confirm per supplier.'),
  (null, 'CN', 'mid_autumn', 'Mid-Autumn Festival', '2025-10-06', '2025-10-06', false, true, false, 0, 'official', 'Merged into the National Day Golden Week in 2025.'),
  (null, 'CN', 'national_day', 'National Day Golden Week', '2025-10-01', '2025-10-08', false, true, true, 0, 'official', 'Ports congested around it; plan shipments before Oct 1.'),
-- ---------------- China 2026 ----------------
  (null, 'CN', 'labour_day', 'Labour Day Golden Week', '2026-05-01', '2026-05-05', false, true, true, 0, 'expected', 'State Council announcement due late 2025.'),
  (null, 'CN', 'cny', 'Chinese New Year', '2026-02-17', '2026-02-23', false, true, false, 0, 'official', 'Festival day Feb 17; official rest days Feb 15–23 (adjusted workday Feb 14).'),
  (null, 'CN', 'cny_shutdown', 'Chinese New Year shutdown window', '2026-02-05', '2026-03-05', false, true, true, 0, 'estimated', '12 days before to 16 days after the festival day; confirm per supplier.'),
  (null, 'CN', 'mid_autumn', 'Mid-Autumn Festival', '2026-09-25', '2026-09-25', false, true, false, 0, 'official', 'Sep 25–27 break, separate from Golden Week 2026.'),
  (null, 'CN', 'national_day', 'National Day Golden Week', '2026-10-01', '2026-10-07', false, true, true, 0, 'official', '7 days in 2026 (Mid-Autumn is separate).'),
-- ---------------- China 2027 (planning year) ----------------
  (null, 'CN', 'labour_day', 'Labour Day Golden Week', '2027-05-01', '2027-05-05', false, true, true, 0, 'expected', 'State Council announcement due late 2026.'),
  (null, 'CN', 'cny', 'Chinese New Year', '2027-02-06', '2027-02-13', false, true, false, 0, 'expected', 'Festival day Feb 6 (Sat); rest days expected Feb 5–13. State Council announces late 2026.'),
  (null, 'CN', 'cny_shutdown', 'Chinese New Year shutdown window', '2027-01-25', '2027-02-22', false, true, true, 0, 'planning', 'Roadmap planning window: ≈ Jan 25 – Feb 22. Sea orders for Eid-ul-Fitr 2027 must be produced and shipped BEFORE this window starts.'),
  (null, 'CN', 'mid_autumn', 'Mid-Autumn Festival', '2027-09-15', '2027-09-15', false, true, false, 0, 'expected', 'Confirm with the 2027 announcement.'),
  (null, 'CN', 'national_day', 'National Day Golden Week', '2027-10-01', '2027-10-07', false, true, true, 0, 'expected', 'Expected Oct 1–7.'),
-- ---------------- China 2028 ----------------
  (null, 'CN', 'labour_day', 'Labour Day Golden Week', '2028-05-01', '2028-05-05', false, true, true, 0, 'expected', ''),
  (null, 'CN', 'cny', 'Chinese New Year', '2028-01-26', '2028-02-01', false, true, false, 0, 'expected', 'Festival day Jan 26; rest days expected around it.'),
  (null, 'CN', 'cny_shutdown', 'Chinese New Year shutdown window', '2028-01-14', '2028-02-11', false, true, true, 0, 'estimated', '12 days before to 16 days after the festival day; confirm per supplier.'),
  (null, 'CN', 'mid_autumn', 'Mid-Autumn Festival', '2028-10-03', '2028-10-03', false, true, false, 0, 'expected', 'Likely merged into the National Day Golden Week.'),
  (null, 'CN', 'national_day', 'National Day Golden Week', '2028-10-01', '2028-10-07', false, true, true, 0, 'expected', '')
on conflict (region, kind, start_date) where owner_id is null do update
  set name = excluded.name,
      end_date = excluded.end_date,
      demand_relevant = excluded.demand_relevant,
      supply_relevant = excluded.supply_relevant,
      shutdown = excluded.shutdown,
      pre_days = excluded.pre_days,
      source = excluded.source,
      note = excluded.note,
      updated_at = now();
