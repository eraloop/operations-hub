-- The back office out of the main menu (founder decision, 2026-12-20: founder/focus.md).
--
-- The menu leads with what catches customers and brings them back. End of day, expenses and profit, resellers and the
-- stylists' calendars stay in the app with all their data; while this switch is off the menu leaves out each of them that
-- the business has never used. The owner or a manager turns it on in Settings to show them all.

alter table public.business_settings
  add column back_office_shown boolean not null default false;

comment on column public.business_settings.back_office_shown is
  'Show end of day, expenses and profit, resellers and stylists in the menu even before they are used. Off: each is left out of the menu until the business has used it. The owner or a manager chooses.';

grant update (back_office_shown) on table public.business_settings to authenticated;
