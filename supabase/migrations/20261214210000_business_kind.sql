-- What kind of business this is, so that the app shows what it needs and hides what it does not (nothing is removed: the data stays, and
-- choosing "both" shows everything again). The owner chooses; until then everything is shown and the owner is asked.
--   beauty: a salon or any business that serves customers by appointment (no resellers' menu, no units to track);
--   shop:   a business that sells products (no appointments menu, no packages tab);
--   both:   everything.

alter table public.business_settings
  add column business_kind text,
  add constraint business_settings_kind_valid check (business_kind is null or business_kind in ('beauty', 'shop', 'both'));

comment on column public.business_settings.business_kind is 'beauty, shop or both: which parts of the app are shown. Null: not chosen yet (everything is shown). The owner chooses.';

grant update (business_kind) on table public.business_settings to authenticated;

-- The menu asks, for a business of one kind, whether it has a reseller at all (every page, until it has): a small index for that question.
create index contacts_resellers_idx on public.contacts (business_id) where is_reseller;
