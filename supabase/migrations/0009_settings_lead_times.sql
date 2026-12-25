-- ============================================================
-- BusinessCast migration 0009: sea/air lead times for the timeline
-- ============================================================
-- Phase 6 of the festival roadmap. The order-by dates are now computed
-- per transport mode:
--     need_by         = festival_date - stock_ready_days
--     order_by(mode)  = need_by - customs_days - shipping_days(mode)
--                       - production_days
--     then shifted EARLIER by any Chinese shutdown days that overlap the
--     window (Chinese New Year, Golden Weeks) — see src/lib/timeline.ts.
--
-- sea_shipping_days / air_shipping_days were added by 0008 as the PO
-- lead-time report baseline. This migration is an idempotent guard so the
-- schema matches the Phase 6 deliverable either way, and it records the
-- new role of each column.
--
-- STRICT RULE: the legacy single `shipping_days` column is NOT dropped.
-- Old clients and pre-Phase-6 code may still read it; new code uses the
-- two mode columns only. Nothing writes it from Settings any more.
-- ============================================================

alter table public.business_settings
  add column if not exists sea_shipping_days integer not null default 35
    check (sea_shipping_days >= 0);

alter table public.business_settings
  add column if not exists air_shipping_days integer not null default 7
    check (air_shipping_days >= 0);

comment on column public.business_settings.sea_shipping_days is
  'China-to-Bangladesh sea days: drives the sea order-by date in the timeline (Phase 6) and is the baseline the PO lead-time report compares against.';
comment on column public.business_settings.air_shipping_days is
  'China-to-Bangladesh air days: drives the air order-by date in the timeline (Phase 6) and is the baseline the PO lead-time report compares against.';
comment on column public.business_settings.shipping_days is
  'LEGACY since Phase 6: replaced by sea_shipping_days / air_shipping_days. Kept so pre-Phase-6 clients keep working; Settings no longer edits it.';

-- Table-level grants already cover new columns (0005); re-stated here so
-- running this file alone is sufficient, same as 0008.
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.business_settings to authenticated;
