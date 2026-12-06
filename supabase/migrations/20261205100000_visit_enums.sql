-- =============================================================================
-- Visit lifecycle, catalog and win-back enums
-- =============================================================================
-- Kept in its own migration so PostgreSQL commits the new enum values before the
-- next migration uses them in exclusion constraints, check constraints and rows.
-- =============================================================================

alter type public.appointment_status add value if not exists 'checked_in' after 'confirmed';
alter type public.appointment_status add value if not exists 'in_progress' after 'checked_in';

alter type public.routine_type add value if not exists 'inactivity_winback';

create type public.catalog_kind        as enum ('service', 'product', 'mixed');
create type public.catalog_item_type   as enum ('service', 'product');
create type public.price_display       as enum ('fixed', 'from', 'hidden');
create type public.visit_status        as enum ('checked_in', 'in_progress', 'completed', 'cancelled');
create type public.visit_source        as enum ('appointment', 'checkin_form', 'manual');
create type public.winback_offer_status as enum ('issued', 'redeemed', 'expired', 'cancelled');

